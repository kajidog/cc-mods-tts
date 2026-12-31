import type { TtsConfig } from "./config"
import type { EngineName, LoadedEngine } from "./engines"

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

/** What is wrong with an engine, and the command or place that fixes it; undefined while it answers. */
export function engineProblem({ name, engine, check }: Pick<EngineFacts, "name" | "engine" | "check">): string | undefined {
  if (check === "ok") return undefined
  if (name === "command") return check === "unset" ? "コマンドが未設定（/config の「TTS: コマンド」）" : `見つかりません（${engine.location}）`
  if (check === "unset") return "声が未設定（/tts voice）"
  return `応答なし（${engine.location}）`
}

/** The voice an engine reads with: its name and id, or its id alone; undefined for an engine without voices. */
export function voiceText({ engine, voiceLabel, modelVoice }: Pick<EngineFacts, "engine" | "voiceLabel" | "modelVoice">): string | undefined {
  const current = engine.voices?.current
  if (current === undefined) return undefined
  // The model in use may read in a voice of its own where the engine has none.
  if (current === "") return modelVoice === undefined ? "未設定（/tts voice）" : `未設定（今のモデルは ${modelVoice}）`
  return voiceLabel === undefined ? current : `${voiceLabel}（${current}）`
}

/** An engine and its voice as a pin keeps them: `voicevox（声 3）`, or the name alone for one without voices. */
export function engineVoiceText(name: EngineName, engine: LoadedEngine): string {
  const current = engine.voices?.current
  return current === undefined ? name : `${name}（声 ${current || "未設定"}）`
}

/** An engine on one line: ● and its voice while it answers, ○ and what is wrong otherwise. */
export function engineLine(facts: EngineFacts): string {
  const voice = voiceText(facts)
  // A voice's name says what it is; an id alone, or none, is told as the voice.
  const current = facts.engine.voices?.current
  const voiceSaid = voice === undefined ? facts.engine.location : current === "" ? `声が${voice}` : facts.voiceLabel === undefined ? `声 ${voice}` : voice
  const said = engineProblem(facts) ?? voiceSaid
  return `${facts.check === "ok" ? "●" : "○"} ${facts.name}  ${said}`
}

/** What `/tts` shows: whether it reads, what this directory keeps, and each engine with its voices. */
export type StatusFacts = {
  isEnabled: boolean
  config: TtsConfig
  engine: EngineFacts
  fallback?: EngineFacts
  /** The voices by model and the one the model in use reads with; absent where none is set. */
  modelVoices?: string
  player: string | undefined
  isPinned: boolean
}

export function statusText({ isEnabled, config, engine, fallback, modelVoices, player, isPinned }: StatusFacts): string {
  // An engine's own problem names itself; a voice left unset is said on the voice's line.
  const problem = engine.check === "unset" && engine.name !== "command" ? undefined : engineProblem(engine)
  const voice = voiceText(engine)
  return [
    isEnabled ? `読み上げ: オン（${config.mode}）` : "読み上げ: オフ（/tts on でオン）",
    isPinned ? "このディレクトリ: エンジンと声を固定中（/tts unpin で解除）" : "このディレクトリ: 固定なし（/tts pin で固定）",
    `エンジン: ${engine.check === "ok" ? "●" : "○"} ${engine.name}${problem === undefined ? "" : `  ${problem}`}`,
    ...(voice === undefined ? [] : [`声: ${voice}`]),
    ...(modelVoices === undefined ? [] : [`モデルごとの声: ${modelVoices}`]),
    ...(fallback === undefined ? [] : [`予備: ${engineLine(fallback)}`]),
    ...(player === undefined ? ["再生: 再生コマンドが見つかりません（/config の「TTS: 再生コマンド」）"] : []),
  ].join("\n")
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
