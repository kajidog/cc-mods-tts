import type { PluginOptions } from "claude-code"

import type { PickerOption } from "../../types"

import type { ModelVoices } from "../model-voices"

/**
 * One command of a synthesis: its stdin is fixed, or made from the previous
 * command's stdout (VOICEVOX's audio query feeds its synthesis).
 */
export type Step = {
  argv: string[]
  stdin?: string | ((previousStdout: string) => string)
}

/**
 * A TTS engine. Adding one: a file in this folder, its entry in `index.ts`,
 * and its name and settings in plugin.json's `userConfig`.
 */
export type Engine = {
  /** Reads this engine's settings, its own `userConfig` keys and the shared `speed`. */
  load: (options: PluginOptions, isWindows?: boolean) => LoadedEngine
}

export type LoadedEngine = {
  /** The voice in use, as `/tts` shows it. */
  voice: string
  /** Where it runs (a URL, a command), as `/tts engine` shows it. */
  location: string
  /** A command that exits 0 when the engine answers; absent while it is not set up. */
  probe?: string[]
  /**
   * The commands that write `text`, spoken, to the wav file `out`. Audio is
   * binary and the plugin environment reads text only, so requests go through
   * curl. Throws when a setting it needs is unset. `voice`, a `/tts voice` id,
   * reads it in that voice in place of the one set (a model's, `voices.byModel`).
   */
  synthesis: (text: string, out: string, voice?: string) => Step[]
  /**
   * The commands whose last writes `text`, spoken, to stdout as WAV while it is synthesized, so it
   * plays as it comes; absent for an engine that cannot. Where the engine answers anything but a
   * WAV (an older version without the endpoint), the mod reads with `synthesis` instead.
   */
  stream?: (text: string, voice?: string) => Step[]
  /** What `/tts voice` lists and sets; absent for an engine without voices. */
  voices?: {
    url: string
    /** The voices in the listing's body. */
    parse: (body: string) => PickerOption[]
    /** The `value` of the voice in use. */
    current: string
    /** The `/config` key and value that select voice `id`. */
    select: (id: string) => { key: string; value: string | number }
    /** The voice each model is read with, from the engine's own per-model setting. */
    byModel: ModelVoices
    /** The `/config` key and value that save `voices` as the voices by model. */
    selectByModel: (voices: ModelVoices) => { key: string; value: string }
  }
}

/** What a synthesis throws for a setting it needs that is unset: the engine is "unset", not "down". */
export class UnsetError extends Error {}

/** GETs `url` within a few seconds, failing on an error status. */
export function curlProbe(url: string): string[] {
  return ["curl", "-sS", "--fail", "-m", "3", url]
}

/** POSTs stdin as JSON; with `out`, the response body goes to that file. */
export function curlPost(url: string, out?: string): string[] {
  const argv = ["curl", "-sS", "--fail-with-body", "-X", "POST", url, "-H", "Content-Type: application/json"]
  return out === undefined ? argv : [...argv, "--data-binary", "@-", "-o", out]
}

export function trimSlash(url: string): string {
  return url.replace(/\/+$/, "")
}
