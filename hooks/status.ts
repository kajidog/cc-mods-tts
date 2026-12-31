import type { TtsConfig } from "./config"
import type { EngineName, LoadedEngine } from "./engines"
import { MODE_SUMMARIES } from "./settings"

/** Whether an engine can read now: it answers, it does not, or a setting it needs is unset. */
export type EngineCheck = "ok" | "down" | "unset"

/** How the status line names an engine's problem: `⚠ tts: voicevox 応答なし`. */
export const CHECK_WORDS: Record<Exclude<EngineCheck, "ok">, string> = { down: "応答なし", unset: "未設定" }

/** One engine as `/tts` and `/tts engine` show it: how it was checked, and its voice's name where known. */
export type EngineFacts = {
  name: EngineName
  engine: LoadedEngine
  check: EngineCheck
  voiceLabel?: string
  /** The voice the model in use reads with, where the engine sets one for it. */
  modelVoice?: string
}

export function onOff(isOn: boolean): string {
  return isOn ? "オン" : "オフ"
}

/** What is wrong with an engine, and what to do about it; undefined while it answers. */
export function engineProblem({ name, engine, check }: Pick<EngineFacts, "name" | "engine" | "check">): string | undefined {
  if (check === "ok") return undefined
  if (name === "command") {
    return check === "unset" ? "コマンドが未設定: /config の「TTS: コマンド」に書いてください" : `コマンドが見つかりません: ${engine.location}`
  }
  if (check === "unset") return "声が未設定: /tts voice で選んでください"
  return `応答なし: ${engine.location} で起動しているか確かめてください`
}

/** The voice an engine reads with: its name and id, its id alone, or the command it runs. */
export function voiceText({ engine, voiceLabel, modelVoice }: Pick<EngineFacts, "engine" | "voiceLabel" | "modelVoice">): string {
  const { voices } = engine
  if (voices === undefined) return engine.location
  // The model in use may read in a voice of its own where the engine has none.
  if (voices.current === "") return modelVoice === undefined ? "声が未設定" : `声が未設定（今のモデルは声 ${modelVoice} で読みます）`
  return voiceLabel === undefined ? `声 ${voices.current}` : `${voiceLabel}（${voices.current}）`
}

/** An engine on one line: ● and its voice while it answers, ○ and what to do otherwise. */
export function engineLine(facts: EngineFacts): string {
  return `${facts.check === "ok" ? "●" : "○"} ${facts.name}  ${engineProblem(facts) ?? voiceText(facts)}`
}

/** What `/tts` shows: how replies are read now, and the commands that change it. */
export type StatusFacts = {
  isEnabled: boolean
  config: TtsConfig
  /** As `/config` holds it: the engine applies it. */
  speed: string
  engine: EngineFacts
  fallback?: EngineFacts
  /** The voices by model and the one the model in use reads with; absent where none is set. */
  modelVoices?: string
  player: string | undefined
  isPinned: boolean
}

/** The commands `/tts` names under the state, for the settings changed most. */
const CHANGES = [
  ["/tts on | off", "読み上げる・読み上げない"],
  ["/tts mode", "読むもの（stream・final・notify）"],
  ["/tts voice", "声（/tts model でモデルごとに）"],
  ["/tts speed | volume", "速さ・音量"],
  ["/tts engine", "エンジン（応答するか確かめて選ぶ）"],
  ["/tts config", "すべての設定（/config で「tts」と入力しても変えられます）"],
  ["/tts help", "ほかのコマンド"],
] as const

export function statusText({ isEnabled, config, speed, engine, fallback, modelVoices, player, isPinned }: StatusFacts): string {
  const isReading = config.mode !== "notify"
  const limit = config.maxCharsPerTurn > 0 ? `${config.maxCharsPerTurn} 文字まで` : "上限なし"
  const lines = [
    isEnabled ? "読み上げ: オン" : "読み上げ: オフ（/tts on でオンにします）",
    `  読むもの: ${config.mode}（${MODE_SUMMARIES[config.mode]}）`,
    ...(isReading ? [`  1回の応答: ${limit}、要約だけ読む: ${onOff(config.summary)}`] : []),
    `  エンジン: ${engineLine(engine)}`,
    ...(fallback === undefined ? [] : [`  予備: ${engineLine(fallback)}`]),
    ...(modelVoices === undefined ? [] : [`  モデルごとの声: ${modelVoices}`]),
    `  速さ: ×${speed}、音量: ×${config.volume}`,
    player === undefined
      ? "  再生: 再生コマンドが見つかりません（ffplay などを入れるか、/config の「TTS: 再生コマンド」で選んでください）"
      : `  再生: ${player}`,
    ...(isPinned ? ["  このディレクトリでは、エンジンと声を固定しています（/tts unpin でやめる）"] : []),
    "",
    "変えるには:",
    ...table(CHANGES),
  ]
  return lines.join("\n")
}

/** Rows of a command and what it does, the commands padded to one width as a terminal draws them. */
export function table(rows: readonly (readonly [string, string])[]): string[] {
  const width = Math.max(...rows.map(([usage]) => displayWidth(usage)))
  return rows.map(([usage, summary]) => `  ${usage}${" ".repeat(width - displayWidth(usage))}  ${summary}`)
}

/** How many columns a terminal gives `text`: two for each wide character (kana, kanji, full-width forms). */
export function displayWidth(text: string): number {
  let width = 0
  for (const char of text) width += isWide(char.codePointAt(0) ?? 0) ? 2 : 1
  return width
}

function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    code >= 0x20000
  )
}

/** One setting as `/tts config` lists it: its `/config` label where known, its value, whether it is locked. */
export type SettingRow = { field: string; label?: string; value: unknown; isLocked?: boolean }

/** A setting's value on one line: on/off, empty, or cut where long. */
export function valueText(value: unknown): string {
  if (typeof value === "boolean") return onOff(value)
  if (Array.isArray(value)) return value.join(", ")
  const text = String(value ?? "")
  if (text === "") return "（空）"
  const chars = Array.from(text)
  return chars.length > 40 ? `${chars.slice(0, 40).join("")}…` : text
}

/** What `/tts config` shows: the settings `/config` lists, then those it leaves out for now, and how to change them. */
export function configText(rows: readonly SettingRow[], inert: readonly SettingRow[], pinned: string | undefined): string {
  const line = ({ field, label, value, isLocked }: SettingRow) =>
    `  ${label === undefined ? field : `${label.replace(/^TTS(?::\s*|\s+)/, "")}（${field}）`}: ${valueText(value)}${isLocked ? "（管理者が固定）" : ""}`
  return [
    "設定（/config で「tts」と入力すると変えられます。/config tts.<キー>=<値> でも変えられます）:",
    ...rows.map(line),
    ...(inert.length === 0 ? [] : ["", "今の設定では効かないので、/config に出していないもの:", ...inert.map(line)]),
    ...(pinned === undefined ? [] : ["", `このディレクトリでは、エンジンと声を固定しています: ${pinned}（/tts unpin でやめる）`]),
  ].join("\n")
}
