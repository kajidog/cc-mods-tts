import type { PickerOption } from "../types"

/** A name as it is compared: without its spaces, whatever the case or the width of its letters. */
function fold(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, "")
}

/**
 * The voices `text` stands for, as `/tts voice` takes it: the one with that id or that whole name,
 * else every voice whose name holds each of its words.
 */
export function findVoices(voices: readonly PickerOption[], text: string): PickerOption[] {
  const id = text.normalize("NFKC").trim()
  const exact = voices.find(voice => voice.value === id) ?? voices.find(voice => fold(voice.label ?? voice.value) === fold(text))
  if (exact !== undefined) return [exact]
  const words = text.split(/\s+/).map(fold).filter(Boolean)
  if (words.length === 0) return []
  return voices.filter(voice => {
    const name = fold(voice.label ?? voice.value)
    return words.every(word => name.includes(word))
  })
}
