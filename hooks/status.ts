import type { SpeechState } from "../types"

import { noted, shorten, twoColumns } from "./columns"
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
  speech: SpeechState["state"]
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
  /** What the last sentence failed with, until one is read. */
  failure: string | undefined
  /** How many words the dictionary files here hold, in effect; `isRepo`, whether this folder is in a repository. */
  dictionary: { user: number; repo: number; isRepo: boolean }
}

/**
 * What `/tts` answers: what reads the replies now, which changes with the directory, the model and what
 * else is running, then the settings every directory shares: how replies are read, and what may leave
 * one unread, cut or waiting. The rest are in `/config`.
 */
export function statusText(status: Status): string {
  const { config, engine, fallback, voice } = status
  // Where no engine can read now, the lines of the engines say why, and what to do.
  const failure = engine.check === "ok" || fallback?.check === "ok" ? status.failure : undefined
  const now: [string, string][] = [
    [TITLES.engine, noted(checkedLine(engine), ...fixesOf(engine, fallback))],
    ...(voice === undefined ? [] : [["声", voiceLines(voice)] as [string, string]]),
    [TITLES.player, status.player ?? noted(...NO_PLAYER)],
    ["フォルダの固定", pinLine(status)],
    ["読みの辞書", dictionaryLine(status.dictionary)],
    ...(failure === undefined ? [] : [["直前の失敗", shorten(failure, 200)] as [string, string]]),
  ]
  const shared: [string, string][] = [
    [TITLES.mode, `${config.mode}: ${MODES[config.mode]}${config.summary && config.mode !== "notify" ? "（長い回答は要約だけ）" : ""}`],
    [TITLES.speed, engine.engine.isSpeedIgnored ? `エンジン ${engine.name} では変わりません` : `${status.speed} 倍`],
    [TITLES.volume, `${config.volume} 倍`],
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
    `${status.directory} での読み上げ`,
    ...twoColumns(now),
    "",
    "主な設定（全フォルダ共通。変えるときは /tts config）",
    ...twoColumns(shared),
    "",
    "コマンドの一覧は /tts help",
  ].join("\n")
}

/** What is wrong where nothing on this machine plays a wav, and what to do about it. */
export const NO_PLAYER: Trouble = ["再生できるコマンドが見つかりません", "ffplay（ffmpeg に付属）などを入れる"]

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

/** What a line of `/tts` has left for where an engine runs, on a terminal of 80 columns: a command can be longer. */
const LOCATION_CELLS = 43

/** An engine and whether it reads now, for a list of them: ● and where it runs, or ○ and why it does not. */
export function checkedLine({ name, engine, check }: Checked): string {
  return check === "ok" ? `● ${name}（${shorten(engine.location, LOCATION_CELLS)}）` : `○ ${name}: ${engine.trouble[check][0]}`
}

/** `directory` with the home it is under as `~`. */
export function shortPath(directory: string, home: string | undefined): string {
  if (!home || !directory.startsWith(home)) return directory
  const rest = directory.slice(home.length)
  return rest === "" || /^[\\/]/.test(rest) ? `~${rest}` : directory
}

function headline({ config, speech, isMuted }: Status): string {
  if (!config.isEnabled) return "オフ（/tts on で読み上げます）"
  switch (speech) {
    case "playing":
      return "オン（読んでいます）"
    case "waiting":
      return "オン（ほかのセッションが読み終わるのを待っています）"
    case "preparing":
      return "オン（次の音声を作っています）"
    default:
      return isMuted ? "オン（/tts stop で止めました。次のターンからまた読みます）" : "オン（いまは何も読んでいません）"
  }
}

/** The voice the model in use is read with, then, a line each, the ones the others are: which is whose is known before one is heard. */
function voiceLines({ now, model, common, byModel }: VoiceInUse): string {
  if (byModel.length === 0) return now
  const others = [...byModel.filter(([name]) => name !== model), ...(model === undefined ? [] : [["ほかのモデル", common] as const])]
  return [`${now}（${model === undefined ? COMMON_VOICE : `いまのモデル ${model} 専用の声`}）`, ...others.map(([name, voice]) => `${name}: ${voice}`)].join("\n")
}

function dictionaryLine({ user, repo, isRepo }: Status["dictionary"]): string {
  if (user + repo === 0) return "なし（/tts dict で、読み方を登録できます）"
  const parts = [...(user === 0 ? [] : [`全フォルダ共通 ${user}`]), ...(repo === 0 ? [] : [`${isRepo ? "このリポジトリ" : "このフォルダ"} ${repo}`])]
  return `${user + repo}語（${parts.join("、")}。/tts dict で直す）`
}

function pinLine({ directory, pinned }: Status): string {
  if (pinned === undefined) return "なし（/tts pin で、ここだけのエンジンと声にできます）"
  return `あり（${pinned === directory ? "エンジンと声はここだけの設定" : `${pinned} の固定`}。解除は /tts unpin）`
}

function fallbackLine(fallback: Checked | undefined, engine: Checked): string {
  if (fallback === undefined) return `なし（${engine.name} が読めない文は飛ばす）`
  if (fallback.check === "ok") return `● ${fallback.name}（${engine.name} が読めない文を読む）`
  const { trouble, voices } = fallback.engine
  // `/tts voice` offers the voices of the engine in use alone.
  const fix = fallback.check === "unset" && voices !== undefined ? `/tts config の「${voices.title}」に書く` : trouble[fallback.check][1]
  return noted(checkedLine(fallback), fix)
}

function sharingLine({ sharePlayback, maxWaitSeconds }: TtsConfig): string {
  if (!sharePlayback) return "オフ（重なって聞こえることがある）"
  return maxWaitSeconds > 0 ? `オン（途中経過は ${maxWaitSeconds} 秒待ったら飛ばす）` : "オン"
}
