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

/** How `/config` names each engine in its settings' titles: `TTS: Irodori の声`. */
const ENGINE_TITLES: Record<EngineName, string> = { voicevox: "VOICEVOX", irodori: "Irodori", command: "コマンド" }

/**
 * What is wrong with an engine; undefined while it answers. Only the command engine's names where to fix it, there
 * being one place alone: a voice is set by `/tts voice` for the engine in use, in `/config` for another.
 */
export function engineProblem({ name, engine, check }: Pick<EngineFacts, "name" | "engine" | "check">): string | undefined {
  if (check === "ok") return undefined
  if (name === "command") return check === "unset" ? "コマンドが未設定（/config の「TTS: コマンド」）" : `見つかりません（${engine.location}）`
  if (check === "unset") return "声が未設定"
  // `http://` says nothing a host and port do not; `https://` is kept.
  return `応答なし（${engine.location.replace(/^http:\/\//, "")}）`
}

/** The voice an engine reads with: its name and id, or its id alone; undefined for an engine without voices. */
export function voiceText({ engine, voiceLabel, modelVoice }: Pick<EngineFacts, "engine" | "voiceLabel" | "modelVoice">): string | undefined {
  const current = engine.voices?.current
  if (current === undefined) return undefined
  // The model in use may read in a voice of its own where the engine has none.
  if (current === "") return modelVoice === undefined ? "未設定" : `未設定（今のモデルは ${modelVoice}）`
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
  /** The engine that reads what the one in use could not. */
  fallback?: EngineFacts
  /** The voices by model and the one the model in use reads with; absent where none is set. */
  modelVoices?: string
  player: string | undefined
  isPinned: boolean
}

/** One row of `/tts`: what it is, its value, and the subcommand that changes it, where one does. */
export type StatusRow = { label: string; value: string; command?: string }

export function statusText({ isEnabled, config, engine, fallback, modelVoices, player, isPinned }: StatusFacts): string {
  // A voice left unset is said on the voice's row, beside the command that sets it.
  const problem = engine.check === "unset" && engine.engine.voices !== undefined ? undefined : engineProblem(engine)
  const voice = voiceText(engine)
  return statusRows([
    { label: "読み上げ", value: isEnabled ? `オン（${config.mode}）` : "オフ", command: isEnabled ? "/tts off" : "/tts on" },
    {
      label: "このディレクトリ",
      value: isPinned ? "ここだけのエンジンと声" : "全体と同じエンジンと声",
      command: isPinned ? "/tts unpin" : "/tts pin",
    },
    { label: "エンジン", value: `${mark(engine)} ${engine.name}${problem === undefined ? "" : `  ${problem}`}`, command: "/tts engine" },
    ...(voice === undefined ? [] : [{ label: "声", value: voice, command: "/tts voice" }]),
    ...(modelVoices === undefined ? [] : [{ label: "モデルごとの声", value: modelVoices, command: "/tts model" }]),
    // No subcommand sets it, nor the voice it reads in: `/tts voice` sets the engine in use's.
    ...(fallback === undefined ? [] : [{ label: "読めないとき", value: fallbackText(fallback) }]),
    ...(player === undefined ? [{ label: "再生", value: "再生コマンドが見つかりません（/config の「TTS: 再生コマンド」）" }] : []),
  ])
}

function mark({ check }: Pick<EngineFacts, "check">): string {
  return check === "ok" ? "●" : "○"
}

/** The engine that reads what the one in use could not, its voice or what is wrong, and where to set an unset voice. */
function fallbackText(facts: EngineFacts): string {
  const line = engineLine(facts)
  if (facts.check !== "unset" || facts.engine.voices === undefined) return line
  return `${line}（/config の「TTS: ${ENGINE_TITLES[facts.name]} の声」）`
}

/** The widest a value may be and still have its command lined up after it. */
const VALUE_WIDTH = 44

/** Rows in three columns as a terminal draws them: the labels, the values, and the commands lined up past the values. */
export function statusRows(rows: readonly StatusRow[]): string {
  const labelWidth = Math.max(...rows.map(row => displayWidth(row.label)))
  const commanded = rows.filter(row => row.command !== undefined).map(row => displayWidth(row.value))
  const valueWidth = Math.min(VALUE_WIDTH, Math.max(0, ...commanded))
  return rows
    .map(({ label, value, command }) => {
      const head = `${label}${pad(label, labelWidth)}  ${value}`
      return command === undefined ? head : `${head}${pad(value, valueWidth)}  ${command}`
    })
    .join("\n")
}

function pad(text: string, width: number): string {
  return " ".repeat(Math.max(0, width - displayWidth(text)))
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
