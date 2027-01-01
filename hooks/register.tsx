import { atom, read, update } from "claude-code"
import type { CommandRunResult, EngineInterface, ModelApiError, Register, SessionState as SessionActivity } from "claude-code"

import type { AnswerRow, AnswerRows, DictionaryView, EngineState, PickerOption, SpeechState, Tts } from "../types"

import { Channel } from "./channel"
import { noted } from "./columns"
import { ARGUMENT_HINT, complete, DESCRIPTION, HELP } from "./commands"
import { type Notices, toConfig } from "./config"
import { describeRow } from "./config-rows"
import type { Word } from "./dictionary"
import {
  DICTIONARY_PANE,
  dictionaryCommand,
  editProposal,
  FIX_ROW,
  fixCommand,
  fixFromPane,
  type Lexicon,
  PROPOSAL_ROW,
  pickWord,
  proposalOptions,
  readDictionaryPane,
  SAVE_ROW,
  SCOPE_ROW,
  saveProposals,
  saveRow,
  showOnPane,
  switchScope,
  toggleProposal,
  viewText,
  WORD_ROW,
  wordOptions,
} from "./dictionary-control"
import { dictionaryPaths, loadDictionary, type LoadedDictionary, NO_DICTIONARY, readingsOf } from "./dictionary-files"
import {
  checkEngine,
  checkUsed,
  engineAndVoice,
  fetchVoices,
  type Here,
  nameIn,
  offer,
  offerEngines,
  offerModels,
  offerValues,
  offerVoices,
  openConfig,
  openPicker,
  PICKER_PANE,
  readPicker,
  readPlace,
  reply,
  save,
  setEnabled,
  setVoice,
  troubleNow,
  voiceInUse,
  voiceOf,
} from "./control"
import { DIALOG_TOOLS, dialogSpeech, failureNotice, waitingNotice } from "./dialog-text"
import { isEscapeForSpeech } from "./escape"
import {
  ANSWER_PRIORITY,
  acquireCommand,
  FLOOR_LOST,
  FLOOR_TAKEN,
  FLOOR_TIMEOUT,
  FLOOR_YIELDED,
  floorOutcome,
  guardedPlayCommand,
  heartbeatCommand,
  NOTICE_PRIORITY,
  releaseCommand,
  STREAM_PRIORITY,
} from "./floor"
import { type EngineName, ENGINES, type LoadedEngine, NotSetUp, type Step } from "./engines"
import { clearKept, countKept, evictKept, keep, keptFolder, keptName, takeKept } from "./kept-clips"
import { isModelName, modelNames, toModelName } from "./model-voices"
import { MODELS_ROW, pickerText, pickerView, turnTo } from "./picker"
import { type Pin, pinAt, PINS_KEY, type Pins, type Place, pinnedOptions, toPins } from "./pins"
import { lastAnswer, replayBlocks, replayOptions } from "./replay"
import { removeDirectoryCommand, tempDirectoryCommand } from "./platform"
import {
  base64Command,
  CLAUDE_PLAYER,
  canStream,
  findPlayerCommand,
  isPadded,
  isStreamFailed,
  isStreamRefused,
  isStreamSynthesized,
  noopCommand,
  playCommand,
  prepareAudioCommand,
  streamPlayCommand,
} from "./player"
import { SpeechProcess } from "./process"
import { currentValue } from "./settings"
import { NO_PLAYER, shortPath, statusText } from "./status"
import { SUMMARY_PROMPT, SummaryFilter, summaryOf } from "./summary"
import { capLength, QUOTE_ENDED, QUOTED, type Reader, SKIPPED_CODE, SKIPPED_TABLE, type Spoken, SpeechSplitter, toSentences } from "./speech-text"
import { refusalOf } from "./values"

/**
 * Which notice is said as a turn ends: in notify mode each; in the others, whose answer is read, only that
 * the turn failed. An interrupted turn stays silent.
 */
const TURN_NOTICES: Partial<Record<string, keyof Notices>> = { answer: "done", error: "error", refusal: "refusal" }
/** What the status line says of the engine in use while it cannot read. */
const ENGINE_ISSUES = { down: "応答なし", unset: "未設定" } as const
/** Said after what the status line shows: `/tts` has the reason and what to do. */
const SEE_TTS = "（/tts で確認）"
// Survives a reload so the next module can remove the old module's audio files.
const audioDirectory = atom({ plugin: "tts", key: "audioDirectory" } as const, null as string | null)
// Survives a reload so the next module holds the floor the last one held.
const floorId = atom({ plugin: "tts", key: "floorId" } as const, null as string | null)
// Published for other mods to show; this mod only writes them.
const speechState = atom({ plugin: "tts", key: "speech" } as const, { state: "idle", text: null } as SpeechState)
const engineState = atom({ plugin: "tts", key: "engine" } as const, { name: "", voice: "", status: "checking" } as EngineState)
// The answers the rows under them read again; kept across a reload, as the rows are.
const answerRows = atom({ plugin: "tts", key: "answers" } as const, { rows: [], count: 0, reading: null } as AnswerRows)
/** How many answers keep their row's button; an older row draws nothing. */
const MAX_ANSWER_ROWS = 50
/** The longest base64 the player `claude` reads in one go: SpeechProcess keeps 4 MiB of stdout. */
const MAX_BASE64 = 4_194_304

/** Irodori runs diffusion with a concurrency of 1, so one request can take minutes. */
const SYNTH_TIMEOUT_MS = 300_000
/** Refusals in a row, each followed by a file the engine read, after which an engine is not asked to stream again. */
const STREAM_REFUSALS = 2
/** How often a session holding the floor while it synthesizes says it is still there. */
const FLOOR_HEARTBEAT_MS = 10_000
/** How often a session holding the floor between clips looks for a session waiting with something more urgent. */
const FLOOR_YIELD_CHECK_MS = 2_000
/** A last sentence longer than this is not said after the cut: a long line without a stop is no question. */
const MAX_TAIL = 300
/** How many sentences read lately `/tts dict` takes its words from. */
const MAX_HEARD = 30
/** How many of the dictionary's words read lately `/tts dict` remembers. */
const MAX_READ_WORDS = 30

/**
 * How much of one model response has been queued; past the limit the rest is dropped,
 * save its last sentence (`tail`), which `finishResponse` says: it often asks what to do next.
 */
type Budget = Origin & {
  spoken: number
  isCut: boolean
  /** The last sentence past the limit, and the quote notice said before it. */
  tail?: { text: string; quote: string }
  /** The quote notice still to be said before what comes next in the quote. */
  lead?: string
}

/**
 * Where speech comes from: the streamed response (`step`), and its priority on the floor shared with other sessions.
 * `model` is the model it is said for, whose voice reads it where the engine sets one for it.
 */
type Origin = { step?: number; priority: number; model?: string }
const NOTICE: Origin = { priority: NOTICE_PRIORITY }

/**
 * `cacheAs` marks a fixed phrase: its clip is kept at that path for the next time, and between sessions,
 * and it is said from the clip kept where there is one. `seq` numbers speech in the order queued.
 */
type Sentence = Origin & { text: string; generation: number; seq: number; cacheAs?: string }
/**
 * `source` writes the clip's speech to stdout, played as it comes; should the engine refuse to
 * stream, the clip is synthesized to `file` instead.
 */
type Clip = Origin & { text: string; file: string; generation: number; seq: number; isCached?: boolean; source?: Source }
/**
 * `engine` is the one asked: a refusal is its, whatever is in use by then. `finish` frees the engine
 * for the next sentence once the stream is synthesized, or the clip is done with.
 */
type Source = { argv: string[]; stdin?: string; engine: LoadedEngine; finish: () => void }

export const register: Register = (on, options) => {
  let isWindows = false
  let config = toConfig(options)
  let engine = ENGINES[config.engine].load(options)
  let fallback = config.fallback === undefined ? undefined : ENGINES[config.fallback].load(options)
  // The engines as set for every directory, whatever this one pins.
  const { engine: setEngine, fallback: setFallback } = config
  // Where the session runs, and the pins by directory: the one in effect here, if any, lays its engine and voice over the options.
  let place: Place = { root: "" }
  let pins: Pins = {}
  const pinned = () => pinAt(pins, place)
  // The main loop's model, as its last response named it, or `/model` switched to since: what this
  // session says outside a response (notices, tests, replays) is read in its voice.
  let currentModel: string | undefined
  /** Where a notice comes from: said first among sessions, for the model in use. */
  const noticeOrigin = (): Origin => ({ ...NOTICE, model: currentModel })

  // `generation` moves on at every stop: queued work of an older one is dropped.
  let generation = 0
  let isTurnMuted = false
  // Whether a turn of the main loop is under way: `activity` is busy while a command runs too.
  let isTurnRunning = false
  // What kind of API failure the main loop's turn stopped on, as StopFailure says just before the turn ends.
  let stopFailure: ModelApiError | undefined
  // The main loop's responses, counted in every mode; `$.tts` stopping drops the one streaming then,
  // so a turn whose answer is that response does not read it at its end.
  let responseCount = 0
  let stoppedResponse = -1
  // Streamed responses are numbered from 1; `unplayed` counts each one's speech not yet played or
  // dropped, under 0 for speech of no response.
  let stepCount = 0
  // The responses turns' answers came in: their clips are said with the answer's priority.
  const answerSteps = new Set<number>()
  // Responses that ended calling a tool: their text is known to come before a tool call as soon as they end.
  const toolSteps = new Set<number>()
  // The first response of this turn: an earlier turn's speech is never cut off as text before the answer.
  let turnFirstStep = 1
  const unplayed = new Map<number, number>()
  let seq = 0
  // Stream clips queued up to this `seq` are dropped: one of them waited past the limit for the floor.
  let quietThrough = 0
  // Called once nothing is left to play: a session holding the floor gives it up.
  let onAllPlayed = () => {}
  // Set by session.start: publishes that nothing is left to say.
  let onIdle = () => {}
  // Set by session.start: publishes which answer row's answer is being read, null for none.
  let publishReading = (_id: string | null) => {}
  // Set by session.start: writes the published state again after /clear, resume or /branch reset it.
  let republishState = () => {}
  // What the session is doing and what it waits on, as `session.state` last said; a module loads idle,
  // and one loaded while the session is busy or waiting hears that again.
  let activity: SessionActivity = { status: "idle" }
  // Whether anything is being said, prepared or waiting for another session: the published speech is not idle.
  let isSpeaking = false
  const track = (origin: Origin) => {
    const key = origin.step ?? 0
    unplayed.set(key, (unplayed.get(key) ?? 0) + 1)
    return ++seq
  }
  const settle = (origin: Origin) => {
    const key = origin.step ?? 0
    const count = (unplayed.get(key) ?? 1) - 1
    if (count > 0) unplayed.set(key, count)
    else unplayed.delete(key)
    if (unplayed.size === 0) {
      onAllPlayed()
      onIdle()
    }
  }
  const priorityOf = (clip: Origin) => (clip.step !== undefined && answerSteps.has(clip.step) ? ANSWER_PRIORITY : clip.priority)
  // Stream text is known to come before a tool call once a later response starts: only then does it wait within the limit.
  // The response still streaming may turn out to be the answer, which is never dropped.
  const isBeforeTool = (clip: Clip) =>
    priorityOf(clip) === STREAM_PRIORITY &&
    clip.step !== undefined &&
    // Only within this turn: an earlier turn's last response (one that ended in an error, say) is no text before a tool call.
    ((clip.step >= turnFirstStep && clip.step < stepCount) || toolSteps.has(clip.step))
  const waitLimitOf = (clip: Clip) => (isBeforeTool(clip) ? config.maxWaitSeconds : 0)
  // Names this session on the floor; kept across a reload in `floorId`.
  let floorName = Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
  let releaseFloor = async () => {}
  // Restarts a wait for the floor whose clip now has another priority or limit (it became the answer,
  // or a later response showed it comes before a tool call).
  let refreshWait = () => {}
  const { isEnabled } = config
  let player: string | undefined
  const synthesisProcess = new SpeechProcess()
  const playbackProcess = new SpeechProcess()
  // Stops the clip Claude Code plays for the player `claude`, which runs no process to kill.
  let claudePlayback: AbortController | undefined
  /** Stops playback, a player's process or Claude Code's. */
  const stopPlayback = () => {
    claudePlayback?.abort()
    return playbackProcess.stop()
  }
  const floorProcess = new SpeechProcess()
  const sentences = new Channel<Sentence>()
  // The sentence being synthesized: the next clip to play, whose priority a holder between clips yields by.
  let synthesizing: Sentence | undefined
  const clips = new Channel<Clip>()
  // Clips queued and not yet played or dropped: a sentence streams only when none of them is live.
  const ahead = new Set<Clip>()
  const queueClip = (clip: Clip) => {
    ahead.add(clip)
    clips.push(clip)
  }
  // Fixed phrases (notices) are few: each is synthesized once per voice, then said again from its clip.
  // This load's clips are here; they are kept between sessions too, in `keptIn`.
  const cachedNotices = new Map<string, string>()
  // Set by session.start: the folder of the plugin's data folder clips are kept in; undefined for none.
  let keptIn: string | undefined
  /** A notice's clip as it is cached: its text in the voice of the model it is said for. */
  const noticeKey = (text: string, model: string | undefined) => `${voiceOf(engine, model) ?? ""}\n${text}`
  let directory = ""
  // Set as session.end begins, before its teardown is awaited; cleared once /clear, resume or /branch brings a directory back.
  let isEnded = false
  let noticeCount = 0
  // Set while the engine in use fails; shown beside playback until it reads again.
  let engineIssue: keyof typeof ENGINE_ISSUES | undefined
  // Why a sentence could not be read, for `/tts` to say; shown as "失敗" beneath an engine issue, cleared once a clip plays.
  let failure: string | undefined
  // The blocks `/tts replay select` last offered; a pick names one by its index.
  let replayChoices: string[] = []
  // The voices the engine in use lists, by the listing's URL: the prompt box completes `/tts voice` with them.
  let listing: { url: string; voices: Promise<PickerOption[]> } | undefined
  // Set by session.start: probes the engine in use and shows the result.
  let recheckEngine = () => {}
  // Set by session.start: has `/config` ask again how its rows read, which goes by the pin in effect.
  let refreshRows = () => {}
  // Set by session.start: reads the dictionary files again where they changed, for what `$.tts` is asked to say.
  let reloadDictionary = () => Promise.resolve(NO_DICTIONARY)
  // The voice the engine in use was last checked with: the model in use's, which may be all the engine needs.
  let checkedVoice: string | undefined
  /** Notes the model in use; where its voice is another, the engine is checked again with it. */
  const useModel = (model: string | undefined) => {
    currentModel = model
    if (voiceOf(engine, model) !== checkedVoice) recheckEngine()
  }
  // The engine that answered streams with no WAV and files with one: it is not asked to stream again.
  // Loaded anew by a switch or a pin, an engine is asked again.
  let refusedStream: LoadedEngine | undefined
  // Refusals since the engine last streamed: one alone may be an error of the moment.
  let streamRefusals = { engine: undefined as LoadedEngine | undefined, count: 0 }

  // The pronunciation dictionary in effect where the session runs, as its files held it when last read.
  let loaded: LoadedDictionary = NO_DICTIONARY
  // Reloads run one after another, so an older one never lands after a newer.
  let reloads = Promise.resolve(NO_DICTIONARY)
  /** Reads the dictionary files with `read` once the reloads before it are done, and takes up what it read. */
  const reloadBy = (read: (last: LoadedDictionary) => Promise<LoadedDictionary>): Promise<LoadedDictionary> => {
    reloads = reloads.then(() => read(loaded)).then(
      now => (loaded = now),
      () => loaded,
    )
    return reloads
  }
  // The sentences read lately as sent to the engine, oldest first, and the dictionary's words read in
  // them: `/tts dict` lists their words, with how each is read.
  const heard: string[] = []
  const readWords: Word[] = []
  // The words the model found read right in this session, by the engine that read them: `/tts fix`
  // does not ask about them again while it reads. Each search for them is numbered.
  const checkedWords = new Map<string, Set<string>>()
  let searches = 0
  const hear = (text: string) => {
    const at = heard.indexOf(text)
    if (at >= 0) heard.splice(at, 1)
    heard.push(text)
    if (heard.length > MAX_HEARD) heard.shift()
  }
  /** Reads the dictionary's words in a line made speakable, noting the ones read. */
  const readAloud: Reader = text =>
    loaded.dictionary.apply(text, word => {
      const at = readWords.findIndex(each => each.word === word.word)
      if (at >= 0) readWords.splice(at, 1)
      readWords.push(word)
      if (readWords.length > MAX_READ_WORDS) readWords.shift()
    })
  // The notices as said, the dictionary's words read in them: worked out again once either changes.
  let readNotices: { from: Notices; by: LoadedDictionary; said: Notices } | undefined
  const notices = (): Notices => {
    if (readNotices?.from !== config.notices || readNotices.by !== loaded) {
      const said = Object.fromEntries(Object.entries(config.notices).map(([key, text]) => [key, loaded.dictionary.apply(text)])) as Notices
      readNotices = { from: config.notices, by: loaded, said }
    }
    return readNotices.said
  }

  /** Rebuilds the engines from the options with this directory's pin laid over them. */
  const applyPins = (stored: Pins) => {
    pins = stored
    const effective = pinnedOptions(options, pinned()?.pin)
    config = toConfig(effective)
    engine = ENGINES[config.engine].load(effective, isWindows)
    fallback = config.fallback === undefined ? undefined : ENGINES[config.fallback].load(effective, isWindows)
    // Cached notices were spoken in the voice before.
    cachedNotices.clear()
    recheckEngine()
    refreshRows()
  }

  /** Takes up where the session runs now and the pins stored, applying the pin in effect where it is another than before. */
  const moveTo = (now: { place: Place; pins: Pins }) => {
    const before = JSON.stringify(pinned())
    place = now.place
    pins = now.pins
    if (JSON.stringify(pinned()) !== before) applyPins(pins)
  }

  /** The settings in effect now, as the commands go by them. */
  const here = (): Here => ({
    options,
    config,
    engine,
    fallback,
    pinned: pinned(),
    model: currentModel,
    player,
    isWindows,
    applyPins,
    onListed: voices => {
      if (engine.voices !== undefined) listing = { url: engine.voices.url, voices: Promise.resolve(voices) }
    },
  })

  /** Invalidates queued speech and closes the active synthesis and playback streams. */
  const stop = async () => {
    generation += 1
    // Shown at once: what was queued is cleaned up after, which can take seconds.
    onIdle()
    await Promise.all([synthesisProcess.stop(), stopPlayback(), floorProcess.stop()])
  }

  /** Stops as `stop` does, and drops the response streaming now: unlike `/tts stop`, the turn's later responses are read. */
  const stopResponse = () => {
    stoppedResponse = responseCount
    return stop()
  }

  /**
   * Queues a fixed phrase, said from the clip kept of it where there is one. It goes after what is queued
   * before it, as a sentence does: a clip kept is found as its turn to be synthesized comes.
   */
  const sayFixed = (text: string, origin: Origin) => {
    if (text === "") return
    const { step, priority, model } = origin
    for (const piece of capLength(text)) {
      sentences.push({ text: piece, generation, step, priority, model, seq: track(origin), cacheAs: `${directory}/notice-${noticeCount++}.wav` })
    }
  }

  /** Queues a notice to be said next; called right after a stop, it plays first. */
  const queueNotice = (text: string) => sayFixed(text, noticeOrigin())

  /** Queues `text` for synthesis, in pieces an engine takes. */
  const say = (text: string, origin: Origin) => {
    if (text === "") return
    const { step, priority, model } = origin
    for (const piece of capLength(text)) sentences.push({ text: piece, generation, step, priority, model, seq: track(origin) })
  }

  /**
   * Queues sentences; with a budget, stops before the sentence that would pass the limit
   * (never reading half of one) and says once that the rest is skipped. Without one, they come
   * from `origin`: a notice for the model in use unless it says otherwise.
   */
  const enqueue = (spoken: readonly Spoken[], budget?: Budget, notice: Origin = noticeOrigin()) => {
    const origin = budget ?? notice
    // The quote notice, joined to what is said next in the quote: "引用、" and its first sentence.
    // It waits across calls, as a streamed quote may come in pieces, until said or the quote ends.
    const quoting: { lead?: string } = budget ?? {}
    for (const text of spoken) {
      if (text === QUOTED || text === QUOTE_ENDED) {
        quoting.lead = text === QUOTED ? notices().quote : undefined
        continue
      }
      // The code and table notices are the mod's, not the response's: they use no budget and are never the last sentence.
      if (text === SKIPPED_CODE || text === SKIPPED_TABLE) {
        const notice = text === SKIPPED_CODE ? notices().code : notices().table
        if (budget?.isCut !== true && notice !== "") {
          sayFixed((quoting.lead ?? "") + notice, origin)
          quoting.lead = undefined
        }
        continue
      }
      const quote = quoting.lead ?? ""
      if (budget !== undefined && config.maxCharsPerTurn > 0) {
        const length = Array.from(text).length
        if (!budget.isCut && budget.spoken + length > config.maxCharsPerTurn) {
          budget.isCut = true
          sayFixed(notices().cut, origin)
        }
        // Each skipped sentence may be the last, so the one that passes the limit counts too.
        // The quote notice stays for the quote's later sentences, any of which may be the last.
        if (budget.isCut) {
          budget.tail = { text, quote }
          continue
        }
        budget.spoken += length
      }
      hear(text)
      say(quote + text, origin)
      quoting.lead = undefined
    }
  }

  /** Whether `enqueue` says something for `text`: quote marks say nothing alone, and a skip only its notice when set. */
  const isSpoken = (text: Spoken) => {
    if (text === QUOTED || text === QUOTE_ENDED) return false
    if (text === SKIPPED_CODE) return config.notices.code !== ""
    if (text === SKIPPED_TABLE) return config.notices.table !== ""
    return true
  }

  /** Whether sentences of a streamed response before `step` are still to be played. */
  // Responses whose speech is dropped, the rest playing on: the current turn's, giving way to its answer read whole.
  const skippedSteps = new Set<number>()
  /** Whether queued speech is still to be said: no stop since, and not of a response given way. */
  const isLive = (item: Origin & { generation: number }) =>
    item.generation === generation && !(item.step !== undefined && skippedSteps.has(item.step))
  // The clip playing or waiting for the floor.
  let playing: Clip | undefined

  /** Drops the current turn's streamed speech, an earlier turn's answer still playing on, and cuts off what of it is under way. */
  const skipTurnSpeech = async () => {
    for (let step = turnFirstStep; step <= stepCount; step++) skippedSteps.add(step)
    const cuts: Promise<void>[] = []
    if (synthesizing !== undefined && !isLive(synthesizing)) cuts.push(synthesisProcess.stop())
    if (playing !== undefined && !isLive(playing)) cuts.push(stopPlayback(), floorProcess.stop())
    await Promise.all(cuts)
  }

  const hasUnplayedBefore = (step: number) => [...unplayed.keys()].some(earlier => earlier >= turnFirstStep && earlier < step)

  /** What of a turn's answer is read: its summary line when it opens with one and the setting is on. */
  const answerText = (answer: string) => (config.summary ? summaryOf(answer) : undefined) ?? answer

  /** Reads `text` again from the start, whole, in the voice of `model` (the model in use when unknown): whatever is being read stops. */
  const replay = async (text: string, model = currentModel) => {
    await stop()
    enqueue(toSentences(text, readAloud), undefined, { ...NOTICE, model })
  }

  /**
   * What the dictionary commands go by, `reload` reading the files with the `$` of the hook at hand.
   * A word or a sentence they say is heard alone, and is no sentence read lately.
   */
  const lexiconWith = (reload: () => Promise<LoadedDictionary>, home?: string): Lexicon => ({
    reload,
    engine,
    engineName: config.engine,
    voice: voiceOf(engine, currentModel),
    heard,
    readWords,
    checked: checkedWords,
    nextSearch: () => ++searches,
    home,
    fixModel: config.fixModel === "session" ? (currentModel ?? "haiku") : config.fixModel,
    say: async text => {
      await stop()
      for (const sentence of toSentences(text, readAloud)) if (typeof sentence === "string") say(sentence, noticeOrigin())
    },
    sayAsIs: async text => {
      await stop()
      say(text, noticeOrigin())
    },
  })

  /** Ends a response: past the limit, says its last sentence after the cut notice. */
  const finishResponse = (budget: Budget) => {
    // The tail keeps its quote notice, which, like every notice, its length does not count.
    if (budget.tail !== undefined && Array.from(budget.tail.text).length <= MAX_TAIL) {
      hear(budget.tail.text)
      say(budget.tail.quote + budget.tail.text, budget)
    }
    budget.tail = undefined
  }

  // Another mod has this session speak through `$.tts`, as a `/tts` command would: first among sessions, in any mode.
  on("engine.create", async ($, e, next) => {
    const built = await next(e)
    const tts: Tts = {
      speak: async ({ text, interrupt }) => {
        // Read first, so that whether the session is on or ending is known as it is once they are read.
        await reloadDictionary()
        if (!isEnabled) return { isQueued: false, reason: "off" }
        // Speech asked for before the session starts waits for it; once it is ending, its directory is being removed.
        if (isEnded) return { isQueued: false, reason: "ended" }
        const texts = toSentences(text, readAloud)
        if (!texts.some(isSpoken)) return { isQueued: false, reason: "empty" }
        // Queued before the stop is awaited: a later call made meanwhile is said after this one, not before.
        const stopped = interrupt === true ? stopResponse() : undefined
        enqueue(texts)
        await stopped
        return { isQueued: true }
      },
      stop: () => stopResponse(),
    }
    return { ...built, tts }
  })

  on("session.start", async ($, e, next) => {
    const started = await next(e)
    isWindows = (await $.env.get("OS")) === "Windows_NT"
    // Known before the first response, so a notice or a test is read in its voice; a reload asks again.
    currentModel = (await $.session.model().catch(() => undefined)) ?? currentModel
    refreshRows = () => $.ui.invalidate("config.describe")
    const found = await readPlace($, place)
    place = found.place
    applyPins(found.pins)
    reloadDictionary = () => reloadBy(last => dictionaryHere($, place.root, isWindows, last))
    await reloadDictionary()
    player = config.player === "auto" ? (await $.process.run(findPlayerCommand(isWindows))).stdout.trim() || undefined : config.player
    if (player === undefined) $.ui.toast(`tts: ${NO_PLAYER.join("。")}`)

    directory = await prepareDirectory($, isWindows)
    keptIn = await keptFolder($)
    // The clips kept past the limit go; nothing waits for it.
    if (keptIn !== undefined) void evictKept($, keptIn, await $.clock.now())
    const inheritedFloorName = await read($, floorId)
    floorName = inheritedFloorName ?? floorName
    await update($, floorId, () => floorName)
    // A reloaded module knows nothing of a floor the last one held, and would neither heartbeat nor release it:
    // give it back now rather than make other sessions wait for it to go stale.
    if (inheritedFloorName !== null) await $.process.run(releaseCommand(isWindows, floorName)).catch(() => undefined)
    let clipCount = 0

    // Counts what was learned of the engine: a check whose answer comes after a later synthesis is stale.
    let engineNews = 0
    const noteEngine = (error?: unknown) => {
      engineNews += 1
      const issue = error === undefined ? undefined : error instanceof NotSetUp ? "unset" : "down"
      showEngineIssue(issue)
      if (issue === undefined) publishEngine("ok")
    }
    // The status line shows only a failure; Claude Code draws it as "⚠ tts: voicevox 応答なし…", or "⚠ tts: 失敗…" with the engine up.
    let shownStatus: string | undefined
    const showStatus = () => {
      const issue = engineIssue === undefined ? failure && "失敗" : `${config.engine} ${ENGINE_ISSUES[engineIssue]}`
      const status = issue && issue + SEE_TTS
      if (status === shownStatus) return
      shownStatus = status
      $.ui.status(status)
    }
    const showEngineIssue = (issue: typeof engineIssue) => {
      engineIssue = issue
      showStatus()
      if (issue !== undefined) publishEngine(issue)
    }
    // Published one write after another: a slow write never lands after the one that followed it.
    let stateWrites = Promise.resolve()
    const publish = (write: () => Promise<unknown>) => {
      stateWrites = stateWrites.then(write).then(() => undefined, () => undefined)
    }
    // Published as it changes, like the speech below.
    let shownEngine = ""
    const publishEngine = (status: EngineState["status"]) => {
      const published: EngineState = { name: config.engine, voice: engine.voice, status }
      const key = JSON.stringify(published)
      if (key === shownEngine) return
      shownEngine = key
      publish(() => update($, engineState, () => published))
    }
    // Published as it changes; the same state twice is written once.
    let shownSpeech = ""
    let lastSpeech: SpeechState = { state: "idle", text: null }
    const publishSpeech = (speech: SpeechState) => {
      lastSpeech = speech
      isSpeaking = speech.state !== "idle"
      const key = JSON.stringify(speech)
      if (key === shownSpeech) return
      shownSpeech = key
      publish(() => update($, speechState, () => speech))
    }
    // Which row's answer is read; undefined until written, so a reload clears what the last module left.
    let shownReading: string | null | undefined
    publishReading = id => {
      if (id === shownReading) return
      shownReading = id
      publish(() => update($, answerRows, rows => ({ ...rows, reading: id })))
    }
    onIdle = () => {
      publishSpeech({ state: "idle", text: null })
      publishReading(null)
    }
    onIdle()
    // The last module's line stays after a reload.
    $.ui.status(undefined)

    // The fallback reads on quietly: the status line says the engine is failing.
    const reportFallback = (error: unknown) => {
      $.ui.log(`tts: ${config.engine} failed, read with ${config.fallback}: ${String(error)}`, { to: "debug" })
    }

    // No toast: an engine stopped on purpose fails every sentence. The status line says so; `/tts` and the debug log say why.
    const reportError = (error: unknown) => {
      failure = messageOf(error)
      $.ui.log(`tts: ${failure}`, { to: "debug" })
      showStatus()
    }

    /** The name the clip of `text` is kept under, as `used` reads it for `model` through this player. */
    const keptNameOf = (used: LoadedEngine, text: string, model: string | undefined) => keptName(used.sound(voiceOf(used, model)), isPadded(player), text)

    /**
     * The clip of a fixed phrase said before in the voice of `model`: this load's, or one kept from
     * another, copied to `file` and this load's from then on. Undefined where there is none yet.
     */
    const keptClip = async (text: string, model: string | undefined, file: string): Promise<string | undefined> => {
      const key = noticeKey(text, model)
      const cached = cachedNotices.get(key)
      if (cached !== undefined || keptIn === undefined) return cached
      const used = engine
      const isTaken = await takeKept($, keptIn, keptNameOf(used, text, model), file)
      // Switched meanwhile: the clip is the sound of another engine, which the file is synthesized over.
      if (!isTaken || used !== engine) return undefined
      cachedNotices.set(key, file)
      return file
    }

    /** Keeps the clip of a fixed phrase `used` synthesized, for later sessions; nothing waits for it, and a failure is logged alone. */
    const keepClip = (used: LoadedEngine, text: string, model: string | undefined, file: string) => {
      const folder = keptIn
      if (folder === undefined) return
      void keep($, folder, keptNameOf(used, text, model), file).catch((error: unknown) =>
        $.ui.log(`tts: a notice's clip was not kept: ${messageOf(error)}`, { to: "debug" }),
      )
    }

    /**
     * Synthesizes `speech` to `file`, with the fallback should the engine in use fail; true when the fallback read it.
     * `failed` is the engine's failure already met for this speech: the fallback reads at once, not after another.
     */
    const render = async (speech: Origin & { text: string; generation: number }, file: string, process: SpeechProcess, failed?: { error: unknown }) => {
      const isCurrent = () => isLive(speech)
      // A result of the engine before a switch says nothing of the one in use now.
      const used = engine
      try {
        if (failed !== undefined) throw failed.error
        await synthesize($, process, engine, speech.text, file, isCurrent, voiceOf(engine, speech.model))
        if (isCurrent() && used === engine) noteEngine()
        return false
      } catch (error) {
        if (isCurrent() && used === engine) noteEngine(error)
        if (!isCurrent() || fallback === undefined || config.fallback === undefined) throw error
        const names = [config.engine, config.fallback]
        await synthesize($, process, fallback, speech.text, file, isCurrent, voiceOf(fallback, speech.model)).catch((spareError: unknown) => {
          throw new Error([error, spareError].map((each, index) => `${names[index]}: ${messageOf(each)}`).join("、"))
        })
        reportFallback(error)
        return true
      }
    }

    /**
     * What plays `sentence` as the engine synthesizes it, once what comes before (VOICEVOX's audio query)
     * has run; undefined where the engine or the player cannot stream: a file is tried then. Throws what the
     * engine in use failed with, which a file would fail with too.
     */
    const prepareStream = async (sentence: Sentence): Promise<Omit<Source, "finish"> | undefined> => {
      const used = engine
      if (used.stream === undefined || used === refusedStream || player === undefined || !canStream(player, isWindows)) return undefined
      try {
        const steps = used.stream(sentence.text, voiceOf(used, sentence.model))
        const last = steps.at(-1)
        if (last === undefined) return undefined
        const stdout = await runSteps($, synthesisProcess, steps.slice(0, -1), () => isLive(sentence))
        return { argv: last.argv, stdin: typeof last.stdin === "function" ? last.stdin(stdout) : last.stdin, engine: used }
      } catch (error) {
        // An engine switched from meanwhile is not the one a file is asked of.
        if (used !== engine) return undefined
        throw error
      }
    }

    // Synthesis runs ahead of playback, one request at a time: a stream handed to playback is one until synthesized.
    let streamed = Promise.resolve()
    void (async () => {
      for (;;) {
        const sentence = await sentences.take()
        await streamed
        if (!isLive(sentence)) {
          settle(sentence)
          continue
        }
        synthesizing = sentence
        // Nothing live waiting or playing: the next sentence is being synthesized, which can take minutes.
        // Queued clips are not counted: ones given way to stay queued, and a live one is taken at once.
        if (playing === undefined || !isLive(playing)) publishSpeech({ state: "preparing", text: null })
        const file = sentence.cacheAs ?? `${directory}/${String(clipCount++).padStart(6, "0")}.wav`
        const isCurrent = () => isLive(sentence)
        const { generation: clipGeneration, step, priority, seq, model } = sentence
        let isHandedOff = false
        try {
          // A fixed phrase said before, in this load or another session, is said from its clip at once.
          const kept = sentence.cacheAs === undefined ? undefined : await keptClip(sentence.text, model, sentence.cacheAs)
          if (!isCurrent()) continue
          if (kept !== undefined) {
            queueClip({ text: sentence.text, file: kept, generation: clipGeneration, step, priority, model, seq, isCached: true })
            isHandedOff = true
            continue
          }
          // With nothing before it to play, a sentence plays as it is synthesized; after others, it is synthesized
          // while they play. A fixed phrase is synthesized to a file, kept to say again.
          const isFirst = ![...ahead].some(isLive)
          let source: Omit<Source, "finish"> | undefined
          let failed: { error: unknown } | undefined
          if (isFirst && sentence.cacheAs === undefined) source = await prepareStream(sentence).catch((error: unknown) => {
            failed = { error }
            return undefined
          })
          if (!isCurrent()) continue
          if (source !== undefined) {
            let finish = () => {}
            streamed = new Promise(resolve => {
              finish = resolve
            })
            queueClip({ text: sentence.text, file, generation: clipGeneration, step, priority, model, seq, source: { ...source, finish } })
            isHandedOff = true
            continue
          }
          const synthesizer = engine
          const isFallback = await render(sentence, file, synthesisProcess, failed)
          if (!isCurrent()) {
            await removeFiles($, [file])
            continue
          }
          // Done while the clip before plays; an untrimmed clip still plays.
          await runProcess($, synthesisProcess, prepareAudioCommand(file, player, isWindows), undefined, 30_000).catch(() => undefined)
          if (!isCurrent()) {
            await removeFiles($, [file, `${file}.t.wav`])
            continue
          }
          // A notice the fallback read is said this time only: the engine may be back next time. One read by
          // an engine switched from meanwhile is not the sound of the one in use.
          const isCached = sentence.cacheAs !== undefined && !isFallback && synthesizer === engine
          if (isCached) cachedNotices.set(noticeKey(sentence.text, model), file)
          queueClip({ text: sentence.text, file, generation: clipGeneration, step, priority, model, seq, isCached })
          isHandedOff = true
          if (isCached) keepClip(synthesizer, sentence.text, model, file)
        } catch (error) {
          await removeFiles($, [file])
          if (isCurrent()) reportError(error)
        } finally {
          synthesizing = undefined
          if (!isHandedOff) settle(sentence)
        }
      }
    })()

    // One session plays at a time: the floor is a lock all sessions on this machine share.
    let isHoldingFloor = false
    // Set when the floor cannot be used (no sh, an unwritable temporary folder): play alone, as before.
    let isFloorBroken = false
    // The clip waiting for the floor with the priority it waits with and whether within a limit, and whether that wait is restarted.
    let waiting: { clip: Clip; priority: number; isLimited: boolean } | undefined
    let isRewaiting = false
    refreshWait = () => {
      if (waiting === undefined || isRewaiting) return
      const { clip, priority, isLimited } = waiting
      if (priorityOf(clip) === priority && waitLimitOf(clip) > 0 === isLimited) return
      isRewaiting = true
      void floorProcess.stop()
    }

    // Releases and heartbeats run one at a time: a heartbeat never writes the floor back after a release.
    let floorOps = Promise.resolve()
    const floorOp = (op: () => Promise<void>) => {
      const run = floorOps.then(op)
      floorOps = run.catch(() => undefined)
      return run
    }
    releaseFloor = () => floorOp(async () => {
      if (!isHoldingFloor) return
      isHoldingFloor = false
      await $.process.run(releaseCommand(isWindows, floorName)).catch(() => undefined)
    })
    // Removes a floor a wait killed mid-way may have taken; one this session does not hold is left alone.
    const giveBackFloor = () => floorOp(async () => {
      await $.process.run(releaseCommand(isWindows, floorName)).catch(() => undefined)
    })
    // The priority of the clip played last; between clips, the floor goes to a session waiting with one above
    // the next clip's, the sentence being synthesized.
    let heldPriority = STREAM_PRIORITY
    const heartbeat = (canYield = false) => floorOp(async () => {
      if (!isHoldingFloor) return
      const beat = await $.process.run(heartbeatCommand(isWindows, floorName, canYield ? (synthesizing === undefined ? heldPriority : priorityOf(synthesizing)) : undefined)).catch(() => undefined)
      if (beat?.exitCode === FLOOR_LOST || beat?.exitCode === FLOOR_YIELDED) isHoldingFloor = false
    })

    /** Keeps the floor while more of this session's speech is coming, so no other session cuts in; gives it up once none is. */
    const holdFloor = async () => {
      while (isHoldingFloor && clips.size === 0) {
        if (unplayed.size === 0) return releaseFloor()
        let timer: { cancel: () => void } | undefined
        const isBeat = await Promise.race([
          clips.ready().then(() => false),
          new Promise<boolean>(resolve => {
            onAllPlayed = () => resolve(false)
            timer = $.clock.after(FLOOR_YIELD_CHECK_MS, () => resolve(true))
          }),
        ])
        onAllPlayed = () => {}
        timer?.cancel()
        // While the next clip is synthesized, which can take minutes, a more urgent session goes first.
        if (isBeat && clips.size === 0 && unplayed.size > 0) await heartbeat(true)
      }
    }

    /** Heartbeats while `playing` runs: a clip longer than the stale limit does not lose the floor. */
    const keepFloor = async <T,>(playing: Promise<T>): Promise<T> => {
      let isPlaying = true
      let timer: { cancel: () => void } | undefined
      const schedule = () => {
        timer = $.clock.after(FLOOR_HEARTBEAT_MS, () => {
          void heartbeat().then(() => {
            if (isPlaying) schedule()
          })
        })
      }
      schedule()
      try {
        return await playing
      } finally {
        isPlaying = false
        timer?.cancel()
      }
    }

    /**
     * Synthesizes to its file a clip queued to stream, holding the floor meanwhile; true when the fallback read it.
     * Undefined when a stop left it unread.
     */
    const readFile = async (clip: Clip, source: Source, player: string) => {
      const isFallback = await keepFloor(render(clip, clip.file, playbackProcess))
      // The engine is done with the clip: the next sentence is synthesized while it plays.
      source.finish()
      if (!isLive(clip)) return undefined
      await runProcess($, playbackProcess, prepareAudioCommand(clip.file, player, isWindows), undefined, 30_000).catch(() => undefined)
      return isFallback
    }

    /** Reads from its file a clip whose engine refused to stream. An engine that refuses again and reads that too is not asked to stream again. */
    const readInstead = async (clip: Clip, source: Source, player: string) => {
      // A stop leaves the file unread: that says nothing of the engine.
      const isFallback = await readFile(clip, source, player)
      if (isFallback !== false || source.engine !== engine) return
      const count = streamRefusals.engine === engine ? streamRefusals.count + 1 : 1
      streamRefusals = { engine, count }
      if (count >= STREAM_REFUSALS) refusedStream = engine
    }

    /** Notes what a stream that played says of its engine: a source that failed partway is an error, as a failed synthesis is. */
    const noteStream = (clip: Clip, source: Source, played: { code: number | null; stderr: string }) => {
      if (!isLive(clip)) return
      const isEngineInUse = source.engine === engine
      if (played.code === 0) {
        if (!isEngineInUse) return
        streamRefusals = { engine, count: 0 }
        return noteEngine()
      }
      if (!isStreamFailed(played.code, played.stderr)) return
      const error = new Error(`${config.engine} stream failed partway (exit ${played.code})`)
      if (isEngineInUse) noteEngine(error)
      reportError(error)
    }

    /**
     * Has Claude Code play `clip` (the player `claude`), checking first, with `priority`, that the floor is still
     * this session's, as guardedPlayCommand does for a player's process. Ends as that process would: 0 once
     * played, or a stop; the floor's code where it was handed over or lost.
     */
    const playThroughClaude = async (clip: Clip, priority: number | undefined): Promise<{ code: number | null; stderr: string }> => {
      if (priority !== undefined) {
        const guard = await playbackProcess.read($.process.spawn({ argv: guardedPlayCommand(isWindows, floorName, priority, noopCommand(isWindows)) }))
        if (guard.code !== 0) return guard
      }
      if (!isLive(clip)) return { code: null, stderr: "" }
      const encoded = await runProcess($, playbackProcess, base64Command(clip.file, isWindows), undefined, 30_000)
      if (!isLive(clip)) return { code: null, stderr: "" }
      if (encoded.code !== 0) throw new Error(`base64 exited ${encoded.code}: ${encoded.stderr.trim().slice(0, 200)}`)
      if (encoded.stdout.length >= MAX_BASE64) throw new Error("the clip is too long for the player claude")
      const controller = new AbortController()
      claudePlayback = controller
      try {
        const gain = Math.min(4, Math.max(0, config.volume))
        await $.audio.play({ base64: encoded.stdout.replace(/\s+/g, ""), mime: "audio/wav" }, { gain, signal: controller.signal })
      } finally {
        if (claudePlayback === controller) claudePlayback = undefined
      }
      return { code: 0, stderr: "" }
    }

    /** Plays `clip` on the floor; drops it instead when it is stream text that waited past the limit. */
    const playClip = async (clip: Clip, player: string) => {
      // Cleared once the engine refuses to stream: the clip is read from its file then.
      let source = clip.source
      // When a limited wait gives up: kept across waits again after a handover, so the limit is one in all.
      let deadline: number | undefined
      for (;;) {
        if (!isLive(clip)) return
        // The player was changed since the clip was queued to stream, to one that cannot.
        if (source !== undefined && !canStream(player, isWindows)) {
          await readFile(clip, source, player)
          source = undefined
          continue
        }
        const play = source === undefined
          ? playCommand(player, clip.file, config.volume, isWindows)
          : streamPlayCommand(clip.file, config.volume, source.argv, SYNTH_TIMEOUT_MS / 1000)
        const input = source?.stdin
        const finish = source?.finish
        const onStderr = finish === undefined ? undefined : (stderr: string) => isStreamSynthesized(stderr) && finish()
        const priority = priorityOf(clip)
        if (isBeforeTool(clip) && clip.seq <= quietThrough) return
        // Played alone where the floor is not used: no wait, no guard.
        const isAlone = isFloorBroken || !config.sharePlayback
        if (!isAlone && !isHoldingFloor) {
          // Only text before a tool call waits within a limit: a notice or an answer is never dropped.
          const now = await $.clock.now()
          if (waitLimitOf(clip) === 0) deadline = undefined
          else deadline ??= now + waitLimitOf(clip) * 1000
          const limit = deadline === undefined ? 0 : (deadline - now) / 1000
          if (deadline !== undefined && limit <= 0) {
            quietThrough = seq
            return
          }
          waiting = { clip, priority, isLimited: deadline !== undefined }
          // The floor is free most of the time: it is a wait only once another session is found to have it.
          const waited = await floorProcess.read($.process.spawn({ argv: acquireCommand(isWindows, floorName, priority, limit) }), stderr => {
            if (stderr.includes(FLOOR_TAKEN) && isLive(clip)) publishSpeech({ state: "waiting", text: clip.text })
          })
          waiting = undefined
          // Cleared on every way out, a stop's included: a flag left set would keep later waits from restarting.
          const isRestarted = isRewaiting
          isRewaiting = false
          // A wait cancelled just as it took the floor still holds it: it is given up once nothing is left to say.
          if (waited.code === 0) isHoldingFloor = true
          // A stop cancels the wait along with the clip; one killed mid-way may have taken the floor, so give it back.
          if (!isLive(clip)) {
            if (waited.code !== 0) await giveBackFloor()
            return
          }
          // The clip's priority or limit changed: wait again with the new ones.
          if (isRestarted) continue
          if (waited.code === FLOOR_TIMEOUT) {
            quietThrough = seq
            return
          }
          if (waited.code !== 0) {
            isFloorBroken = true
            $.ui.log(`tts: playback is not shared with other sessions: ${`exit ${waited.code} ${waited.stderr}`.trim().slice(0, 200)}`, { to: "debug" })
            await giveBackFloor()
            continue
          }
        }
        if (!isAlone) heldPriority = priority
        publishSpeech({ state: "playing", text: clip.text })
        const argv = isAlone ? play : guardedPlayCommand(isWindows, floorName, priority, play)
        const played = player === CLAUDE_PLAYER
          ? await keepFloor(playThroughClaude(clip, isAlone ? undefined : priority))
          : await keepFloor(playbackProcess.read($.process.spawn({ argv, input }), onStderr))
        // Handed to a session with something more urgent, or lost as stale: wait for the floor again.
        if (!isAlone && floorOutcome(played.code, played.stderr) !== undefined) {
          isHoldingFloor = false
          continue
        }
        // Cleared by a clip heard, not by one synthesized: synthesis runs ahead of playback.
        if (played.code === 0 && failure !== undefined) {
          failure = undefined
          showStatus()
        }
        if (source === undefined) return
        if (!isStreamRefused(played.code, played.stderr)) return noteStream(clip, source, played)
        await readInstead(clip, source, player)
        source = undefined
      }
    }

    void (async () => {
      for (;;) {
        await holdFloor()
        const clip = await clips.take()
        if (isLive(clip) && player !== undefined) {
          playing = clip
          try {
            await playClip(clip, player)
          } catch (error) {
            if (isLive(clip)) reportError(error)
          } finally {
            playing = undefined
          }
        }
        ahead.delete(clip)
        clip.source?.finish()
        // Published before the files are removed.
        // Counted by speech, not by response: one response's sentences share a key.
        // A clip given way to (not one a stop dropped) leaves the answer that replaces it being synthesized.
        if (clip.generation === generation) {
          const isMore = [...unplayed.values()].reduce((sum, count) => sum + count, 0) > 1
          publishSpeech(isMore ? { state: "preparing", text: null } : { state: "idle", text: null })
        }
        // A clip read from its file after all may have been stopped while trimmed.
        const files = [`${clip.file}.v.wav`, ...(clip.source === undefined ? [] : [`${clip.file}.t.wav`])]
        if (clip.isCached !== true) files.push(clip.file)
        await removeFiles($, files)
        settle(clip)
      }
    })()

    // Checked at once, so a start or an engine switch shows a dead engine before anything is read.
    recheckEngine = () => {
      failure = undefined
      showEngineIssue(undefined)
      if (!isEnabled) return publishEngine("off")
      publishEngine("checking")
      const checked = engine
      const news = ++engineNews
      checkedVoice = voiceOf(engine, currentModel)
      void checkEngine($, checked, checkedVoice).then(state => {
        if (checked !== engine || news !== engineNews) return
        if (state === "ok") publishEngine("ok")
        else showEngineIssue(state)
      })
    }
    republishState = () => {
      shownSpeech = ""
      shownEngine = ""
      publishSpeech(lastSpeech)
      recheckEngine()
    }
    recheckEngine()

    // Immediate: `/tts stop` has to land while a reply is still being read.
    await $.command.register({ name: "tts", description: DESCRIPTION, argumentHint: ARGUMENT_HINT, immediate: true })
    return started
  })

  on("session.end", async ($, e, next) => {
    isEnded = true
    await stop()
    await releaseFloor()
    cachedNotices.clear()
    if (directory !== "") await $.process.run(removeDirectoryCommand(directory, isWindows))
    directory = ""
    await update($, audioDirectory, () => null)
    return next(e)
  }).catch(($, e, next) => next(e))

  // /clear, resume and /branch keep this module alive without another session.start, and reset
  // $.state, which holds the directory for the next reload to remove.
  on("classic.SessionStart", { source: ["clear", "resume", "fork"] }, async ($, e, next) => {
    if (directory === "") directory = await prepareDirectory($, isWindows)
    else await update($, audioDirectory, () => directory)
    isEnded = false
    await update($, floorId, () => floorName)
    republishState()
    await reloadBy(last => dictionaryHere($, place.root, isWindows, last))
    return next(e)
  }).catch(($, e, next) => next(e))

  on("command.run", { command: "tts" }, async ($, e) => {
    // A pin set by another session, or a directory moved to since, is in effect from here on.
    moveTo(await readPlace($, place))
    await reloadBy(last => dictionaryHere($, place.root, isWindows, last))
    const [action = "", ...rest] = e.args.trim().split(/\s+/)
    switch (action) {
      case "": {
        const [[used, spare], voice, speech, home] = await Promise.all([
          checkUsed($, here()),
          voiceInUse($, here()),
          read($, speechState),
          isWindows ? $.env.get("USERPROFILE") : $.env.get("HOME"),
        ])
        const pin = pinned()
        return reply(statusText({
          config,
          speed: currentValue("speed", here()),
          speech: speech.state,
          isMuted: isTurnMuted,
          directory: shortPath(place.root, home),
          pinned: pin && shortPath(pin.directory, home),
          engine: used,
          fallback: spare,
          voice,
          player: config.player === "auto" && player !== undefined ? `${player}（自動で選んだもの）` : player,
          failure,
          dictionary: {
            user: loaded.dictionary.words.filter(word => word.scope === "user").length,
            repo: loaded.dictionary.words.filter(word => word.scope === "repo").length,
            isRepo: loaded.paths.isRepo,
          },
        }))
      }
      case "on": {
        // Asked before it is saved, which reloads this module.
        const trouble = await troubleNow($, here())
        return reply((await setEnabled($, true)) ?? noted("オンにしました", ...trouble))
      }
      case "off":
        await stop()
        return reply((await setEnabled($, false)) ?? "オフにしました（/tts on で戻ります）")
      case "stop":
        isTurnMuted = true
        await stop()
        return reply("止めました。次のターンからまた読みます")
      case "test": {
        const texts = toSentences(e.args.trim().replace(/^test(?:\s+|$)/, "") || "読み上げのテストです。", readAloud)
        if (texts.length === 0) return reply("読む文がありません（コードブロック・表・URL は読みません）")
        // Queued before the engine is checked, so that the sound does not wait for the check.
        enqueue(texts)
        const sentences = texts.filter((text): text is string => typeof text === "string")
        const [[problem, ...fixes], readings] = await Promise.all([
          troubleNow($, here()),
          readingsOf($, engine, voiceOf(engine, currentModel), sentences),
        ])
        if (problem !== undefined) return reply(noted(problem, ...fixes))
        // How the engine reads it, where it says: a word read wrong is fixed with /tts dict.
        const readAs = readings.filter((reading): reading is string => reading !== undefined)
        return reply(noted(
          `テストの文を ${config.engine} で読みます`,
          ...(engine.note === undefined ? [] : [engine.note]),
          ...(readAs.length === 0 ? [] : [`読み: ${readAs.join(" ")}`]),
        ))
      }
      case "replay": {
        const messages = await $.session.messages()
        if (rest[0] !== "select") {
          const answer = lastAnswer(messages)
          if (answer === undefined) return reply("読み直せる回答がまだありません")
          await replay(answer)
          return reply("直前の回答を読み直します")
        }
        replayChoices = replayBlocks(messages)
        const picked = rest[1] === undefined ? undefined : replayChoices[Number(rest[1])]
        if (picked !== undefined) {
          await replay(picked)
          return reply("選んだ発言を読み直します")
        }
        const options = replayOptions(replayChoices)
        if (options.length === 0) return reply("読み直せる発言がまだありません")
        return offer($, { action: "replay", title: "読み直す発言（新しい順）", usage: "/tts replay select <番号>", options, value: options[0]!.value })
      }
      // `/tts model` is what `/tts voice` with a model was called at first: it still runs, unlisted, and takes any model's name.
      case "voice":
      case "model": {
        const [first, ...others] = rest
        if (first === undefined) return action === "model" ? offerModels($, here()) : offerVoices($, here())
        const isModel = action === "model" || isModelName(first, engine.voices?.byModel ?? {}, currentModel)
        const model = isModel ? toModelName(first) : undefined
        const voice = (isModel ? others : rest).join(" ")
        return voice === "" ? offerVoices($, here(), model) : setVoice($, here(), voice, model)
      }
      case "mode":
      case "summary":
      case "speed":
      case "volume":
        return rest[0] === undefined ? offerValues($, here(), action) : reply(await save($, here(), action, rest[0]))
      case "engine":
        return rest[0] === undefined ? offerEngines($, here()) : reply(await save($, here(), action, rest[0]))
      case "pin": {
        if (pinned()?.directory === place.root) {
          return reply(noted(`このフォルダはもう固定しています（${await engineAndVoice($, here())}）`, "やめるには /tts unpin"))
        }
        const voice = engine.voices?.current
        const pin: Pin = { engine: config.engine, voices: voice ? { [config.engine]: voice } : {} }
        const stored = { ...toPins(await $.store.get(PINS_KEY)), [place.root]: pin }
        await $.store.set(PINS_KEY, stored)
        applyPins(stored)
        return reply(noted(
          `このフォルダに固定しました（${await engineAndVoice($, here())}）`,
          "/tts engine と /tts voice は、このフォルダだけに効きます",
          "やめるには /tts unpin",
        ))
      }
      case "unpin": {
        const pin = pinned()
        if (pin === undefined) return reply("このフォルダは固定していません（/tts pin で固定します）")
        const previous = await engineAndVoice($, here())
        const { [pin.directory]: _unpinned, ...stored } = toPins(await $.store.get(PINS_KEY))
        await $.store.set(PINS_KEY, stored)
        applyPins(stored)
        const unpinned = pin.directory === place.root ? "固定" : `${pin.directory} の固定`
        return reply(`${unpinned}をやめました: ${previous} → ${await engineAndVoice($, here())}`)
      }
      case "dict":
      case "fix": {
        const home = await (isWindows ? $.env.get("USERPROFILE") : $.env.get("HOME")).catch(() => undefined)
        const lexicon = lexiconWith(() => reloadBy(last => dictionaryHere($, place.root, isWindows, last)), home)
        return action === "fix" ? fixCommand($, lexicon) : dictionaryCommand($, lexicon, e.args.trim().replace(/^dict(?:\s+|$)/, ""))
      }
      case "cache": {
        if (keptIn === undefined) return reply("通知の音声は、このセッションの間だけ使い回します（保存するフォルダを Claude Code がくれません）")
        const home = await (isWindows ? $.env.get("USERPROFILE") : $.env.get("HOME")).catch(() => undefined)
        const where = shortPath(keptIn, home)
        if (rest[0] !== "clear") return reply(noted(`通知の音声を ${await countKept($, keptIn)} 件保存しています（${where}）`, "作り直すには /tts cache clear"))
        // This load's clips go too: the next notice is synthesized again, and kept anew.
        cachedNotices.clear()
        return reply(`保存していた通知の音声を ${await clearKept($, keptIn)} 件消しました。次に言うときに作り直します`)
      }
      case "config":
        // Opened for the person at this terminal; while a turn runs, Claude Code would hold it back until the turn ends.
        return openConfig($, e.origin.kind === "composer" && !isTurnRunning)
      case "help":
        return reply(HELP)
      default:
        return reply(`${action} というコマンドはありません\n\n${HELP}`)
    }
  })

  // The picker a `/tts` command without a value opens: a pick saves the setting and closes the pane.
  on("ui.render", { component: "Pane", requestId: PICKER_PANE }, async ($, e) => {
    const shown = await readPicker($)
    if (e.surface === "mobile" || shown === null || shown.options.length === 0) {
      const { Text } = $.ui.resolve(e)
      return <Text dimColor>{shown === null || shown.options.length === 0 ? "選べるものがありません" : pickerText(shown)}</Text>
    }
    const { Box, Text, Select } = $.ui.resolve(e)
    const { key, rows, value } = pickerView(shown)
    const say = ({ text }: CommandRunResult) => {
      if (text !== undefined) $.ui.toast(`tts: ${text.replaceAll("\n→ ", "。")}`)
    }
    return (
      <Box flexDirection="column">
        <Text dimColor>{`${shown.title}  ↑↓ で選び、Enter で決定、Esc で閉じる`}</Text>
        <Select
          key={key}
          options={rows.map(row => ({ value: row.value, label: row.label ?? row.value }))}
          value={value}
          autoFocus
          onSelect={async picked => {
            await $.ui.close({ id: PICKER_PANE })
            // Another list opens in a pane of its own size, which takes the keys again.
            const turned = turnTo(shown, picked)
            if (turned !== undefined) await openPicker($, turned)
            else if (picked === MODELS_ROW.value) say(await offerModels($, here()))
            else if (shown.action === "model") say(await offerVoices($, here(), picked))
            else if (shown.action === "replay") {
              const text = replayChoices[Number(picked)]
              if (text === undefined) $.ui.toast("tts: その発言はもう選べません。/tts replay select からやり直してください")
              else await replay(text)
            } else say(reply(await save($, here(), shown.action, picked, shown.model, id => nameIn(shown.options, engine, id))))
          }}
        />
      </Box>
    )
  })

  // The dictionary pane `/tts dict` and `/tts fix` open: a word picked is heard, then given its reading in
  // the field below the list; the model's proposals are taken or left out, then saved together.
  on("ui.render", { component: "Pane", requestId: DICTIONARY_PANE }, async ($, e) => {
    const view = await readDictionaryPane($)
    const { Box, Text, Select, Input } = $.ui.resolve(e)
    if (view === null) return <Text dimColor>辞書の一覧はありません。/tts dict で開きます</Text>
    if (e.surface === "mobile" || view.kind === "fixing") {
      const hint = view.kind === "fixing" && view.note === undefined ? "数十秒かかることがあります。Esc で閉じる" : "Esc で閉じる"
      return (
        <Box flexDirection="column">
          <Text>{viewText(view)}</Text>
          {e.surface !== "mobile" && <Text dimColor>{hint}</Text>}
        </Box>
      )
    }
    const lexicon = lexiconWith(() => reloadBy(last => dictionaryHere($, place.root, isWindows, last)))
    const show = (next: DictionaryView) => showOnPane($, next)
    const focus = (key: string) => $.ui.focus({ requestId: DICTIONARY_PANE, key }).catch(() => undefined)
    // What the pane shows as a key or the field acts on it: the draw may be behind.
    const current = async <K extends DictionaryView["kind"]>(kind: K) => {
      const now = await readDictionaryPane($)
      return now?.kind === kind ? (now as DictionaryView & { kind: K }) : undefined
    }
    if (view.kind === "words") {
      const row = view.editing === undefined ? undefined : view.rows[view.editing]
      return (
        <Box flexDirection="column">
          <Text dimColor>言葉を選んで Enter で聞き、下の欄に読みを書いて Enter で保存。Esc で閉じる</Text>
          {view.last !== undefined && <Text>{`直前の文: ${view.last.text}`}</Text>}
          {view.last?.reading !== undefined && <Text dimColor>{`読み: ${view.last.reading}`}</Text>}
          <Select
            key="words"
            options={wordOptions(view)}
            value={view.editing === undefined ? undefined : `${WORD_ROW}${view.editing}`}
            autoFocus
            onSelect={async picked => {
              const now = await current("words")
              if (now === undefined) return
              if (picked === FIX_ROW) return fixFromPane($, lexicon, now)
              if (picked === SCOPE_ROW) return show(switchScope(now))
              const next = await pickWord(lexicon, now, Number(picked.slice(WORD_ROW.length)))
              await show(next)
              if (next.kind === "words" && next.editing !== undefined) await focus(`reading-${next.editing}`)
            }}
          />
          {row !== undefined && (
            <Input
              key={`reading-${view.editing}`}
              label={`${row.word} の読み: `}
              value={row.reading ?? ""}
              placeholder="カタカナかひらがなで。空にすると辞書から消します"
              submitLabel="保存"
              onSubmit={async written => {
                const now = await current("words")
                if (now === undefined) return
                await show(await saveRow($, lexicon, now, written))
                await focus("words")
              }}
            />
          )}
          {view.note !== undefined && <Text dimColor>{view.note}</Text>}
        </Box>
      )
    }
    return (
      <Box flexDirection="column">
        <Text dimColor>Enter で ☑ と ☐ を切り替え。読みを変えるなら下の欄に「言葉=読み」。Esc で閉じる</Text>
        <Select
          key="proposals"
          options={proposalOptions(view)}
          value={view.at === undefined ? undefined : `${PROPOSAL_ROW}${view.at}`}
          autoFocus
          onSelect={async picked => {
            const now = await current("review")
            if (now === undefined) return
            if (picked === SCOPE_ROW) return show(switchScope(now))
            if (picked !== SAVE_ROW) return show(toggleProposal(now, Number(picked.slice(PROPOSAL_ROW.length))))
            await $.ui.close({ id: DICTIONARY_PANE })
            const said = await saveProposals($, lexicon, now)
            $.ui.toast(`tts: ${said.replaceAll("\n→ ", "。")}`)
          }}
        />
        <Input
          key={`edit-${view.edits}`}
          label="読みを変える: "
          placeholder="言葉=読み（例: Claude=クロード）"
          submitLabel="反映"
          onSubmit={async written => {
            const now = await current("review")
            if (now === undefined) return
            await show(editProposal(now, written))
            await focus("proposals")
          }}
        />
        {view.note !== undefined && <Text dimColor>{view.note}</Text>}
      </Box>
    )
  })

  // The words after `/tts` are completed as they are typed; the voices, once the engine has listed them.
  on("prompt.autocomplete", { text: /^\/tts\s/ }, async ($, e, next) => {
    const beneath = await next(e)
    const before = e.text.slice(0, e.start)
    const { voices } = engine
    const isVoice = voices !== undefined && /^\/tts\s+(voice|model)\s/.test(before)
    if (isVoice && listing?.url !== voices.url) {
      const listed = fetchVoices($, engine).then(answer => {
        if ("voices" in answer) return answer.voices
        // Asked again as the next letter is typed: the engine may have started since.
        listing = undefined
        return []
      })
      listing = { url: voices.url, voices: listed }
    }
    const byModel = voices?.byModel ?? {}
    const suggestions = complete(before, e.token, {
      currentValue: setting => currentValue(setting, here()),
      engines: (Object.keys(ENGINES) as EngineName[]).map(name => ({ value: name, label: ENGINES[name].load(options, isWindows).location })),
      voices: isVoice ? ((await listing?.voices) ?? []) : [],
      voice: voices?.current,
      byModel,
      models: voices === undefined ? [] : modelNames(byModel, currentModel),
      model: currentModel,
      words: loaded.dictionary.words,
    })
    return { suggestions: [...beneath.suggestions, ...suggestions] }
  }).catch(($, e, next) => next(e))

  // The rows of an engine not in use are left out of `/config`, and the ones a pin overrides here are named as the others'.
  on("config.describe", { key: /^tts\./ }, async ($, e, next) =>
    describeRow(e.key, await next(e), { set: { engine: setEngine, fallback: setFallback }, pin: pinned()?.pin }),
  ).catch(($, e, next) => next(e))

  // `/config` refuses a value nothing could be read with, and says what it takes.
  on("config.set", { key: /^tts\./ }, ($, e, next) => {
    const refusal = refusalOf(e.key.replace(/^tts\./, ""), e.value)
    return refusal === undefined ? next(e) : { deny: refusal }
  }).catch(($, e, next) => next(e))

  // `/model` switched: what is said before the next response is read in the new model's voice.
  on("classic.PostModelSwitch", async ($, e, next) => {
    useModel(e.to_model)
    return next(e)
  }).catch(($, e, next) => next(e))

  on("prompt.submit", async ($, e, next) => {
    if (config.interruptOnPrompt) await stop()
    // The reply is read as the directory it is written in has it, its dictionary as its files hold it now.
    moveTo(await readPlace($, place))
    await reloadBy(last => dictionaryHere($, place.root, isWindows, last))
    return next(e)
  }).catch(($, e, next) => next(e))

  // Esc at the prompt stops the reading once Claude is done. While it works, Esc interrupts it as ever,
  // and the aborted turn stops the reading (turn.complete).
  on("ui.key", { component: "Prompt", key: "escape" }, ($, e, next) => {
    if (!isEscapeForSpeech(e, { isOn: isEnabled && config.stopOnEscape, isSpeaking, activity })) return next(e)
    // Taken at once, as a key unanswered in 50 ms goes on; what was queued is cleaned up after.
    void stop()
    return {}
  })

  // Asks the model to write what reads well aloud, and a summary to read in its place; notify mode reads none of its text.
  on("prompt.compose", async ($, e, next) => {
    const composed = await next(e)
    if (!isEnabled || config.mode === "notify") return composed
    const added = [
      ...(config.modelPrompt === "" ? [] : [{ id: "tts:spoken", text: config.modelPrompt, scope: "session" as const }]),
      ...(config.summary ? [{ id: "tts:summary", text: SUMMARY_PROMPT, scope: "session" as const }] : []),
    ]
    return added.length === 0 ? composed : { sections: [...composed.sections, ...added] }
  }).catch(($, e, next) => next(e))

  on("turn.start", async ($, e, next) => {
    // A subagent's turn, should one start here, is no new turn of the main loop: its steps are not counted.
    if (!("agentId" in e) || e.agentId === undefined) {
      isTurnRunning = true
      isTurnMuted = false
      stopFailure = undefined
      turnFirstStep = stepCount + 1
    }
    return next(e)
  })

  // The kind of API failure the main loop's turn stopped on, which turn.complete, raised next, says.
  on("classic.StopFailure", ($, e, next) => {
    if (e.agent_id === undefined) stopFailure = e.error
    return next(e)
  }).catch(($, e, next) => next(e))

  on("turn.complete", async ($, e, next) => {
    if (e.agentId === undefined) isTurnRunning = false
    if (e.reason === "aborted" && e.agentId === undefined) await stop()
    // An answer streaming when `$.tts` stopped is not read at the turn's end either; a notice still is.
    const isDropped = stoppedResponse === responseCount
    if (isEnabled && !isTurnMuted && e.agentId === undefined) {
      // Stream: text from before the answer still waiting gives way to the answer, read from its start.
      // Once the answer is being read, nothing earlier waits and it reads on: it is never said twice.
      if (config.mode === "stream" && e.reason === "answer") {
        answerSteps.add(stepCount)
        refreshWait()
      }
      if (config.mode === "stream" && e.reason === "answer" && e.answer !== "" && !isDropped && hasUnplayedBefore(stepCount)) {
        // Only this turn's speech gives way: an earlier turn's answer still playing reads on before this one.
        await skipTurnSpeech()
        const budget: Budget = { spoken: 0, isCut: false, priority: ANSWER_PRIORITY, model: currentModel }
        enqueue(toSentences(answerText(e.answer), readAloud), budget)
        finishResponse(budget)
      }
      if (config.mode === "final" && e.reason === "answer" && !isDropped) {
        const budget: Budget = { spoken: 0, isCut: false, priority: ANSWER_PRIORITY, model: currentModel }
        enqueue(toSentences(answerText(e.answer), readAloud), budget)
        finishResponse(budget)
      }
      // An API error is said by its kind: the rate limit, the server's side or the account, else as an error.
      const notice = e.reason === "error" ? failureNotice(stopFailure) : TURN_NOTICES[e.reason]
      // Said as it is: a notice is no sentence read lately for /tts dict to list.
      if (notice !== undefined && (config.mode === "notify" || notice !== "done")) sayFixed(notices()[notice], noticeOrigin())
    }
    const completed = await next(e)
    // Placed once the turn has ended, so the row comes after everything the turn wrote.
    if (isEnabled && config.replayButton && e.agentId === undefined && e.reason === "answer" && e.answer.trim() !== "") {
      const updated = await update($, answerRows, ({ rows, count, reading }) => {
        const row: AnswerRow = { id: `answer-${count + 1}`, text: e.answer, model: currentModel }
        return { rows: [...rows, row].slice(-MAX_ANSWER_ROWS), count: count + 1, reading }
      })
      const id = `answer-${updated.count}`
      // The answer is read now where its mode reads answers and speech is still queued: in stream, it may be done already.
      // Asked once the row is stored: the last clip may have ended meanwhile, and nothing would mark the row idle after.
      if (config.mode !== "notify" && !isTurnMuted && !isDropped && unplayed.size > 0) publishReading(id)
      // Display only: a surface that cannot draw the row, or a Claude Code without rows, leaves the answer as it was.
      await $.ui.place({ id }).then(
        placed => placed.isPlaced || $.ui.log(`tts: no replay row: ${placed.reason}`, { to: "debug" }),
        (error: unknown) => $.ui.log(`tts: no replay row: ${String(error)}`, { to: "debug" }),
      )
    }
    return completed
  })

  // The row under an answer: a button that reads it again, whole, and stops it while it is read.
  on("ui.render", { component: "Placed" }, async ($, e, next) => {
    if (e.props.plugin !== "tts") return next(e)
    const { rows, reading } = await read($, answerRows)
    const row = rows.find(each => each.id === e.props.id)
    // A row past the ones kept draws nothing.
    if (row === undefined) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const isReading = reading === row.id
    // Asked for the row being read alone: it is drawn again with every sentence.
    const isWaiting = isReading && (await read($, speechState)).state === "waiting"
    const readAgain = async () => {
      if (!isEnabled) return $.ui.toast("tts: オフです。/tts on で読み上げます")
      await replay(row.text, row.model)
      // Code or tables alone leave nothing to read.
      if (unplayed.size > 0) publishReading(row.id)
    }
    return (
      <Box>
        <Button
          key="replay"
          label={isReading ? "■ 止める" : "▶ 読み上げ"}
          dimColor={!isReading}
          onPress={() => (isReading ? stop() : readAgain())}
        />
        {isReading && <Text dimColor>{isWaiting ? " ほかのセッションの順番待ち" : " 読み上げ中"}</Text>}
      </Box>
    )
  })

  // Whatever the mode, a dialog waiting for the person cuts off the reading and is announced.
  on("tool.call", async ($, e, next) => {
    if (isEnabled && DIALOG_TOOLS.has(e.tool)) {
      await stop()
      const { notice, detail } = dialogSpeech(e.tool, e, notices(), readAloud)
      queueNotice(notice)
      enqueue(detail)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Raised as a permission dialog is about to be shown, not for a call a rule or the mode settles.
  on("classic.PermissionRequest", async ($, e, next) => {
    if (isEnabled && !DIALOG_TOOLS.has(e.tool_name)) {
      await stop()
      const { notice, detail } = dialogSpeech(e.tool_name, e.tool_input, notices(), readAloud)
      queueNotice(notice)
      enqueue(detail)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // A wait no hook above announces (a sandboxed command asking for the network, a teammate's request, ...)
  // cuts off the reading and is announced, once as it starts: the same state heard again says nothing.
  on("session.state", async ($, e, next) => {
    const isNewWait = e.status === "waiting" && (activity.status !== "waiting" || activity.waitingFor !== e.waitingFor)
    activity = { status: e.status, waitingFor: e.waitingFor }
    const notice = isNewWait ? waitingNotice(e.waitingFor, notices()) : undefined
    if (isEnabled && notice !== undefined && notice !== "") {
      await stop()
      queueNotice(notice)
    }
    return next(e)
  })

  // Speaks the main loop's text as it streams; thinking, tool calls and subagents stay silent.
  on("turn.step", async function* ($, e, next) {
    const stream = next(e)
    if (e.agentId === undefined) {
      responseCount += 1
      useModel(e.model)
      // A file changed since is read for the sentences after: the response does not wait for it.
      void reloadBy(last => dictionaryHere($, place.root, isWindows, last))
    }
    if (!isEnabled || config.mode !== "stream" || e.agentId !== undefined) return yield* stream

    // Each response has its own budget: text before a tool call does not use up the answer's.
    // It is read in the voice of the model it names, a fallback's included.
    const budget: Budget = { spoken: 0, isCut: false, step: ++stepCount, priority: STREAM_PRIORITY, model: e.model }
    // Text of the response before waits as text before a tool call from now on.
    refreshWait()
    const splitter = new SpeechSplitter(readAloud)
    // A response opening with a summary line is heard as that line alone.
    const summary = config.summary ? new SummaryFilter() : undefined
    const responseGeneration = generation
    const queueResponse = (texts: readonly Spoken[]) => {
      if (!isTurnMuted && responseGeneration === generation) enqueue(texts, budget)
    }
    let block: number | undefined
    try {
      for await (const chunk of stream) {
        if (chunk.kind === "text") {
          if (block !== undefined && block !== chunk.index) queueResponse([...splitter.push(summary?.flush() ?? ""), ...splitter.flush()])
          block = chunk.index
          queueResponse(splitter.push(summary === undefined ? chunk.text : summary.push(chunk.text)))
        }
        // The response's last chunk says it ends calling a tool: its text comes before one from now on.
        if (chunk.kind === "stop" && chunk.stopReason === "tool_use" && budget.step !== undefined) {
          toolSteps.add(budget.step)
          refreshWait()
        }
        yield chunk
      }
    } finally {
      // Runs even when the engine stops pulling after the last chunk: the line without a newline is said too.
      queueResponse(splitter.push(summary?.flush() ?? ""))
      // Text before a tool call is no answer: what followed its summary line is read too.
      if (summary !== undefined && budget.step !== undefined && toolSteps.has(budget.step)) queueResponse(splitter.push(summary.release()))
      queueResponse(splitter.flush())
      if (!isTurnMuted && responseGeneration === generation) finishResponse(budget)
    }
    return stream.result
  })
}

/**
 * Removes files through Claude Code, with no command run for them; a file already gone, or never written
 * (a clip's trimmed or louder copy), is no error. The directory holding them is removed by a command.
 */
async function removeFiles($: EngineInterface, files: string[]) {
  await Promise.all(
    files.map(file =>
      $.fs.remove(file).catch((error: unknown) => {
        if (!/ENOENT/.test(String(error))) $.ui.log(`tts: could not remove ${file}: ${String(error)}`, { to: "debug" })
      }),
    ),
  )
}

/** Creates a temporary directory, removing the previous module's files after a reload. */
async function prepareDirectory($: EngineInterface, isWindows: boolean): Promise<string> {
  const previous = await read($, audioDirectory)
  if (previous !== null) await $.process.run(removeDirectoryCommand(previous, isWindows))
  const created = await $.process.run(tempDirectoryCommand(isWindows))
  if (created.exitCode !== 0 || created.stdout.trim() === "") throw new Error("tts: could not create a private audio directory")
  const directory = created.stdout.trim()
  await update($, audioDirectory, () => directory)
  return directory
}

/** The dictionary as the files for `root` hold them now: their paths are worked out again where the session moved. */
async function dictionaryHere($: EngineInterface, root: string, isWindows: boolean, last: LoadedDictionary): Promise<LoadedDictionary> {
  const paths = last.paths.root === root ? last.paths : await dictionaryPaths($, root, isWindows)
  return loadDictionary($, paths, last)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// What is handed $ is a function declared at the top of this file or of one it imports: the validator follows $ nowhere else.

/** Runs an engine's commands for one sentence, in `voice` where given; throws on the first that fails. */
async function synthesize(
  $: EngineInterface,
  process: SpeechProcess,
  engine: LoadedEngine,
  text: string,
  file: string,
  isCurrent: () => boolean,
  voice: string | undefined,
) {
  await runSteps($, process, engine.synthesis(text, file, voice), isCurrent)
}

/** Runs commands in turn, each fed the one before's stdout as it asks; gives the last stdout, and throws on the first that fails. */
async function runSteps($: EngineInterface, process: SpeechProcess, steps: Step[], isCurrent: () => boolean): Promise<string> {
  let stdout = ""
  for (const step of steps) {
    if (!isCurrent()) return stdout
    const stdin = typeof step.stdin === "function" ? step.stdin(stdout) : step.stdin
    const ran = await runProcess($, process, step.argv, stdin, SYNTH_TIMEOUT_MS)
    if (ran.code !== 0) {
      const output = (ran.stderr || ran.stdout).trim().slice(0, 200)
      throw new Error(`${step.argv[0]} exited ${ran.code}${output === "" ? "" : `: ${output}`}`)
    }
    stdout = ran.stdout
  }
  return stdout
}

/** A cancellable command with the same time limit synthesis had under process.run. */
async function runProcess($: EngineInterface, process: SpeechProcess, argv: string[], input: string | undefined, timeoutMs: number) {
  const running = process.read($.process.spawn({ argv, input }))
  let timedOut = false
  const timer = $.clock.after(timeoutMs, () => {
    timedOut = true
    void process.stop()
  })
  try {
    const result = await running
    if (timedOut) throw new Error(`${argv[0]} timed out`)
    return result
  } finally {
    timer.cancel()
  }
}
