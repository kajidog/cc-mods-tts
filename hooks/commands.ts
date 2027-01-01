import type { PickerOption } from "../types"

import { twoColumns } from "./columns"
import { isModelName, type ModelVoices } from "./model-voices"
import { COMMON_VOICE, choicesOf, DEFAULT_VOICE } from "./settings"

/** What `/tts` takes first, and what it does: `/tts help` lists it, and the prompt box completes it. */
const COMMANDS: readonly { name: string; takes?: string; help: string }[] = [
  { name: "on", help: "返答を読み上げる" },
  { name: "off", help: "返答を読み上げない" },
  { name: "stop", help: "いまの読み上げを止める。次のターンからまた読む" },
  { name: "replay", takes: "[select]", help: "直前の回答を全文読み直す。select で発言を選ぶ" },
  { name: "voice", takes: "[モデル] [声]", help: "声を変える。opus などを付けるとそのモデルだけ" },
  { name: "speed", takes: "[倍率]", help: "読む速さを変える" },
  { name: "volume", takes: "[倍率]", help: "音量を変える" },
  { name: "mode", takes: "[名前]", help: "読むものを変える（全部、最後の回答、通知だけ）" },
  { name: "summary", takes: "[on|off]", help: "長い回答は要約だけ読む" },
  { name: "engine", takes: "[名前]", help: "音声エンジンを変える。どれが使えるかも分かる" },
  { name: "pin", help: "いまのエンジンと声を、このフォルダに固定する" },
  { name: "unpin", help: "固定をやめて、ほかのフォルダと同じ声に戻す" },
  { name: "test", takes: "[文]", help: "試しに読んで、鳴るか確かめる" },
  { name: "dict", takes: "[言葉] [読み]", help: "読み方を辞書に登録する。言葉なしで一覧から" },
  { name: "fix", help: "この会話の読み間違いを AI に探させる" },
  { name: "cache", takes: "[clear]", help: "保存した通知の音声の数。clear で消して作り直す" },
  { name: "config", help: "すべての設定を開く" },
  { name: "help", help: "この一覧" },
]

export const DESCRIPTION = "返答の読み上げ。引数なしで状態と設定を表示"
/** The hint is cut at the terminal's edge, so it names the most used; the rest are completed as they are typed. */
export const ARGUMENT_HINT = "[on|off|stop|replay|voice|speed|mode|…|help]"

export const HELP = [
  "コマンドの一覧（[ ] は省けます。声や速さは、省くと一覧から選べます）",
  ...twoColumns([
    ["/tts", "いまの状態と、主な設定"],
    ...COMMANDS.map(({ name, takes, help }) => [`/tts ${name}${takes === undefined ? "" : ` ${takes}`}`, help] as const),
  ]),
].join("\n")

/** One row the prompt box offers: `text` is written over the word being typed. */
export type Suggestion = { text: string; label?: string; description?: string }

/** What the completion goes by: the values now, the engines and models to name, the voices listed so far, and the dictionary's words. */
export type Known = {
  currentValue: (setting: "mode" | "summary" | "speed" | "volume" | "engine") => string
  engines: readonly PickerOption[]
  voices: readonly PickerOption[]
  voice: string | undefined
  byModel: ModelVoices
  models: readonly string[]
  model: string | undefined
  words: readonly { word: string; reading: string }[]
}

/** The rows to offer for `word`, being typed after `before` ("/tts", "/tts voice", ...). */
export function complete(before: string, word: string, known: Known): Suggestion[] {
  const [, command, ...given] = before.trim().split(/\s+/)
  if (command === undefined) return matching(COMMANDS.map(({ name, help }) => ({ text: name, description: help })), word)
  if (command === "voice" || command === "model") return matching(voiceRows(command, given, known), word)
  if (given.length > 0) return []
  switch (command) {
    case "mode":
    case "summary": {
      const now = known.currentValue(command)
      return matching(mark(choicesOf(command, now).map(({ value, label }) => ({ text: value, description: label?.slice(value.length).trim() })), now), word)
    }
    case "speed":
    case "volume": {
      const now = known.currentValue(command)
      return matching(mark(choicesOf(command, now).map(({ value, label }) => ({ text: value, label })), now), word)
    }
    case "engine":
      return matching(mark(known.engines.map(({ value, label }) => ({ text: value, description: label })), known.currentValue("engine")), word)
    case "replay":
      return matching([{ text: "select", description: "前の発言から選ぶ" }], word)
    case "cache":
      return matching([{ text: "clear", description: "保存した通知の音声を消して作り直す" }], word)
    // A word with a space is typed with `=`, which the completion does not write.
    case "dict":
      return matching(known.words.filter(entry => !/\s/.test(entry.word)).map(entry => ({ text: entry.word, description: entry.reading })), word)
    default:
      return []
  }
}

/** After `/tts voice`: the models to give a voice of their own, and the voices; after a model, its voices. */
function voiceRows(command: string, [model, ...others]: string[], known: Known): Suggestion[] {
  const voices = known.voices.map(({ value, label }): Suggestion => ({ text: value, label: label ?? value, description: label === undefined ? undefined : value }))
  if (model === undefined) {
    const models = known.models.map(name => ({ text: name, description: `${name} 専用の声を決める` }))
    return command === "model" ? models : [...models, ...mark(voices, known.voice)]
  }
  if (others.length > 0 || (command === "voice" && !isModelName(model, known.byModel, known.model))) return []
  const own = known.byModel[model.toLowerCase()]
  return [...(own === undefined ? [] : [{ text: DEFAULT_VOICE, description: `専用の声をやめて、${COMMON_VOICE}に戻す` }]), ...mark(voices, own)]
}

/** Says of the row for `current` that it is the one in use. */
function mark(rows: Suggestion[], current: string | undefined): Suggestion[] {
  return rows.map(row => (row.text === current ? { ...row, description: [row.description, "← いま"].filter(Boolean).join("  ") } : row))
}

/** The rows whose text `word` begins, whose name holds it, or, for Japanese, whose help does: 声 finds voice. */
function matching(rows: readonly Suggestion[], word: string): Suggestion[] {
  const typed = word.normalize("NFKC").toLowerCase()
  const isJapanese = /[^\x20-\x7e]/.test(typed)
  return rows.filter(({ text, label, description }) =>
    text.toLowerCase().startsWith(typed) || label?.normalize("NFKC").toLowerCase().includes(typed) || (isJapanese && description?.includes(typed)),
  )
}
