import type { PluginOptions } from "claude-code"

import type { PickerOption, Setting } from "../types"

import type { ReadMode, TtsConfig } from "./config"
import { type EngineName, ENGINES, type LoadedEngine } from "./engines"
import { toModelName } from "./model-voices"
import type { Pin, Pins } from "./pins"

export const MODES: readonly ReadMode[] = ["stream", "final", "notify"]
/** What each mode reads, as `/tts`, the picker and the completion say it. */
export const MODE_SUMMARIES: Record<ReadMode, string> = {
  stream: "返答を一文ずつ、届くそばから読む",
  final: "ターンが終わってから、最後の回答だけ読む",
  notify: "完了・エラー・確認待ちなどの短い通知だけ読む",
}
export const MODE_LABELS: Record<ReadMode, string> = Object.fromEntries(
  MODES.map(mode => [mode, `${mode.padEnd(7)} ${MODE_SUMMARIES[mode]}`]),
) as Record<ReadMode, string>
export const SPEEDS = ["0.8", "1", "1.1", "1.2", "1.5", "2"]
export const VOLUMES = ["0.5", "0.75", "1", "1.25", "1.5"]
/** The range each scale takes, as plugin.json's `min` and `max` hold it. */
export const SCALE_RANGES: Record<"speed" | "volume", { min: number; max: number }> = {
  speed: { min: 0.1, max: 4 },
  volume: { min: 0, max: 4 },
}
/** How each setting is named in what a change answers. */
export const SETTING_LABELS: Record<Setting, string> = { mode: "読むもの", engine: "エンジン", voice: "声", speed: "速さ", volume: "音量" }
/** Where a voice of the engine's own is said: a model without one reads with it. */
export const DEFAULT_VOICE_LABEL = "既定"

/** A setting change ready to save: where it goes, and how it reads before and after. */
export type Change =
  | { label: string; previous: string; next: string; config: { key: string; value: string | number } }
  | { label: string; previous: string; next: string; pins: (stored: Pins) => Pins }
  | { error: string }

/** The settings in effect, which a change is measured against. */
export type Current = { options: PluginOptions; config: TtsConfig; engine: LoadedEngine; cwd: string; pin: Pin | undefined }

/** Why a voice cannot be chosen: the engine has none. */
export function noVoices(engine: EngineName): string {
  return `${engine} エンジンには声がありません（声はコマンドの側で決めます。/config の「TTS: コマンド」）`
}

/** What saving `value` for `setting` changes; while pinned, engine and voice go to the pin. */
export function planChange(setting: Setting, value: string, { options, config, engine, cwd, pin }: Current): Change {
  const pinned = (update: (base: Pin) => Pin) => (stored: Pins) => {
    const base = stored[cwd] ?? pin
    return base === undefined ? stored : { ...stored, [cwd]: update(base) }
  }
  const label = SETTING_LABELS[setting]
  const here = `${label}（このディレクトリ）`
  switch (setting) {
    case "mode":
      if (!MODES.includes(value as ReadMode)) return { error: `読むものは ${MODES.join("・")} のどれかです` }
      return { label, previous: config.mode, next: value, config: { key: "tts.mode", value } }
    case "speed":
    case "volume": {
      const scale = Number(value)
      const { min, max } = SCALE_RANGES[setting]
      if (value.trim() === "" || !(scale >= min && scale <= max)) return { error: `${label}は ${min} から ${max} までの数です（1 が等倍）` }
      const previous = String(setting === "speed" ? options.speed : config.volume)
      return { label, previous, next: String(scale), config: { key: `tts.${setting}`, value: scale } }
    }
    case "engine": {
      if (!(value in ENGINES)) return { error: `エンジンは ${Object.keys(ENGINES).join("・")} のどれかです` }
      const name = value as EngineName
      if (pin === undefined) return { label, previous: config.engine, next: name, config: { key: "tts.engine", value: name } }
      return { label: here, previous: config.engine, next: name, pins: pinned(base => ({ ...base, engine: name })) }
    }
    case "voice": {
      const { voices } = engine
      if (voices === undefined) return { error: noVoices(config.engine) }
      if (pin === undefined) return { label, previous: voices.current, next: value, config: voices.select(value) }
      const name = config.engine
      return {
        label: here,
        previous: voices.current,
        next: value,
        pins: pinned(base => ({ ...base, voices: { ...base.voices, [name]: value } })),
      }
    }
  }
}

/** What `/tts model <name> <value>` takes to read a model in the engine's own voice again. */
export const DEFAULT_VOICE = "off"
/** Why `/tts model` cannot take a name. */
export const BAD_MODEL_NAME = "モデルの名前は、モデルの id の一部です（opus・sonnet・haiku など。= と , は使えません）"

/**
 * What saving `value` as the voice of the models `model` names changes: `DEFAULT_VOICE` has them read
 * in the engine's voice again. Voices by model go to `/config`, pinned or not.
 */
export function planModelVoice(model: string, value: string, { config, engine }: Pick<Current, "config" | "engine">): Change {
  const { voices } = engine
  if (voices === undefined) return { error: noVoices(config.engine) }
  const name = toModelName(model)
  if (name === "" || /[=,]/.test(name)) return { error: BAD_MODEL_NAME }
  const voice = value.trim()
  if (voice === "" || voice.includes(",")) return { error: "声の id は /tts voice の一覧にあるものです（, は使えません）" }
  const previous = voices.byModel[name]
  const label = `${config.engine} の ${name} の声`
  if (voice === DEFAULT_VOICE) {
    if (previous === undefined) return { error: `${name} には専用の声がありません（${config.engine} の声で読んでいます）` }
    const { [name]: _removed, ...rest } = voices.byModel
    return { label, previous, next: DEFAULT_VOICE_LABEL, config: voices.selectByModel(rest) }
  }
  return {
    label,
    previous: previous ?? DEFAULT_VOICE_LABEL,
    next: voice,
    config: voices.selectByModel({ ...voices.byModel, [name]: voice }),
  }
}

/** A choice as a text listing shows it: its id, then its name where it has one. */
export function optionLine(option: PickerOption): string {
  return option.label === undefined ? `  ${option.value}` : `  ${option.value}: ${option.label}`
}

/** The choices a scale's picker offers, the value in use among them where it is none of the usual. */
export function scaleChoices(setting: "speed" | "volume", current: string): PickerOption[] {
  const usual = setting === "speed" ? SPEEDS : VOLUMES
  const values = usual.includes(current) || !(Number(current) >= 0) ? usual : [...usual, current].sort((a, b) => Number(a) - Number(b))
  return values.map(value => ({ value, label: `× ${value}` }))
}
