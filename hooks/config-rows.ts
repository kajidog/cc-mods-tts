import type { ConfigDescribeResult } from "claude-code"

import type { TtsConfig } from "./config"
import type { EngineName } from "./engines"
import type { Pin } from "./pins"

/** The rows one engine alone reads, and the one among them its voice is in, as a pin keeps it. */
const ENGINE_ROWS: Record<string, { engine: EngineName; isVoice?: true }> = {
  "tts.voicevoxUrl": { engine: "voicevox" },
  "tts.voicevoxSpeaker": { engine: "voicevox", isVoice: true },
  "tts.voicevoxModelSpeakers": { engine: "voicevox" },
  "tts.irodoriUrl": { engine: "irodori" },
  "tts.irodoriVoice": { engine: "irodori", isVoice: true },
  "tts.irodoriModelVoices": { engine: "irodori" },
  "tts.command": { engine: "command" },
}

/** What of the settings the rows are drawn by: the engines as set for every directory, and the pin in effect in this one. */
export type RowsView = { set: Pick<TtsConfig, "engine" | "fallback">; pin: Pin | undefined }

/**
 * A `/config` row as this directory has it: one of an engine not in use is left out, and one a pin
 * overrides here says in its name that the value beside it is the other directories'. What that means
 * is in the descriptions in plugin.json, which are what an opened row shows, whatever is answered here.
 */
export function describeRow(key: string, row: ConfigDescribeResult, { set, pin }: RowsView): ConfigDescribeResult {
  const of = ENGINE_ROWS[key]
  if (of !== undefined && ![set.engine, set.fallback, pin?.engine].includes(of.engine)) return { ...row, isHidden: true }
  const isPinned = pin !== undefined && (key === "tts.engine" || (of?.isVoice === true && pin.voices[of.engine] !== undefined))
  return isPinned ? { ...row, label: `${row.label.replace(/（.*）$/, "")}（ここ以外）` } : row
}
