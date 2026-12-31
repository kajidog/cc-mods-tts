import type { SpeechState } from "../types"

import { shorten, twoColumns } from "./columns"
import type { TtsConfig } from "./config"
import type { EngineName, LoadedEngine, Trouble } from "./engines"
import { COMMON_VOICE, MODES, onOff } from "./settings"
import { TITLES } from "./titles"

/** Whether an engine can read now: it answers, it does not, or a setting it needs is missing. */
export type EngineCheck = "ok" | "down" | "unset"

/** An engine as checked just now. */
export type Checked = { name: EngineName; engine: LoadedEngine; check: EngineCheck }

/** The voices of the engine in use, by name; `model` is the name whose own voice reads the model in use. */
export type VoiceInUse = { now: string; model: string | undefined; common: string; byModel: readonly (readonly [model: string, voice: string])[] }

export type Status = {
  config: TtsConfig
  /** As set, which every engine but a command reads with. */
  speed: string
  speech: SpeechState
  /** `/tts stop` muted the turn, or the one before the next. */
  isMuted: boolean
  /** Where the session runs, and the directory whose pin is in effect there, as shown. */
  directory: string
  pinned: string | undefined
  engine: Checked
  fallback: Checked | undefined
  /** Undefined for an engine without voices. */
  voice: VoiceInUse | undefined
  /** The player found or set; undefined where none was found. */
  player: string | undefined
  /** Why the last sentence was not read, until one is. */
  failure: string | undefined
}

/**
 * What `/tts` answers: how replies are read here and now, which changes with the directory, the model
 * and what else is running, then the settings seldom changed that explain why a reply is not read as expected.
 */
export function statusText(status: Status): string {
  const { config, engine, fallback, voice } = status
  const here: [string, string][] = [
    [TITLES.engine, noted(checkedLine(engine), ...fixesOf(engine, fallback))],
    ...(voice === undefined ? [] : [["声", voiceLine(voice)] as [string, string]]),
    [TITLES.mode, `${config.mode}: ${MODES[config.mode]}${config.summary && config.mode !== "notify" ? "（長い回答は要約だけ）" : ""}`],
    [TITLES.speed, engine.engine.isSpeedIgnored ? `エンジン ${engine.name} では変わりません（コマンドの側で変えます）` : `${status.speed} 倍`],
    [TITLES.volume, `${config.volume} 倍`],
    [TITLES.player, status.player ?? noted(...NO_PLAYER)],
    ["フォルダの固定", pinLine(status)],
    ...(status.failure === undefined ? [] : [["直前の失敗", shorten(status.failure, 200)] as [string, string]]),
  ]
  const seldom: [string, string][] = [
    [TITLES.fallback, fallbackLine(fallback, engine)],
    [TITLES.maxCharsPerTurn, config.maxCharsPerTurn > 0 ? `1回の返答で ${config.maxCharsPerTurn} 文字（残りは最後の一文だけ）` : "なし（全部読む）"],
    [TITLES.interruptOnPrompt, onOff(config.interruptOnPrompt)],
    [TITLES.stopOnEscape, onOff(config.stopOnEscape)],
    [TITLES.sharePlayback, sharingLine(config)],
    [TITLES.modelPrompt, config.modelPrompt === "" ? "なし" : `「${shorten(config.modelPrompt, 40)}」`],
  ]
  return [
    headline(status),
    "",
    `いまここでの読み方（${status.directory}）`,
    ...twoColumns(here),
    "",
    "あまり変えないけれど大事な設定（変えるときは /tts config）",
    ...twoColumns(seldom),
    "",
    "コマンドの一覧は /tts help",
  ].join("\n")
}

/** What is wrong where nothing on this machine plays a wav, and what to do about it. */
export const NO_PLAYER: Trouble = ["再生できるコマンドが見つかりません", "ffplay（ffmpeg に付属）などを入れる"]

/** `text`, and beneath it a line for each of what else there is to know or to do. */
export function noted(text: string, ...notes: readonly string[]): string {
  return [text, ...notes].join("\n→ ")
}

/** What keeps `engine` from reading now, what to do about it and what reads meanwhile, a line each; none while it reads. */
export function troubleOf(engine: Checked, fallback: Checked | undefined): string[] {
  if (engine.check === "ok") return []
  return [`${engine.name}: ${engine.engine.trouble[engine.check][0]}`, ...fixesOf(engine, fallback)]
}

/** What to do about an engine that does not read now, and what reads meanwhile. */
function fixesOf({ engine, check }: Checked, fallback: Checked | undefined): string[] {
  if (check === "ok") return []
  return [engine.trouble[check][1], ...(fallback?.check === "ok" ? [`それまでは予備の ${fallback.name} で読みます`] : [])]
}

/** An engine and whether it reads now, for a list of them: ● and where it runs, or ○ and why it does not. */
export function checkedLine({ name, engine, check }: Checked): string {
  return check === "ok" ? `● ${name}（${engine.location}）` : `○ ${name}: ${engine.trouble[check][0]}`
}

/** `directory` with the home it is under as `~`. */
export function shortPath(directory: string, home: string | undefined): string {
  if (!home || !directory.startsWith(home)) return directory
  const rest = directory.slice(home.length)
  return rest === "" || /^[\\/]/.test(rest) ? `~${rest}` : directory
}

function headline({ config, speech, isMuted }: Status): string {
  if (!config.isEnabled) return "オフ（/tts on で読み上げます）"
  const text = shorten(speech.text ?? "", 50)
  switch (speech.state) {
    case "playing":
      return `オン（読んでいます:「${text}」）`
    case "waiting":
      return `オン（ほかのセッションが読み終わるのを待っています:「${text}」）`
    case "preparing":
      return "オン（次の音声を作っています）"
    default:
      return isMuted ? "オン（/tts stop で止めました。次のターンからまた読みます）" : "オン（いまは何も読んでいません）"
  }
}

function voiceLine({ now, model, common, byModel }: VoiceInUse): string {
  if (byModel.length === 0) return now
  const voices = [...byModel, ["ほか", common]].map(([name, voice]) => `${name} = ${voice}`)
  return `${now}（${model === undefined ? COMMON_VOICE : `いまのモデル ${model} 専用の声`}）\nモデルごと: ${voices.join("、")}`
}

function pinLine({ directory, pinned }: Status): string {
  if (pinned === undefined) return "なし（/tts pin で、エンジンと声を固定できます）"
  return `あり（${pinned === directory ? "エンジンと声はここだけの設定" : `${pinned} の固定`}。解除は /tts unpin）`
}

function fallbackLine(fallback: Checked | undefined, engine: Checked): string {
  if (fallback === undefined) return `なし（${engine.name} が読めない文は飛ばす）`
  if (fallback.check === "ok") return `● ${fallback.name}（${engine.name} が読めない文を読む）`
  return noted(checkedLine(fallback), ...fixesOf(fallback, undefined))
}

function sharingLine({ sharePlayback, maxWaitSeconds }: TtsConfig): string {
  if (!sharePlayback) return "オフ（重なって聞こえることがある）"
  return maxWaitSeconds > 0 ? `オン（ツール前の文は ${maxWaitSeconds} 秒で諦める）` : "オン"
}
