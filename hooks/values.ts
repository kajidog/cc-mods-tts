import { parseModelVoices } from "./model-voices"

const URL_KEYS = new Set(["voicevoxUrl", "irodoriUrl"])

/**
 * What the setting `key` takes instead of `value`, which would leave the mod unable to read;
 * undefined for a value it takes. plugin.json's `min` and `max` cannot say it: a value stored
 * before they were added would keep the whole mod from loading.
 */
export function refusalOf(key: string, value: unknown): string | undefined {
  const number = typeof value === "number" ? value : Number.NaN
  const text = typeof value === "string" ? value.trim() : ""
  switch (key) {
    case "speed":
    case "volume":
      return number > 0 && number <= 4 ? undefined : "0 より大きく 4 までの数にしてください（1 が等倍）"
    case "maxCharsPerTurn":
      return Number.isInteger(number) && number >= 0 ? undefined : "0 以上の整数にしてください（0 なら全部読みます）"
    case "maxWaitSeconds":
      return number >= 0 ? undefined : "0 以上の秒数にしてください（0 なら上限なし）"
    case "voicevoxSpeaker":
      return Number.isInteger(number) && number >= 0 ? undefined : "声の番号（0 以上の整数）にしてください。/tts voice なら名前で選べます"
    case "voicevoxModelSpeakers":
    case "irodoriModelVoices": {
      const isVoice = key === "voicevoxModelSpeakers" ? (voice: string) => /^\d+$/.test(voice) : () => true
      return isModelVoices(text, isVoice) ? undefined : `モデル=声 を , で区切ってください（例: ${key === "voicevoxModelSpeakers" ? "opus=3, sonnet=2" : "opus=sample, sonnet=narrator"}）`
    }
    case "command":
      return text === "" || text.includes("{out}") ? undefined : "書き出す wav のパスになる {out} を入れてください"
    default:
      return URL_KEYS.has(key) && !/^https?:\/\/[^\s/]/.test(text) ? "http:// か https:// で始まる URL にしてください" : undefined
  }
}

/** Whether every entry of `text` is read as a model's voice, none dropped as broken. */
function isModelVoices(text: string, isVoice: (voice: string) => boolean): boolean {
  const entries = text.split(/[,\n]/).filter(entry => entry.trim() !== "")
  return entries.every(entry => {
    const voices = Object.values(parseModelVoices(entry))
    return voices.length === 1 && voices.every(isVoice)
  })
}
