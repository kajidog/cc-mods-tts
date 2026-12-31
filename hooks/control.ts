import { atom, read, update } from "claude-code"
import type { CommandRunResult, EngineInterface } from "claude-code"

import type { Picker, PickerOption, Setting } from "../types"

import { cellsOf, noted, padCells, shorten, twoColumns } from "./columns"
import { type EngineName, ENGINES, type LoadedEngine, type Trouble } from "./engines"
import { isUnwritable, modelNameOf, modelNames, voiceOfModel } from "./model-voices"
import { MODELS_ROW, pickerText, pickerView } from "./picker"
import { type Pins, PINS_KEY, type Place, pinnedOptions, toPins } from "./pins"
import { type Change, choicesOf, COMMON_VOICE, type Current, currentValue, DEFAULT_VOICE, noVoices, planChange, planModelVoice, UNWRITABLE_MODEL } from "./settings"
import { type Checked, checkedLine, type EngineCheck, NO_PLAYER, troubleOf, type VoiceInUse } from "./status"
import { TITLES } from "./titles"
import { findVoices } from "./voices"

// What `/tts` does with the settings in effect here: checks, names, offers and saves them. The hooks are in register.tsx.

/** The settings in effect as a command finds them: a pin or a switch replaces them, so they are asked for anew after one. */
export type Here = Current & {
  fallback: LoadedEngine | undefined
  /** The model in use, whose voice reads what is said outside a response. */
  model: string | undefined
  /** What plays a wav; undefined where nothing does. */
  player: string | undefined
  isWindows: boolean
  applyPins: (stored: Pins) => void
  /** Called with the voices the engine in use lists, for the prompt box to complete with. */
  onListed: (voices: PickerOption[]) => void
}

export const PICKER_PANE = "tts-picker"
const picker = atom({ plugin: "tts", key: "picker" } as const, null as Picker | null)

/** What a line of a reply can take on a terminal of 80 columns, which draws replies five cells in. */
const LINE_CELLS = 75

/** How long the listing of an engine's voices may take: someone waits for it. */
const LIST_TIMEOUT_MS = 5_000

/** A reply for the person alone: it is drawn in the transcript, and the model reads only that the command ran. */
export function reply(text: string): CommandRunResult {
  return { text, isTextDisplayOnly: true }
}

/** The rows `/config` has for the settings; none in a session an app or a script runs, where a mod's have no row. */
async function ownRows($: EngineInterface) {
  return (await $.config.list()).filter(row => row.key.startsWith("tts."))
}

/**
 * Why nothing can be saved from this session, with what does without it (`instead`); undefined where it
 * can: `$.config.set` rejects a key without a row. What a terminal session saves reaches this one at once.
 */
async function lockedOut($: EngineInterface, instead?: string): Promise<string | undefined> {
  if ((await ownRows($)).length > 0) return undefined
  return noted(
    "このセッションからは、全フォルダ共通の設定を変えられません",
    "ターミナルの Claude Code で同じコマンドを打つと、ここにもすぐ効きます",
    ...(instead === undefined ? [] : [instead]),
  )
}

/** Why `setting`, or `model`'s voice, cannot be changed from this session; undefined where it can, as a pin's engine and voice always can. */
async function lockedOn($: EngineInterface, { pinned }: Here, setting: Setting, model?: string): Promise<string | undefined> {
  if (model !== undefined || (setting !== "engine" && setting !== "voice")) return lockedOut($)
  return pinned === undefined ? lockedOut($, "エンジンと声は、/tts pin でこのフォルダに固定すれば、ここで変えられます") : undefined
}

/** Where the session runs, its repository asked for only once it moved from `last`, and the pins stored. */
export async function readPlace($: EngineInterface, last: Place): Promise<{ place: Place; pins: Pins }> {
  const [root, stored] = await Promise.all([$.session.root(), $.store.get(PINS_KEY)])
  const place = root === last.root ? last : { root, repo: (await $.session.repo().catch(() => null))?.root }
  return { place, pins: toPins(stored) }
}

/**
 * Whether the engine can read now in `voice` (the model in use's; undefined: its own): set up (its
 * synthesis builds) and answering its probe.
 */
export async function checkEngine($: EngineInterface, engine: LoadedEngine, voice: string | undefined): Promise<EngineCheck> {
  if (engine.probe === undefined) return "unset"
  try {
    engine.synthesis("", "probe.wav", voice)
  } catch {
    return "unset"
  }
  const probed = await $.process.run(engine.probe, { timeoutMs: 5_000 }).catch(() => undefined)
  return probed?.exitCode === 0 ? "ok" : "down"
}

/** `engine` with whether it can read now, in the voice it reads `model` with. */
async function checkNow($: EngineInterface, name: EngineName, engine: LoadedEngine, model: string | undefined): Promise<Checked> {
  return { name, engine, check: await checkEngine($, engine, voiceOf(engine, model)) }
}

/** The engine in use and its fallback, each checked now. */
export async function checkUsed($: EngineInterface, { config, engine, fallback, model }: Here): Promise<[Checked, Checked | undefined]> {
  return Promise.all([
    checkNow($, config.engine, engine, model),
    fallback === undefined || config.fallback === undefined ? undefined : checkNow($, config.fallback, fallback, model),
  ])
}

/** What keeps replies from being heard here now and what to do about it, a line each; none where nothing does. */
export async function troubleNow($: EngineInterface, here: Here): Promise<string[]> {
  const [used, spare] = await checkUsed($, here)
  return [...troubleOf(used, spare), ...(here.player === undefined ? NO_PLAYER : [])]
}

/** The voice `engine` reads `model` with, where its voices by model name one; undefined: the engine's own. */
export function voiceOf(engine: LoadedEngine, model: string | undefined): string | undefined {
  return voiceOfModel(engine.voices?.byModel ?? {}, model)
}

/** The voices `engine` lists, or why it does not. */
export async function fetchVoices($: EngineInterface, engine: LoadedEngine): Promise<{ voices: PickerOption[] } | { error: Trouble }> {
  const { voices, trouble } = engine
  if (voices === undefined) return { voices: [] }
  const listed = await $.http.fetch(voices.url, { timeoutMs: LIST_TIMEOUT_MS }).catch(() => undefined)
  if (listed === undefined) return { error: trouble.down }
  const [, fix] = trouble.down
  if (!listed.ok) return { error: [`声の一覧を取得できません（${voices.url} が ${listed.status} を返しました）`, fix] }
  try {
    return { voices: voices.parse(listed.text) }
  } catch {
    return { error: [`声の一覧を読み取れません（${voices.url}）`, fix] }
  }
}

/** The voices of the engine in use, or why it does not list them. */
async function listVoices($: EngineInterface, { engine, onListed }: Here) {
  const listed = await fetchVoices($, engine)
  if ("voices" in listed) onListed(listed.voices)
  return listed
}

/** The name `listed` gives the voice `id`; without one, how `engine` calls it by its id. */
export function nameIn(listed: readonly PickerOption[], engine: LoadedEngine, id: string): string {
  return listed.find(voice => voice.value === id)?.label ?? engine.voices?.nameless(id) ?? id
}

/** What names the voices of the engine in use, asking it for their names. */
async function voiceNames($: EngineInterface, here: Here): Promise<(id: string) => string> {
  const listed = await listVoices($, here)
  return id => nameIn("voices" in listed ? listed.voices : [], here.engine, id)
}

/** The voices the engine in use reads with, by name; undefined for one without voices. */
export async function voiceInUse($: EngineInterface, here: Here): Promise<VoiceInUse | undefined> {
  const { voices } = here.engine
  if (voices === undefined) return undefined
  const nameOf = await voiceNames($, here)
  const common = voices.current === "" ? "未設定" : nameOf(voices.current)
  const byModel = Object.entries(voices.byModel).map(([name, voice]) => [name, nameOf(voice)] as const)
  const model = modelNameOf(Object.keys(voices.byModel), here.model)
  return { now: byModel.find(([name]) => name === model)?.[1] ?? common, model, common, byModel }
}

/** The engine in use and its common voice, as replies name the two. */
export async function engineAndVoice($: EngineInterface, here: Here): Promise<string> {
  const voice = await voiceInUse($, here)
  return voice === undefined ? here.config.engine : `${here.config.engine}・${voice.common}`
}

/** What the picker offers; its pane, reading it while drawn, is drawn again as it changes. */
export async function readPicker($: EngineInterface): Promise<Picker | null> {
  return read($, picker)
}

/** Opens the picker pane on `shown`; false when the surface cannot place it. */
export async function openPicker($: EngineInterface, shown: Picker): Promise<boolean> {
  await update($, picker, () => shown)
  // The title, the value in use and the frame take four rows; a longer list scrolls.
  const rows = Math.min(pickerView(shown).rows.length + 4, 14)
  const opened = await $.ui.open({ id: PICKER_PANE, title: `tts: ${shown.title}`, focus: true, closeOnEscape: true, rows })
  return opened.isPlaced
}

/** Opens the picker on `shown`; where no pane can be placed, answers its choices as text. */
export async function offer($: EngineInterface, shown: Picker): Promise<CommandRunResult> {
  return (await openPicker($, shown)) ? {} : reply(pickerText(shown))
}

/** Offers the values of a setting that has a few. */
export async function offerValues($: EngineInterface, here: Here, action: "mode" | "summary" | "speed" | "volume"): Promise<CommandRunResult> {
  const locked = await lockedOn($, here, action)
  if (locked !== undefined) return reply(locked)
  const value = currentValue(action, here)
  return offer($, { action, title: TITLES[action], usage: `/tts ${action} <値>`, options: choicesOf(action, value), value })
}

/** Offers the engines, each with whether it can read now. */
export async function offerEngines($: EngineInterface, here: Here): Promise<CommandRunResult> {
  const locked = await lockedOn($, here, "engine")
  if (locked !== undefined) return reply(locked)
  const { config, isWindows, model } = here
  const effective = pinnedOptions(here.options, here.pinned?.pin)
  const names = Object.keys(ENGINES) as EngineName[]
  const checked = await Promise.all(names.map(name => checkNow($, name, ENGINES[name].load(effective, isWindows), model)))
  const options = checked.map(each => ({ value: each.name, label: checkedLine(each) + (each.name === config.fallback ? "  予備" : "") }))
  const title = `${TITLES.engine}（${here.pinned === undefined ? "" : "このフォルダだけ。"}● は使えるもの）`
  return offer($, { action: "engine", title, usage: "/tts engine <名前>", options, value: config.engine })
}

/** Offers the voices of the engine in use, for the models `model` names alone where given. */
export async function offerVoices($: EngineInterface, here: Here, model?: string): Promise<CommandRunResult> {
  const { config, engine, pinned } = here
  const { voices } = engine
  if (voices === undefined) return reply(noVoices(config.engine))
  if (model !== undefined && isUnwritable(model)) return reply(UNWRITABLE_MODEL)
  const locked = await lockedOn($, here, "voice", model)
  if (locked !== undefined) return reply(locked)
  const listed = await listVoices($, here)
  if ("error" in listed) return reply(noted(`${config.engine}: ${listed.error[0]}`, listed.error[1]))
  if (model === undefined) {
    const title = `${config.engine} の声${pinned === undefined ? "" : "（このフォルダだけ）"}`
    return offer($, { action: "voice", title, usage: "/tts voice <番号か名前>", options: [...listed.voices, MODELS_ROW], value: voices.current })
  }
  const own = voices.byModel[model]
  const common = own === undefined ? [] : [{ value: DEFAULT_VOICE, label: `${model} 専用の声をやめて、${COMMON_VOICE}に戻す` }]
  return offer($, {
    action: "voice",
    model,
    title: `${model} 専用の声（${config.engine}）`,
    usage: `/tts voice ${model} <番号か名前>`,
    options: [...common, ...listed.voices],
    value: own ?? voices.current,
  })
}

/** Offers the models to give a voice of their own, each with the voice it is read with; a pick offers the voices for it. */
export async function offerModels($: EngineInterface, here: Here): Promise<CommandRunResult> {
  const { config, engine, model } = here
  const { voices } = engine
  if (voices === undefined) return reply(noVoices(config.engine))
  const locked = await lockedOut($)
  if (locked !== undefined) return reply(locked)
  const names = modelNames(voices.byModel, model)
  const now = modelNameOf(names, model)
  const nameOf = await voiceNames($, here)
  const width = Math.max(...names.map(name => name.length)) + 2
  const options = names.map(name => {
    const voice = voices.byModel[name]
    return { value: name, label: padCells(name, width) + (voice === undefined ? COMMON_VOICE : nameOf(voice)) + (name === now ? "  ← いまのモデル" : "") }
  })
  const usage = `/tts voice <モデル> <声> で決め、/tts voice <モデル> ${DEFAULT_VOICE} でやめる`
  return offer($, { action: "model", title: `モデルごとの声（${config.engine}）`, usage, options, value: now ?? names[0]! })
}

/** Saves the voice `text` stands for, by id or by name, for the models `model` names alone where given; offers the ones it may stand for. */
export async function setVoice($: EngineInterface, here: Here, text: string, model?: string): Promise<CommandRunResult> {
  const { config, engine } = here
  const { voices } = engine
  if (voices === undefined) return reply(noVoices(config.engine))
  const locked = await lockedOn($, here, "voice", model)
  if (locked !== undefined) return reply(locked)
  const listed = await listVoices($, here)
  const nameOf = (id: string) => nameIn("voices" in listed ? listed.voices : [], engine, id)
  if (model !== undefined && text === DEFAULT_VOICE) return reply(await save($, here, "voice", text, model, nameOf))
  if ("error" in listed) {
    const trouble = [`${config.engine}: ${listed.error[0]}`, listed.error[1]] as const
    // An id is taken unchecked, so that a voice can be set before the engine is started; a name needs its list.
    return reply(voices.isId(text) ? noted(await save($, here, "voice", text, model, nameOf), "この声があるかは確かめていません", ...trouble) : noted(...trouble))
  }
  const found = findVoices(listed.voices, text)
  const command = model === undefined ? "/tts voice" : `/tts voice ${model}`
  if (found.length === 0) return reply(noted(`${config.engine} に「${text}」という声はありません`, `${command} で一覧から選ぶ`))
  if (found.length === 1) return reply(await save($, here, "voice", found[0]!.value, model, nameOf))
  const value = (model === undefined ? undefined : voices.byModel[model]) ?? voices.current
  return offer($, { action: "voice", model, title: `「${text}」に合う声`, usage: `${command} <番号>`, options: found, value })
}

/** Saves `value` for `setting`, or as `model`'s voice, and answers what that changes, or why it does not. */
export async function save(
  $: EngineInterface,
  here: Here,
  setting: Setting,
  value: string,
  model?: string,
  nameOf?: (voice: string) => string,
): Promise<string> {
  const locked = await lockedOn($, here, setting, model)
  if (locked !== undefined) return locked
  const change = model === undefined ? planChange(setting, value, here, nameOf) : planModelVoice(model, value, here, nameOf)
  if ("error" in change) return change.error
  // Asked before the change is saved, which reloads the module.
  const notes = model === undefined ? await notesOn($, here, setting, value) : []
  return (await commit($, here, change)) ?? noted(`${change.label}: ${change.previous} → ${change.next}`, ...notes)
}

/** What there is to know of a change beside what it changes. */
async function notesOn($: EngineInterface, here: Here, setting: Setting, value: string): Promise<string[]> {
  const { config, engine, isWindows, model, options, pinned } = here
  if (setting === "engine") {
    const name = value as EngineName
    return troubleOf(await checkNow($, name, ENGINES[name].load(pinnedOptions(options, pinned?.pin), isWindows), model), undefined)
  }
  if (setting === "voice") {
    const own = modelNameOf(Object.keys(engine.voices?.byModel ?? {}), model)
    return own === undefined ? [] : [`いまのモデルは ${own} 専用の声で読みます。変えるには /tts voice ${own}`]
  }
  return setting === "speed" && engine.isSpeedIgnored ? [`いまのエンジン ${config.engine} では効きません`] : []
}

/** Saves a change, to `/config` or to the directory's pin; answers why it was not saved, undefined once it is. */
async function commit($: EngineInterface, { applyPins }: Here, change: Exclude<Change, { error: string }>): Promise<string | undefined> {
  if ("config" in change) return write($, change.config.key, change.config.value)
  const stored = change.pins(toPins(await $.store.get(PINS_KEY)))
  await $.store.set(PINS_KEY, stored)
  applyPins(stored)
  return undefined
}

/** Turns the reading on or off everywhere; answers why it was not, undefined once it is. */
export async function setEnabled($: EngineInterface, isEnabled: boolean): Promise<string | undefined> {
  const locked = await lockedOut($, isEnabled ? undefined : "いまの読み上げを止めるだけなら /tts stop")
  return locked ?? write($, "tts.enabled", isEnabled)
}

/** Writes a `/config` value, which reloads the module; answers why it was not saved, undefined once it is. */
async function write($: EngineInterface, key: string, value: string | number | boolean): Promise<string | undefined> {
  const saved = await $.config.set({ key, value })
  return saved.deny === undefined ? undefined : `保存できませんでした: ${saved.deny}`
}

/** Opens `/config` where `canOpen` and there is a terminal to draw it; elsewhere answers its rows, written as `/config` takes them. */
export async function openConfig($: EngineInterface, canOpen: boolean): Promise<CommandRunResult> {
  if (canOpen && (await $.session.surfaces()).includes("terminal")) {
    // Opened once this has answered: a command cannot run another while it runs.
    $.clock.after(100, () => {
      void $.command.run({ command: "config" }).catch(() => $.ui.toast("tts: 設定を開けませんでした。/config で開けます"))
    })
    return reply("設定を開きます。tts と打つと、読み上げの設定だけになります")
  }
  const locked = await lockedOut($)
  if (locked !== undefined) return reply(locked)
  const rows = await ownRows($)
  const room = LINE_CELLS - "    ".length - Math.max(...rows.map(row => cellsOf(row.label)))
  const values = rows.map(({ key, label, value }) => [label, `${key}=${shorten(String(value), room - key.length - 1)}`] as const)
  return reply(["設定の一覧（変えるときは、/config tts.speed=1.2 のように打ちます）", ...twoColumns(values)].join("\n"))
}
