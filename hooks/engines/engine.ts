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

/** What keeps an engine from reading, and what to do about it: a line each, read after the engine's name and an arrow. */
export type Trouble = readonly [what: string, fix: string]

/** Thrown by a synthesis whose engine misses a setting it needs. */
export class NotSetUp extends Error {
  constructor([what]: Trouble) {
    super(what)
  }
}

export type LoadedEngine = {
  /** The voice in use, as published for other mods to show (`EngineState`). */
  voice: string
  /** Where it runs (a URL, a command), as `/tts` shows it. */
  location: string
  /** Its trouble while a setting it needs is missing (`unset`), and while it does not answer (`down`). */
  trouble: { unset: Trouble; down: Trouble }
  /** Set where the `speed` setting changes nothing. */
  isSpeedIgnored?: true
  /** What to know before hearing it for the first time, as `/tts test` says it. */
  note?: string
  /** A command that exits 0 when the engine answers; absent while it is not set up. */
  probe?: string[]
  /**
   * What the engine's audio of a text depends on beside the text, read in `voice` as `synthesis` takes
   * it: two clips of one text under the same sound are heard the same. A fixed phrase's clip is kept
   * between sessions under it, so a setting that changes the sound is in it.
   */
  sound: (voice?: string) => string
  /**
   * The commands that write `text`, spoken, to the wav file `out`. Audio is
   * binary and the plugin environment reads text only, so requests go through
   * curl. Throws `NotSetUp` when a setting it needs is unset. `voice`, a `/tts voice` id,
   * reads it in that voice in place of the one set (a model's, `voices.byModel`).
   */
  synthesis: (text: string, out: string, voice?: string) => Step[]
  /**
   * The commands whose last writes `text`, spoken, to stdout as WAV while it is synthesized, so it
   * plays as it comes; absent for an engine that cannot. Where the engine answers anything but a
   * WAV (an older version without the endpoint), the mod reads with `synthesis` instead.
   */
  stream?: (text: string, voice?: string) => Step[]
  /**
   * How the engine says it reads a text, where it can: the URL a POST asks it at (VOICEVOX's audio
   * query), and the reading in katakana its answer gives. `/tts dict` shows it beside each word.
   */
  reading?: {
    url: (text: string, voice?: string) => string
    parse: (body: string) => string | undefined
  }
  /** What `/tts voice` lists and sets; absent for an engine without voices. */
  voices?: {
    url: string
    /** The voices in the listing's body. */
    parse: (body: string) => PickerOption[]
    /** What `/config` calls the setting the voice in use is kept in. */
    title: string
    /** The `value` of the voice in use; empty while none is chosen. */
    current: string
    /** How a voice is called where its listing, which has its name, cannot be fetched. */
    nameless: (id: string) => string
    /** Whether `text` could be a voice's id, taken as one where the listing cannot say. */
    isId: (text: string) => boolean
    /** The `/config` key and value that select voice `id`. */
    select: (id: string) => { key: string; value: string | number }
    /** The voice each model is read with, from the engine's own per-model setting. */
    byModel: ModelVoices
    /** The `/config` key and value that save `voices` as the voices by model. */
    selectByModel: (voices: ModelVoices) => { key: string; value: string }
  }
}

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
