/**
 * Voices by model, as an engine's per-model setting keeps them: a name the model's id contains
 * (`opus` for `claude-opus-5-5`), and the voice id it is read with, as `/tts voice` takes it.
 */
export type ModelVoices = Record<string, string>

/** The names `/tts voice` offers a voice of their own without being given one: Claude's model families. */
export const MODEL_FAMILIES = ["fable", "opus", "sonnet", "haiku"] as const

/** A family's name, alone or with a version: `opus`, `opus-5-5`, `claude-opus-5-5[1m]`. A voice may be called `opus-calm`. */
const FAMILY_NAME = new RegExp(`^(claude-)?(${MODEL_FAMILIES.join("|")})(-\\d[\\w.[\\]-]*)?$`)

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

/** Whether `word`, first after `/tts voice`, names models, not a voice: a family, the model in use, or a name given a voice before. */
export function isModelName(word: string, voices: ModelVoices, model: string | undefined): boolean {
  const name = toModelName(word)
  return FAMILY_NAME.test(name) || name === model?.toLowerCase() || Object.keys(voices).includes(name)
}

/** The names to offer a voice of their own: the families, the ones given a voice, and the model in use where none stands for it. */
export function modelNames(voices: ModelVoices, model: string | undefined): string[] {
  const names = [...new Set([...MODEL_FAMILIES, ...Object.keys(voices)])]
  if (model === undefined || modelNameOf(names, model) !== undefined || isUnwritable(toModelName(model))) return names
  return [...names, toModelName(model)]
}

/** Whether voices by model cannot hold `name`: `=` and `,` separate their entries. */
export function isUnwritable(name: string): boolean {
  return name === "" || /[=,]/.test(name)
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
