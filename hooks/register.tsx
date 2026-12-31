import { atom, read, update } from "claude-code"
import type { EngineInterface, Register, SessionState as SessionActivity } from "claude-code"

import type { AnswerRow, AnswerRows, EngineState, Picker, PickerOption, Setting, SpeechState, Tts } from "../types"

import { Channel } from "./channel"
import { ARGUMENT_HINT, type CompletionFacts, completeTts, HELP, ttsArguments } from "./commands"
import { inertSettings, type Notices, type ReadMode, toConfig } from "./config"
import { DIALOG_TOOLS, dialogSpeech, waitingNotice } from "./dialog-text"
import { isEscapeForSpeech } from "./escape"
import {
  ANSWER_PRIORITY,
  acquireCommand,
  FLOOR_LOST,
  FLOOR_TIMEOUT,
  FLOOR_YIELDED,
  floorOutcome,
  guardedPlayCommand,
  heartbeatCommand,
  NOTICE_PRIORITY,
  releaseCommand,
  STREAM_PRIORITY,
} from "./floor"
import { type EngineName, ENGINES, type LoadedEngine, type Step, UnsetError } from "./engines"
import { formatModelVoices, MODEL_FAMILIES, modelNameOf, toModelName, voiceOfModel } from "./model-voices"
import { type Pin, PINS_KEY, type Pins, pinnedOptions, toPins } from "./pins"
import { lastAnswer, replayBlocks, replayOptions } from "./replay"
import { removeDirectoryCommand, tempDirectoryCommand } from "./platform"
import {
  base64Command,
  CLAUDE_PLAYER,
  canStream,
  findPlayerCommand,
  isStreamFailed,
  isStreamRefused,
  isStreamSynthesized,
  noopCommand,
  playCommand,
  prepareAudioCommand,
  streamPlayCommand,
} from "./player"
import { SpeechProcess } from "./process"
import {
  BAD_MODEL_NAME,
  type Change,
  DEFAULT_VOICE,
  DEFAULT_VOICE_LABEL,
  MODE_LABELS,
  MODES,
  noVoices,
  optionLine,
  planChange,
  planModelVoice,
  scaleChoices,
  SETTING_LABELS,
} from "./settings"
import {
  CHECK_WORDS,
  configText,
  type EngineCheck,
  type EngineFacts,
  engineLine,
  onOff,
  type SettingRow,
  statusText,
  voiceText,
} from "./status"
import { SUMMARY_PROMPT, SummaryFilter, summaryOf } from "./summary"
import { capLength, QUOTE_ENDED, QUOTED, SKIPPED_CODE, SKIPPED_TABLE, type Spoken, SpeechSplitter, toSentences } from "./speech-text"

/** What the typeahead says of `/tts`; `state`, what is in effect, where known. */
function describeTts(state?: string): string {
  return `Claude の返答を読み上げる${state === undefined ? "" : `（今: ${state}）`}。/tts だけで状態と変え方の案内`
}
const DESCRIPTION = describeTts()
/** How `/config` names this mod's settings: `tts.<field>`. */
const CONFIG_PREFIX = "tts."
/** Which notice notify mode says as a turn ends; an interrupted turn stays silent. */
const TURN_NOTICES: Partial<Record<string, keyof Notices>> = { answer: "done", error: "error", refusal: "refusal" }
const PICKER_PANE = "tts-picker"
// Claude Code refuses a Select with more than 64 options.
const PICKER_PAGE_SIZE = 64
const picker = atom({ plugin: "tts", key: "picker" } as const, null as Picker | null)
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

/** `cacheAs` keeps the synthesized clip at that path for the next time; `seq` numbers speech in the order queued. */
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
  // The working directory's pin, if any, lays its engine and voice over the options.
  let cwd = ""
  let pins: Pins = {}
  // The main loop's model, as its last response named it, or `/model` switched to since: what this
  // session says outside a response (notices, tests, replays) is read in its voice.
  let currentModel: string | undefined
  /** Where a notice comes from: said first among sessions, for the model in use. */
  const noticeOrigin = (): Origin => ({ ...NOTICE, model: currentModel })

  // `generation` moves on at every stop: queued work of an older one is dropped.
  let generation = 0
  let isTurnMuted = false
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
  // Notices are few and fixed: each is synthesized once per load and voice, then replayed at once.
  const cachedNotices = new Map<string, string>()
  /** A notice's clip as it is cached: its text in the voice of the model it is said for. */
  const noticeKey = (text: string, model: string | undefined) => `${voiceOf(engine, model) ?? ""}\n${text}`
  let directory = ""
  // Set as session.end begins, before its teardown is awaited; cleared once /clear, resume or /branch brings a directory back.
  let isEnded = false
  let noticeCount = 0
  // Set while the engine in use fails ("voicevox 応答なし"); shown beside playback until it reads again.
  let engineIssue: Exclude<EngineCheck, "ok"> | undefined
  // Set by a sentence that could not be read; shown as "失敗" beneath an engine issue, cleared once a clip plays.
  let isFailed = false
  // The blocks `/tts replay select` last offered; a pick names one by its index.
  let replayChoices: string[] = []
  // Set by session.start: probes the engine in use and shows the result.
  let recheckEngine = () => {}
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

  // Set by session.start: has the typeahead and `/config` ask again how `/tts` and the settings present.
  let refreshDescriptions = () => {}

  /** Rebuilds the engines from the options with this directory's pin laid over them. */
  const applyPins = (stored: Pins) => {
    pins = stored
    const effective = pinnedOptions(options, pins[cwd])
    config = toConfig(effective)
    engine = ENGINES[config.engine].load(effective, isWindows)
    fallback = config.fallback === undefined ? undefined : ENGINES[config.fallback].load(effective, isWindows)
    // Cached notices were spoken in the voice before.
    cachedNotices.clear()
    recheckEngine()
    refreshDescriptions()
  }

  // The voices of the engine in use as its listing gave them, for the completion and `/tts` to name; fetched once asked.
  const voiceCache: VoiceCache = {}

  /** What saving `value` for `setting` changes, against the settings in effect here. */
  const changeOf = (setting: Setting, value: string) => planChange(setting, value, { options, config, engine, cwd, pin: pins[cwd] })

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

  /** Queues `text` to be said next; called right after a stop, it plays first. */
  const queueNotice = (text: string) => {
    if (text === "") return
    const origin = noticeOrigin()
    const cached = cachedNotices.get(noticeKey(text, origin.model))
    if (cached !== undefined) return queueClip({ ...origin, text, file: cached, generation, seq: track(origin), isCached: true })
    sentences.push({ ...origin, text, generation, seq: track(origin), cacheAs: `${directory}/notice-${noticeCount++}.wav` })
  }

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
        quoting.lead = text === QUOTED ? config.notices.quote : undefined
        continue
      }
      // The code and table notices are the mod's, not the response's: they use no budget and are never the last sentence.
      if (text === SKIPPED_CODE || text === SKIPPED_TABLE) {
        const notice = text === SKIPPED_CODE ? config.notices.code : config.notices.table
        if (budget?.isCut !== true && notice !== "") {
          say((quoting.lead ?? "") + notice, origin)
          quoting.lead = undefined
        }
        continue
      }
      const quote = quoting.lead ?? ""
      if (budget !== undefined && config.maxCharsPerTurn > 0) {
        const length = Array.from(text).length
        if (!budget.isCut && budget.spoken + length > config.maxCharsPerTurn) {
          budget.isCut = true
          say(config.notices.cut, origin)
        }
        // Each skipped sentence may be the last, so the one that passes the limit counts too.
        // The quote notice stays for the quote's later sentences, any of which may be the last.
        if (budget.isCut) {
          budget.tail = { text, quote }
          continue
        }
        budget.spoken += length
      }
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
    enqueue(toSentences(text), undefined, { ...NOTICE, model })
  }

  /** Ends a response: past the limit, says its last sentence after the cut notice. */
  const finishResponse = (budget: Budget) => {
    // The tail keeps its quote notice, which, like every notice, its length does not count.
    if (budget.tail !== undefined && Array.from(budget.tail.text).length <= MAX_TAIL) say(budget.tail.quote + budget.tail.text, budget)
    budget.tail = undefined
  }

  // Another mod has this session speak through `$.tts`, as a `/tts` command would: first among sessions, in any mode.
  on("engine.create", async ($, e, next) => {
    const built = await next(e)
    const tts: Tts = {
      speak: async ({ text, interrupt }) => {
        if (!isEnabled) return { isQueued: false, reason: "off" }
        // Speech asked for before the session starts waits for it; once it is ending, its directory is being removed.
        if (isEnded) return { isQueued: false, reason: "ended" }
        const texts = toSentences(text)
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
    cwd = await $.session.cwd()
    // Known before the first response, so a notice or a test is read in its voice; a reload asks again.
    currentModel = (await $.session.model().catch(() => undefined)) ?? currentModel
    applyPins(toPins(await $.store.get(PINS_KEY)))
    player = config.player === "auto" ? (await $.process.run(findPlayerCommand(isWindows))).stdout.trim() || undefined : config.player
    if (player === undefined) $.ui.toast("tts: 再生コマンドが見つかりません（ffplay・paplay・aplay・afplay・powershell.exe）。/tts で確かめられます")

    directory = await prepareDirectory($, isWindows)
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
      showEngineIssue(error === undefined ? undefined : error instanceof UnsetError ? "unset" : "down")
      if (error === undefined) publishEngine("ok")
    }
    // The status line shows only a failure; Claude Code draws it as "⚠ tts: voicevox 応答なし", or "⚠ tts: 失敗" with the engine up.
    let shownStatus: string | undefined
    const showStatus = () => {
      const status = engineIssue !== undefined ? `${config.engine} ${CHECK_WORDS[engineIssue]}` : isFailed ? "失敗" : undefined
      if (status === shownStatus) return
      shownStatus = status
      $.ui.status(status)
    }
    const showEngineIssue = (issue: Exclude<EngineCheck, "ok"> | undefined) => {
      if (issue === engineIssue) return showStatus()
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

    // No toast: an engine stopped on purpose fails every sentence. The status line says so; the debug log says why.
    const reportError = (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      $.ui.log(`tts: ${message}`, { to: "debug" })
      isFailed = true
      showStatus()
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
        await synthesize($, process, fallback, speech.text, file, isCurrent, voiceOf(fallback, speech.model))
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
          // With nothing before it to play, a sentence plays as it is synthesized; after others, it is synthesized
          // while they play. A notice is kept as a file to say again.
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
          // A notice the fallback read is kept for this time only: the engine may be back next time.
          const isCached = sentence.cacheAs !== undefined && !isFallback
          if (isCached) cachedNotices.set(noticeKey(sentence.text, model), file)
          queueClip({ text: sentence.text, file, generation: clipGeneration, step, priority, model, seq, isCached })
          isHandedOff = true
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
          publishSpeech({ state: "waiting", text: clip.text })
          const waited = await floorProcess.read($.process.spawn({ argv: acquireCommand(isWindows, floorName, priority, limit) }))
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
            $.ui.log(`tts: playback is not shared with other sessions: ${(waited.stderr || `exit ${waited.code}`).trim().slice(0, 200)}`, { to: "debug" })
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
        if (played.code === 0 && isFailed) {
          isFailed = false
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
      isFailed = false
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

    // A pin changes what the description says and which engine's settings `/config` shows; a reload asks anew too.
    refreshDescriptions = () => {
      $.ui.invalidate("command.describe")
      $.ui.invalidate("config.describe")
    }
    refreshDescriptions()

    await $.command.register({
      name: "tts",
      // The state in effect is said by the command.describe hook.
      description: DESCRIPTION,
      argumentHint: ARGUMENT_HINT,
      // `/tts stop` has to land while a reply is still being read.
      immediate: true,
    })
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
    return next(e)
  }).catch(($, e, next) => next(e))

  /** Every engine as this directory loads it: the one in use and the fallback as they are, the others from the options. */
  const allEngines = () =>
    (Object.keys(ENGINES) as EngineName[]).map(name => ({
      name,
      loaded:
        name === config.engine
          ? engine
          : name === config.fallback && fallback !== undefined
            ? fallback
            : ENGINES[name].load(pinnedOptions(options, pins[cwd]), isWindows),
    }))

  /** A switch to engine `name`: the change, and the engine it loads, whose unset settings the answer names. */
  const engineSwitch = (name: string): EngineSwitch => ({
    change: changeOf("engine", name),
    next: name in ENGINES ? ENGINES[name as EngineName].load(pinnedOptions(options, pins[cwd]), isWindows) : undefined,
    applyPins,
  })

  /** What the typeahead offers after `/tts`, from the settings in effect; `voices` lists the engine's voices. */
  const completionFacts = (voices: () => Promise<PickerOption[]>): CompletionFacts => ({
    mode: config.mode,
    summary: config.summary,
    engine: config.engine,
    engines: allEngines().map(({ name, loaded }) => ({ name, location: loaded.location })),
    speed: String(options.speed),
    volume: String(config.volume),
    voice: engine.voices?.current,
    voices,
    models: [...new Set([...MODEL_FAMILIES, ...Object.keys(engine.voices?.byModel ?? {})])],
    modelVoices: engine.voices?.byModel ?? {},
  })

  on("command.run", { command: "tts" }, async ($, e) => {
    const [action = "", ...rest] = e.args.trim().split(/\s+/)
    switch (action) {
      case "on":
      case "off": {
        const isOn = action === "on"
        if (!isOn) await stop()
        if (isOn === isEnabled) return { text: `読み上げはもう${onOff(isOn)}です` }
        const set = await $.config.set({ key: "tts.enabled", value: isOn })
        return { text: "deny" in set && set.deny ? set.deny : `読み上げ: ${onOff(isEnabled)} → ${onOff(isOn)}` }
      }
      case "stop": {
        isTurnMuted = true
        await stop()
        return { text: "止めました（このターンの残りは読みません。次のターンからまた読みます）" }
      }
      case "test": {
        const text = e.args.trim().replace(/^test(?:\s+|$)/, "") || "読み上げのテストです。"
        const texts = toSentences(text)
        if (texts.length === 0) return { text: "整えると読む文が残りませんでした（コード・表・URL は読みません）" }
        try {
          engine.synthesis(text, "probe.wav", voiceOf(engine, currentModel))
        } catch (error) {
          if (fallback === undefined) return { text: errorText(error) }
        }
        enqueue(texts)
        const slow = config.engine === "irodori" ? "（Irodori は最初の1回、モデルの読み込みに時間がかかります）" : ""
        return { text: `${config.engine} で読みます${slow}` }
      }
      case "replay": {
        const messages = await $.session.messages()
        if (rest[0] !== "select") {
          const answer = lastAnswer(messages)
          if (answer === undefined) return { text: "まだ読み直す回答がありません" }
          await replay(answer)
          return { text: "最後の回答を読み直します" }
        }
        replayChoices = replayBlocks(messages)
        const picked = rest[1] === undefined ? undefined : replayChoices[Number(rest[1])]
        if (picked !== undefined) {
          await replay(picked)
          return { text: `ブロック ${rest[1]} を読み直します` }
        }
        const options = replayOptions(replayChoices)
        if (options.length === 0) return { text: "まだ読み直すものがありません" }
        if (await openPicker($, { action: "replay", title: "読み直すブロック（新しい順）", options, value: options[0]!.value })) {
          return { text: pickHint("読み直すブロック") }
        }
        return { text: ["最近のブロック（新しい順。/tts replay select <番号> で読み直します）:", ...options.map(optionLine)].join("\n") }
      }
      case "voice": {
        const { voices } = engine
        if (voices === undefined) return { text: noVoices(config.engine) }
        const voice = rest.join(" ")
        if (voice === "") {
          const listed = await fetchListing($, engine)
          if ("error" in listed) return { text: listed.error }
          voiceCache.listed = { engine, voices: Promise.resolve(listed.options) }
          const title = `${config.engine} の声`
          if (await openPicker($, { action: "voice", title, options: listed.options, value: voices.current })) {
            return { text: pickHint("声") }
          }
          return { text: [`${title}（/tts voice <id> で選びます）:`, ...listed.options.map(optionLine)].join("\n") }
        }
        return { text: await commit($, changeOf("voice", voice), applyPins) }
      }
      case "model": {
        const [name, ...voice] = rest
        if (name === undefined) return { text: await pickModel($, config.engine, engine, currentModel) }
        if (voice.length === 0) return { text: (await pickModelVoice($, config.engine, engine, name)).text }
        return { text: await commit($, planModelVoice(name, voice.join(" "), { config, engine }), applyPins) }
      }
      case "mode": {
        const name = rest[0] as ReadMode | undefined
        if (name === undefined) {
          const options = MODES.map(mode => ({ value: mode, label: MODE_LABELS[mode] }))
          if (await openPicker($, { action: "mode", title: SETTING_LABELS.mode, options, value: config.mode })) {
            return { text: pickHint(SETTING_LABELS.mode) }
          }
          return { text: [`読むもの: ${config.mode}（/tts mode <名前> で切り替えます）`, ...MODES.map(mode => `  ${MODE_LABELS[mode]}`)].join("\n") }
        }
        return { text: await commit($, changeOf("mode", name), applyPins) }
      }
      case "summary": {
        const value = rest[0]
        const label = "要約だけ読む"
        if (value === undefined) return { text: `${label}: ${onOff(config.summary)}（/tts summary on | off）` }
        if (value !== "on" && value !== "off") return { text: "summary の値は on か off です" }
        const set = await $.config.set({ key: "tts.summary", value: value === "on" })
        return { text: "deny" in set && set.deny ? set.deny : `${label}: ${onOff(config.summary)} → ${onOff(value === "on")}` }
      }
      case "speed":
      case "volume": {
        const value = rest[0]
        const label = SETTING_LABELS[action]
        if (value === undefined) {
          const current = String(action === "speed" ? options.speed : config.volume)
          if (await openPicker($, { action, title: label, options: scaleChoices(action, current), value: current })) {
            return { text: pickHint(label) }
          }
          return { text: `${label}: ×${current}（/tts ${action} <n> で変えます。1 が等倍）` }
        }
        return { text: await commit($, changeOf(action, value), applyPins) }
      }
      case "pin": {
        const pin: Pin = { engine: config.engine, voices: engine.voices ? { [config.engine]: engine.voices.current } : {} }
        const stored = { ...toPins(await $.store.get(PINS_KEY)), [cwd]: pin }
        await $.store.set(PINS_KEY, stored)
        applyPins(stored)
        return {
          text: [
            `このディレクトリ（${cwd}）のエンジンと声を固定しました: ${config.engine}（${voiceText({ engine })}）`,
            "ここでのエンジンと声の変更は、このディレクトリだけに効きます。/tts unpin でやめます",
          ].join("\n"),
        }
      }
      case "unpin": {
        if (pins[cwd] === undefined) return { text: "このディレクトリは固定していません" }
        const before = `${config.engine}（${voiceText({ engine })}）`
        const { [cwd]: _unpinned, ...stored } = toPins(await $.store.get(PINS_KEY))
        await $.store.set(PINS_KEY, stored)
        applyPins(stored)
        return { text: `固定をやめました（${cwd}）: ${before} → ${config.engine}（${voiceText({ engine })}）` }
      }
      case "engine": {
        const name = rest[0]
        if (name !== undefined) return { text: await switchEngine($, engineSwitch(name)) }
        const engines = await Promise.all(
          allEngines().map(({ name, loaded }) =>
            engineFacts($, name, loaded, currentModel, loaded === engine ? listVoices($, voiceCache, engine) : fetchVoices($, loaded)),
          ),
        )
        const role = (each: EngineName) => (each === config.engine ? "  ← 使用中" : each === config.fallback ? "  ← 予備" : "")
        const options = engines.map(facts => ({ value: facts.name, label: `${engineLine(facts)}${role(facts.name)}` }))
        if (await openPicker($, { action: "engine", title: "エンジン（● 応答あり、○ 応答なしか未設定）", options, value: config.engine })) {
          return { text: pickHint("エンジン") }
        }
        const lines = engines.map(facts => `  ${engineLine(facts)}${facts.check === "ok" ? `  ${facts.engine.location}` : ""}${role(facts.name)}`)
        return { text: ["エンジン（● 応答あり、○ 応答なしか未設定。/tts engine <名前> で切り替えます）:", ...lines].join("\n") }
      }
      case "help":
        return { text: HELP }
      case "config": {
        const inert = new Set(inertSettings(toConfig(options), config))
        const listed = await settingRows($)
        const shown = (listed ?? Object.entries(options).map(([field, value]): SettingRow => ({ field, value }))).filter(row => !inert.has(row.field))
        const hidden = [...inert].map((field): SettingRow => ({ field, value: options[field] }))
        const pinned = pins[cwd] === undefined ? undefined : `${config.engine}（${voiceText({ engine })}）`
        return { text: configText(shown, hidden, pinned) }
      }
      case "": {
        const [main, standby] = await Promise.all([
          engineFacts($, config.engine, engine, currentModel, listVoices($, voiceCache, engine)),
          fallback === undefined || config.fallback === undefined
            ? undefined
            : engineFacts($, config.fallback, fallback, currentModel, fetchVoices($, fallback)),
        ])
        return {
          text: statusText({
            isEnabled,
            config,
            speed: String(options.speed),
            engine: main,
            fallback: standby,
            modelVoices: modelVoicesText(engine, currentModel),
            player,
            isPinned: pins[cwd] !== undefined,
          }),
        }
      }
      default:
        return { text: `知らないサブコマンドです: ${action}\n\n${HELP}` }
    }
  })

  // `/tts ` and its values in the typeahead: the subcommands, then each one's values, the one in effect marked.
  on("prompt.autocomplete", async ($, e, next) => {
    const args = ttsArguments(e.text, e.start)
    if (args === undefined) return next(e)
    const facts = completionFacts(() => listVoices($, voiceCache, engine))
    const [mine, below] = await Promise.all([completeTts(args, e.token, facts), next(e)])
    return { suggestions: [...mine, ...below.suggestions] }
  }).catch(($, e, next) => next(e))

  // The typeahead says what is in effect beside the command's name.
  on("command.describe", { command: "tts" }, async ($, e, next) => {
    const described = await next(e)
    return { ...described, description: describeTts(`${onOff(isEnabled)}・${config.mode}・${config.engine}`) }
  }).catch(($, e, next) => next(e))

  // `/config` leaves out the rows that change nothing as the settings stand: another engine's, another mode's.
  on("config.describe", async ($, e, next) => {
    const described = await next(e)
    if (!e.key.startsWith(CONFIG_PREFIX)) return described
    const field = e.key.slice(CONFIG_PREFIX.length)
    return inertSettings(toConfig(options), config).includes(field) ? { ...described, isHidden: true } : described
  }).catch(($, e, next) => next(e))

  // The picker a `/tts` command without a value opens: a pick saves the setting and closes the pane.
  on("ui.render", { component: "Pane", requestId: PICKER_PANE }, async ($, e) => {
    const shown = await read($, picker)
    if (e.surface === "mobile" || shown === null || shown.options.length === 0) {
      const { Text } = $.ui.resolve(e)
      return <Text dimColor>{shown === null || shown.options.length === 0 ? "選べるものがありません。" : shown.options.map(optionLine).join("\n")}</Text>
    }
    const { Box, Text, Select, Button } = $.ui.resolve(e)
    const page = shown.page ?? Math.floor(Math.max(0, shown.options.findIndex(option => option.value === shown.value)) / PICKER_PAGE_SIZE)
    const pages = Math.ceil(shown.options.length / PICKER_PAGE_SIZE)
    const choices = shown.options.slice(page * PICKER_PAGE_SIZE, (page + 1) * PICKER_PAGE_SIZE)
    const turnPage = (page: number) => update($, picker, () => ({ ...shown, page }))
    return (
      <Box flexDirection="column">
        <Text dimColor>{`${shown.title}: ↑↓ で移動、Enter で決定、Esc で閉じる`}</Text>
        {pages > 1 && (
          <Box>
            {page > 0 && <Button key="previous-page" hotkey="p" onPress={() => turnPage(page - 1)}>前へ</Button>}
            <Text dimColor>{` ${page + 1}/${pages} ページ `}</Text>
            {page + 1 < pages && <Button key="next-page" hotkey="n" onPress={() => turnPage(page + 1)}>次へ</Button>}
          </Box>
        )}
        <Select
          key={`${shown.action}${shown.model === undefined ? "" : `-${shown.model}`}-${page}`}
          options={choices.map(option => ({ value: option.value, label: option.label ?? option.value }))}
          value={choices.some(option => option.value === shown.value) ? shown.value : undefined}
          autoFocus
          onSelect={async value => {
            await $.ui.close({ id: PICKER_PANE })
            if (shown.action === "replay") {
              const text = replayChoices[Number(value)]
              if (text === undefined) $.ui.toast("tts: そのブロックはもうありません。/tts replay select で選び直してください")
              else await replay(text)
              return
            }
            if (shown.action === "engine") {
              $.ui.toast(`tts: ${await switchEngine($, engineSwitch(value))}`)
              return
            }
            // A model picked: its voices open next, in a pane of their own size.
            if (shown.action === "model") {
              const opened = await pickModelVoice($, config.engine, engine, value)
              if (!opened.isOpened) $.ui.toast(`tts: ${opened.text}`)
              return
            }
            const change = shown.model === undefined ? changeOf(shown.action, value) : planModelVoice(shown.model, value, { config, engine })
            $.ui.toast(`tts: ${await commit($, change, applyPins)}`)
          }}
        />
      </Box>
    )
  })

  // `/model` switched: what is said before the next response is read in the new model's voice.
  on("classic.PostModelSwitch", async ($, e, next) => {
    useModel(e.to_model)
    return next(e)
  }).catch(($, e, next) => next(e))

  on("prompt.submit", async ($, e, next) => {
    if (config.interruptOnPrompt) await stop()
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
      isTurnMuted = false
      turnFirstStep = stepCount + 1
    }
    return next(e)
  })

  on("turn.complete", async ($, e, next) => {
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
        enqueue(toSentences(answerText(e.answer)), budget)
        finishResponse(budget)
      }
      if (config.mode === "final" && e.reason === "answer" && !isDropped) {
        const budget: Budget = { spoken: 0, isCut: false, priority: ANSWER_PRIORITY, model: currentModel }
        enqueue(toSentences(answerText(e.answer)), budget)
        finishResponse(budget)
      }
      const notice = TURN_NOTICES[e.reason]
      if (config.mode === "notify" && notice !== undefined && config.notices[notice] !== "") enqueue([config.notices[notice]])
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
    const readAgain = async () => {
      if (!isEnabled) return $.ui.toast("tts: 読み上げはオフです（/tts on でオンにします）")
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
        {isReading && <Text dimColor> 読み上げ中</Text>}
      </Box>
    )
  })

  // Whatever the mode, a dialog waiting for the person cuts off the reading and is announced.
  on("tool.call", async ($, e, next) => {
    if (isEnabled && DIALOG_TOOLS.has(e.tool)) {
      await stop()
      const { notice, detail } = dialogSpeech(e.tool, e, config.notices)
      queueNotice(notice)
      enqueue(detail)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // Raised as a permission dialog is about to be shown, not for a call a rule or the mode settles.
  on("classic.PermissionRequest", async ($, e, next) => {
    if (isEnabled && !DIALOG_TOOLS.has(e.tool_name)) {
      await stop()
      const { notice, detail } = dialogSpeech(e.tool_name, e.tool_input, config.notices)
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
    const notice = isNewWait ? waitingNotice(e.waitingFor, config.notices) : undefined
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
    }
    if (!isEnabled || config.mode !== "stream" || e.agentId !== undefined) return yield* stream

    // Each response has its own budget: text before a tool call does not use up the answer's.
    // It is read in the voice of the model it names, a fallback's included.
    const budget: Budget = { spoken: 0, isCut: false, step: ++stepCount, priority: STREAM_PRIORITY, model: e.model }
    // Text of the response before waits as text before a tool call from now on.
    refreshWait()
    const splitter = new SpeechSplitter()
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


// Everything handed $ stays in this file: the validator follows $ into this file's functions only.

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
      throw new Error(`${step.argv[0]} exited ${ran.code}: ${(ran.stderr || ran.stdout).trim().slice(0, 200)}`)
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

/** The voice `engine` reads `model` with, where its voices by model name one; undefined: the engine's own. */
function voiceOf(engine: LoadedEngine, model: string | undefined): string | undefined {
  return voiceOfModel(engine.voices?.byModel ?? {}, model)
}

/** Where the voices of the engine in use are kept once listed: `listed` names the engine they are of. */
type VoiceCache = { listed?: { engine: LoadedEngine; voices: Promise<PickerOption[]> } }

/** The voices of `engine`, listed once per engine; none where it cannot list them now, asked again next time. */
function listVoices($: EngineInterface, cache: VoiceCache, engine: LoadedEngine): Promise<PickerOption[]> {
  if (cache.listed?.engine === engine) return cache.listed.voices
  const voices = fetchVoices($, engine)
  cache.listed = { engine, voices }
  void voices.then(found => {
    if (found.length === 0 && cache.listed?.voices === voices) cache.listed = undefined
  })
  return voices
}

/** An engine as `/tts` shows it: checked in the voice it reads `model` with, its voice named from `voices`. */
async function engineFacts(
  $: EngineInterface,
  name: EngineName,
  engine: LoadedEngine,
  model: string | undefined,
  voices: Promise<PickerOption[]>,
): Promise<EngineFacts> {
  const modelVoice = voiceOf(engine, model)
  const [check, listed] = await Promise.all([checkEngine($, engine, modelVoice), voices])
  const current = engine.voices?.current
  return { name, engine, check, voiceLabel: listed.find(voice => voice.value === current)?.label, modelVoice }
}

/** A switch of engines, ready to save: the change, the engine it loads, and how a pin is applied. */
type EngineSwitch = { change: Change; next: LoadedEngine | undefined; applyPins: (stored: Pins) => void }

/** Saves a switch of engines, and says what the engine still needs before it can read. */
async function switchEngine($: EngineInterface, { change, next, applyPins }: EngineSwitch): Promise<string> {
  const saved = await commitChange($, change, applyPins)
  if (!saved.isSaved || next === undefined) return saved.text
  try {
    next.synthesis("", "probe.wav")
    return saved.text
  } catch (error) {
    return `${saved.text}\n${errorText(error)}`
  }
}

/** What a pane opened for a pick says, while it waits. */
function pickHint(what: string): string {
  return `ペインで${what}を選んでください（Esc で閉じます）`
}

/** An error's message as a command answers it. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The voices an engine lists; none where it has none or cannot list them now. */
async function fetchVoices($: EngineInterface, engine: LoadedEngine): Promise<PickerOption[]> {
  const listed = await fetchListing($, engine)
  return "error" in listed ? [] : listed.options
}

/** The voices an engine lists, or why they cannot be had now. */
async function fetchListing($: EngineInterface, engine: LoadedEngine): Promise<{ options: PickerOption[] } | { error: string }> {
  const { voices } = engine
  if (voices === undefined) return { options: [] }
  try {
    const listed = await $.http.fetch(voices.url)
    if (!listed.ok) return { error: `声の一覧を取れませんでした（GET ${voices.url}: ${listed.status}）` }
    return { options: voices.parse(listed.text) }
  } catch (error) {
    return { error: `声の一覧を取れませんでした（GET ${voices.url}: ${errorText(error)}）。エンジンが起動しているか確かめてください` }
  }
}

/**
 * Opens the models to give a voice of their own, each with the voice `engine` reads it with; a pick
 * opens that model's voices (`pickModelVoice`). Lists them where no pane can be placed.
 */
async function pickModel($: EngineInterface, name: EngineName, engine: LoadedEngine, model: string | undefined): Promise<string> {
  const { voices } = engine
  if (voices === undefined) return noVoices(name)
  const names = [...new Set([...MODEL_FAMILIES, ...Object.keys(voices.byModel)])]
  const labels = new Map((await fetchVoices($, engine)).map(option => [option.value, option.label]))
  const now = modelNameOf(names, model)
  const options = names.map(each => {
    const voice = voices.byModel[each]
    const known = voice === undefined ? undefined : labels.get(voice)
    const label = voice === undefined ? DEFAULT_VOICE_LABEL : known === undefined ? voice : `${voice}: ${known}`
    return { value: each, label: `${each.padEnd(8)} ${label}${each === now ? "  ← 今のモデル" : ""}` }
  })
  const title = `${name} のモデルごとの声（今のモデル: ${model ?? "不明"}）`
  if (await openPicker($, { action: "model", title, options, value: now ?? options[0]?.value ?? "" })) {
    return "ペインでモデルを選ぶと、その声を選べます（Esc で閉じます）"
  }
  const usage = `/tts model <名前> <id> で決め、/tts model <名前> ${DEFAULT_VOICE} でやめます`
  return [`${title}。${usage}:`, ...options.map(option => `  ${option.label}`)].join("\n")
}

/** Opens `engine`'s voices for the models `model` stands for, its own first; lists them where no pane can be placed. */
async function pickModelVoice(
  $: EngineInterface,
  name: EngineName,
  engine: LoadedEngine,
  model: string,
): Promise<{ text: string; isOpened: boolean }> {
  const { voices } = engine
  if (voices === undefined) return { text: noVoices(name), isOpened: false }
  const key = toModelName(model)
  if (key === "" || /[=,]/.test(key)) return { text: BAD_MODEL_NAME, isOpened: false }
  const listed = await fetchListing($, engine)
  if ("error" in listed) return { text: listed.error, isOpened: false }
  const own = voices.byModel[key]
  const options = [...(own === undefined ? [] : [{ value: DEFAULT_VOICE, label: "既定の声に戻す" }]), ...listed.options]
  const title = `${name} の ${key} の声`
  if (await openPicker($, { action: "voice", model: key, title, options, value: own ?? voices.current })) {
    return { text: pickHint(`${key} の声`), isOpened: true }
  }
  return { text: [`${title}（/tts model ${key} <id> で決めます）:`, ...options.map(optionLine)].join("\n"), isOpened: false }
}

/** What `/tts` says of the voices by model: each, and the one the model in use reads with; undefined where none is set. */
function modelVoicesText(engine: LoadedEngine, model: string | undefined): string | undefined {
  const byModel = engine.voices?.byModel ?? {}
  if (Object.keys(byModel).length === 0) return undefined
  const now = voiceOf(engine, model)
  return `${formatModelVoices(byModel)}（今の ${model ?? "モデル（不明）"} は ${now ?? "既定の声"}。/tts model で変えます）`
}

/** This mod's `/config` rows, labelled as the menu draws them; undefined where Claude Code cannot list them. */
async function settingRows($: EngineInterface): Promise<SettingRow[] | undefined> {
  try {
    const rows = await $.config.list()
    return rows
      .filter(row => row.key.startsWith(CONFIG_PREFIX))
      .map(row => ({ field: row.key.slice(CONFIG_PREFIX.length), label: row.label, value: row.value, isLocked: row.isLocked }))
  } catch {
    return undefined
  }
}

/**
 * Whether the engine can read now in `voice` (the model in use's; undefined: its own): set up (its
 * synthesis builds) and answering its probe.
 */
async function checkEngine($: EngineInterface, engine: LoadedEngine, voice: string | undefined): Promise<EngineCheck> {
  if (engine.probe === undefined) return "unset"
  try {
    engine.synthesis("", "probe.wav", voice)
  } catch {
    return "unset"
  }
  const probed = await $.process.run(engine.probe, { timeoutMs: 5_000 }).catch(() => undefined)
  return probed?.exitCode === 0 ? "ok" : "down"
}

/** Opens the picker pane on `shown`; false when the surface cannot place it. */
async function openPicker($: EngineInterface, shown: Picker): Promise<boolean> {
  await update($, picker, () => shown)
  const rows = Math.min(shown.options.length + 3, 14)
  const opened = await $.ui.open({ id: PICKER_PANE, title: `tts: ${shown.title}`, focus: true, closeOnEscape: true, rows })
  return opened.isPlaced
}

/**
 * Saves a change, to `/config` (which reloads the module) or to this directory's pin; answers how
 * it reads, before and after, or why it did not, and whether it was saved.
 */
async function commitChange($: EngineInterface, change: Change, applyPins: (stored: Pins) => void): Promise<{ text: string; isSaved: boolean }> {
  if ("error" in change) return { text: change.error, isSaved: false }
  if ("config" in change) {
    const set = await $.config.set(change.config)
    if ("deny" in set && set.deny) return { text: set.deny, isSaved: false }
  } else {
    const stored = change.pins(toPins(await $.store.get(PINS_KEY)))
    await $.store.set(PINS_KEY, stored)
    applyPins(stored)
  }
  return { text: `${change.label}: ${change.previous} → ${change.next}`, isSaved: true }
}

/** `commitChange`'s answer alone. */
async function commit($: EngineInterface, change: Change, applyPins: (stored: Pins) => void): Promise<string> {
  return (await commitChange($, change, applyPins)).text
}
