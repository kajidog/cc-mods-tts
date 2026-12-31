import type { ConfigDescribeResult } from "claude-code"

import type { TtsConfig } from "./config"
import type { EngineName } from "./engines"
import type { Pin } from "./pins"

/**
 * The rows that differ by directory: `engine` is the only one to read the row; `elsewhere`, what the
 * row is called where a pin overrides it, as the value beside it is the other directories'.
 */
const ENGINE_ROWS: Record<string, { engine?: EngineName; elsewhere?: string }> = {
  "tts.engine": { elsewhere: "他フォルダのエンジン" },
  "tts.voicevoxUrl": { engine: "voicevox" },
  "tts.voicevoxSpeaker": { engine: "voicevox", elsewhere: "他フォルダの VOICEVOX の声" },
  "tts.voicevoxModelSpeakers": { engine: "voicevox" },
  "tts.irodoriUrl": { engine: "irodori" },
  "tts.irodoriVoice": { engine: "irodori", elsewhere: "他フォルダの Irodori の声" },
  "tts.irodoriModelVoices": { engine: "irodori" },
  "tts.command": { engine: "command" },
}

/** What of the settings the rows are drawn by: the engines as set for every directory, and the pin in effect in this one. */
export type RowsView = { set: Pick<TtsConfig, "engine" | "fallback">; pin: Pin | undefined }

/**
 * A `/config` row as this directory has it: one of an engine not in use is left out, and one a pin
 * overrides is named as the other directories'. The description in plugin.json says why: an opened row
 * shows that one, whatever is answered here.
 */
export function describeRow(key: string, row: ConfigDescribeResult, { set, pin }: RowsView): ConfigDescribeResult {
  const { engine, elsewhere } = ENGINE_ROWS[key] ?? {}
  if (engine !== undefined && ![set.engine, set.fallback, pin?.engine].includes(engine)) return { ...row, isHidden: true }
  const isPinned = pin !== undefined && (engine === undefined || pin.voices[engine] !== undefined)
  return isPinned && elsewhere !== undefined ? { ...row, label: elsewhere } : row
}
