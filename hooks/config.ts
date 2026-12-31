import type { PluginOptions } from "claude-code"

import { type EngineName, ENGINES } from "./engines"

/** stream: every sentence as it streams. final: the turn's answer once it ends. notify: short notices alone. */
export type ReadMode = "stream" | "final" | "notify"

/** The lines said as notices, each a `/config` row; an empty one stays silent. */
export type Notices = {
  done: string
  error: string
  refusal: string
  question: string
  /** `{n}` is the number of questions. */
  questions: string
  plan: string
  command: string
  tool: string
  /** Said as Claude Code waits on the person for something no dialog notice above covers (`session.state`). */
  sandbox: string
  teammate: string
  goal: string
  input: string
  cut: string
  code: string
  table: string
  /** Joined to the first sentence of a block quote. */
  quote: string
}

const NOTICE_OPTIONS: Record<keyof Notices, string> = {
  done: "noticeDone",
  error: "noticeError",
  refusal: "noticeRefusal",
  question: "noticeQuestion",
  questions: "noticeQuestions",
  plan: "noticePlan",
  command: "noticeCommand",
  tool: "noticeTool",
  sandbox: "noticeSandbox",
  teammate: "noticeTeammate",
  goal: "noticeGoal",
  input: "noticeInput",
  cut: "noticeCut",
  code: "noticeCode",
  table: "noticeTable",
  quote: "noticeQuote",
}

/** The settings every engine shares; each engine reads its own in `load`. */
export type TtsConfig = {
  isEnabled: boolean
  mode: ReadMode
  engine: EngineName
  /** The engine tried when `engine` fails a sentence; undefined for none. */
  fallback: EngineName | undefined
  player: string
  volume: number
  maxCharsPerTurn: number
  /** Take turns with other sessions on the floor; false plays at once, over them. */
  sharePlayback: boolean
  /** Seconds text before a tool call waits for another session to finish; 0: no limit. */
  maxWaitSeconds: number
  interruptOnPrompt: boolean
  /** Esc at the prompt stops the reading while Claude is not working. */
  stopOnEscape: boolean
  /** Place a row under each answer whose button reads it again. */
  replayButton: boolean
  /** Added to the system prompt while replies are read; empty: nothing. */
  modelPrompt: string
  /** Ask for a summary line on long answers, and read only it where an answer has one. */
  summary: boolean
  notices: Notices
}

export function toConfig(options: PluginOptions): TtsConfig {
  const engine = String(options.engine)
  const fallback = String(options.fallback)
  return {
    isEnabled: options.enabled !== false,
    mode: options.mode as ReadMode,
    engine: engine in ENGINES ? (engine as EngineName) : "voicevox",
    fallback: fallback in ENGINES && fallback !== engine ? (fallback as EngineName) : undefined,
    player: String(options.player),
    volume: Number(options.volume),
    maxCharsPerTurn: Number(options.maxCharsPerTurn),
    sharePlayback: options.sharePlayback !== false,
    maxWaitSeconds: Math.max(0, Number(options.maxWaitSeconds ?? 60) || 0),
    interruptOnPrompt: options.interruptOnPrompt === true,
    stopOnEscape: options.stopOnEscape !== false,
    replayButton: options.replayButton !== false,
    modelPrompt: String(options.modelPrompt ?? "").trim(),
    summary: options.summary === true,
    notices: Object.fromEntries(
      Object.entries(NOTICE_OPTIONS).map(([notice, option]) => [notice, String(options[option] ?? "").trim()]),
    ) as Notices,
  }
}

/** Each engine's own settings: `/config` shows them while the engine reads or stands by. */
export const ENGINE_SETTINGS: Record<EngineName, readonly string[]> = {
  voicevox: ["voicevoxUrl", "voicevoxSpeaker", "voicevoxModelSpeakers"],
  irodori: ["irodoriUrl", "irodoriVoice", "irodoriModelVoices"],
  command: ["command"],
}
/** Said only in notify mode. */
const NOTIFY_SETTINGS = ["noticeDone", "noticeError", "noticeRefusal"]
/** What shapes a streamed or final answer, which notify mode reads none of. */
const ANSWER_SETTINGS = ["summary", "modelPrompt", "maxCharsPerTurn", "noticeCut"]

/**
 * The settings that change nothing as `config` stands, with `pinned`, a directory's pin laid over it:
 * the settings of an engine neither reads or stands by with, the notices or answer settings of
 * another mode, and the wait for other sessions while playback is not shared.
 */
export function inertSettings(config: TtsConfig, pinned: TtsConfig = config): string[] {
  const inUse = new Set([config, pinned].flatMap(each => [each.engine, ...(each.fallback === undefined ? [] : [each.fallback])]))
  const { mode, sharePlayback } = config
  return [
    ...(Object.entries(ENGINE_SETTINGS) as [EngineName, readonly string[]][]).flatMap(([name, settings]) => (inUse.has(name) ? [] : settings)),
    ...(mode === "notify" ? ANSWER_SETTINGS : NOTIFY_SETTINGS),
    ...(sharePlayback ? [] : ["maxWaitSeconds"]),
  ]
}
