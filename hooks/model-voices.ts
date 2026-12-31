/**
 * Voices by model, as an engine's per-model setting keeps them: a name the model's id contains
 * (`opus` for `claude-opus-5-5`), and the voice id it is read with, as `/tts voice` takes it.
 */
export type ModelVoices = Record<string, string>

/** The names `/tts model` offers without being given one: Claude's model families. */
export const MODEL_FAMILIES = ["fable", "opus", "sonnet", "haiku"] as const

/** Reads `opus=3, sonnet=8` as voices by model; an entry without a name or a voice is dropped. */
export function parseModelVoices(text: string): ModelVoices {
  const voices: ModelVoices = {}
  for (const entry of text.split(/[,\n]/)) {
    const at = entry.indexOf("=")
    if (at < 0) continue
    const name = toModelName(entry.slice(0, at))
    const voice = entry.slice(at + 1).trim()
    if (name !== "" && voice !== "") voices[name] = voice
  }
  return voices
}

/** Writes voices by model as `/config` keeps them, the way `parseModelVoices` reads them. */
export function formatModelVoices(voices: ModelVoices): string {
  return Object.entries(voices)
    .map(([name, voice]) => `${name}=${voice}`)
    .join(", ")
}

/** A model name as it is matched: trimmed and in lower case. */
export function toModelName(name: string): string {
  return name.trim().toLowerCase()
}

/** Which of `names` stands for `model`: the longest its id contains, whatever the case. */
export function modelNameOf(names: Iterable<string>, model: string | undefined): string | undefined {
  if (model === undefined) return undefined
  const id = model.toLowerCase()
  let matched: string | undefined
  for (const name of names) {
    if (id.includes(name) && name.length > (matched?.length ?? 0)) matched = name
  }
  return matched
}

/** The voice `model` is read with; undefined where no name matches it, and the engine's own voice reads it. */
export function voiceOfModel(voices: ModelVoices, model: string | undefined): string | undefined {
  const name = modelNameOf(Object.keys(voices), model)
  return name === undefined ? undefined : voices[name]
}
