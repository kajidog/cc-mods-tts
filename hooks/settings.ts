import type { PluginOptions } from "claude-code"

import type { PickerOption, Setting } from "../types"

import { noted, padCells } from "./columns"
import type { ReadMode, TtsConfig } from "./config"
import { type EngineName, ENGINES, type LoadedEngine } from "./engines"
import { isUnwritable, toModelName } from "./model-voices"
import type { Pin, Pins } from "./pins"
import { TITLES } from "./titles"
import { refusalOf } from "./values"

/** What each mode reads, as the picker, the prompt box's completion and `/tts` say it. */
export const MODES: Record<ReadMode, string> = {
  stream: "返答を一文ずつ、流れてくるそばから",
  final: "ターンが終わってから、最後の回答だけ",
  notify: "完了・エラー・確認待ちなどの短い通知だけ",
}
export const SUMMARIES = { on: "長い回答は、1行目に書いてもらった要約だけ読む", off: "長い回答も、要約なしでそのまま読む" } as const
const SPEEDS = ["0.8", "1", "1.1", "1.2", "1.5", "2"]
const VOLUMES = ["0.5", "0.75", "1", "1.25", "1.5"]

/** A setting change ready to save: where it goes, and how it reads before and after. */
export type Change =
  | { label: string; previous: string; next: string; config: { key: string; value: string | number | boolean } }
  | { label: string; previous: string; next: string; pins: (stored: Pins) => Pins }
  | { error: string }

/** The settings in effect, which a change is measured against; `pinned` is the pin in effect, and the directory it is kept for. */
export type Current = {
  options: PluginOptions
  config: TtsConfig
  engine: LoadedEngine
  pinned: { directory: string; pin: Pin } | undefined
}

/** Added to what a change is called where it goes to a pin. */
const PINNED = "（このフォルダだけ）"

/**
 * What saving `value` for `setting` changes; while pinned, engine and voice go to the pin.
 * `nameOf` gives a voice's name, from its listing where there is one.
 */
export function planChange(setting: Setting, value: string, current: Current, nameOf: (voice: string) => string = voice => voice): Change {
  const { config, engine, pinned } = current
  const toPin = (update: (base: Pin) => Pin) => (stored: Pins) => {
    if (pinned === undefined) return stored
    return { ...stored, [pinned.directory]: update(stored[pinned.directory] ?? pinned.pin) }
  }
  switch (setting) {
    case "mode":
      if (!(value in MODES)) return { error: `${TITLES.mode}は ${Object.keys(MODES).join(" / ")} のどれかです` }
      return { label: TITLES.mode, previous: config.mode, next: value, config: { key: "tts.mode", value } }
    case "summary":
      if (!(value in SUMMARIES)) return { error: "/tts summary on か /tts summary off です" }
      return { label: TITLES.summary, previous: onOff(config.summary), next: onOff(value === "on"), config: { key: "tts.summary", value: value === "on" } }
    case "speed":
    case "volume": {
      const scale = Number(value.normalize("NFKC"))
      const refusal = refusalOf(setting, scale)
      if (refusal !== undefined) return { error: `${TITLES[setting]}は、${refusal}` }
      return { label: TITLES[setting], previous: currentValue(setting, current), next: String(scale), config: { key: `tts.${setting}`, value: scale } }
    }
    case "engine": {
      if (!(value in ENGINES)) return { error: `${TITLES.engine}は ${Object.keys(ENGINES).join(" / ")} のどれかです` }
      const name = value as EngineName
      if (pinned === undefined) return { label: TITLES.engine, previous: config.engine, next: name, config: { key: "tts.engine", value: name } }
      return { label: TITLES.engine + PINNED, previous: config.engine, next: name, pins: toPin(base => ({ ...base, engine: name })) }
    }
    case "voice": {
      const { voices } = engine
      if (voices === undefined) return { error: noVoices(config.engine) }
      const texts = { previous: voices.current === "" ? "未設定" : nameOf(voices.current), next: nameOf(value) }
      if (pinned === undefined) return { label: "声", ...texts, config: voices.select(value) }
      return { label: `声${PINNED}`, ...texts, pins: toPin(base => ({ ...base, voices: { ...base.voices, [config.engine]: value } })) }
    }
  }
}

/** What `/tts voice <model> <value>` takes to read a model in the common voice again. */
export const DEFAULT_VOICE = "off"
/** The voice read with where a model has none of its own. */
export const COMMON_VOICE = "共通の声"
/** Why a name with one of the signs between the voices by model is not taken as a model's. */
export const UNWRITABLE_MODEL = noted("モデルの名前には = と , を使えません", "opus や sonnet のように、モデルの ID の一部を書く")

/**
 * What saving `value` as the voice of the models `model` names changes: `DEFAULT_VOICE` has them read
 * in the common voice again. Voices by model go to `/config`, pinned or not.
 */
export function planModelVoice(
  model: string,
  value: string,
  { config, engine }: Pick<Current, "config" | "engine">,
  nameOf: (voice: string) => string = voice => voice,
): Change {
  const { voices } = engine
  if (voices === undefined) return { error: noVoices(config.engine) }
  const name = toModelName(model)
  if (isUnwritable(name)) return { error: UNWRITABLE_MODEL }
  const voice = value.trim()
  if (voice === "" || voice.includes(",")) return { error: "モデルごとの声には、名前に , の入った声を使えません" }
  const previous = voices.byModel[name]
  const label = `${name} の声`
  if (voice === DEFAULT_VOICE) {
    if (previous === undefined) return { error: `${name} には専用の声がなく、いまも${COMMON_VOICE}で読んでいます` }
    const { [name]: _removed, ...rest } = voices.byModel
    return { label, previous: nameOf(previous), next: COMMON_VOICE, config: voices.selectByModel(rest) }
  }
  return {
    label,
    previous: previous === undefined ? COMMON_VOICE : nameOf(previous),
    next: nameOf(voice),
    config: voices.selectByModel({ ...voices.byModel, [name]: voice }),
  }
}

/** Why `/tts voice` has nothing to set for an engine without voices. */
export function noVoices(engine: EngineName): string {
  return noted(`エンジン ${engine} では声を選べません`, `/tts config の「${TITLES.command}」で変える`)
}

/** The setting's value now, as its choices spell it. */
export function currentValue(setting: Exclude<Setting, "voice">, { options, config }: Pick<Current, "options" | "config">): string {
  switch (setting) {
    case "speed":
      return String(options.speed)
    case "summary":
      return config.summary ? "on" : "off"
    default:
      return String(config[setting])
  }
}

/** The choices for a setting with a few values, the one in use among them. */
export function choicesOf(setting: "mode" | "summary" | "speed" | "volume", current: string): PickerOption[] {
  if (setting === "mode" || setting === "summary") {
    const choices = Object.entries(setting === "mode" ? MODES : SUMMARIES)
    const width = Math.max(...choices.map(([value]) => value.length)) + 2
    return choices.map(([value, help]) => ({ value, label: padCells(value, width) + help }))
  }
  const values = new Set([...(setting === "speed" ? SPEEDS : VOLUMES), current])
  return [...values].sort((a, b) => Number(a) - Number(b)).map(value => ({ value, label: `${value} 倍` }))
}

/** A choice as a text listing shows it: what the command takes for it, then its name; marked where it is the one in use. */
export function optionLine({ value, label }: PickerOption, current?: string): string {
  const text = label === undefined ? value : label.startsWith(value) ? label : `${value}: ${label}`
  return `  ${text}${value === current ? "  ← いま" : ""}`
}

export function onOff(isOn: boolean): string {
  return isOn ? "オン" : "オフ"
}
