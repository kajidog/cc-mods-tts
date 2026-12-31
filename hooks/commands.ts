import type { PromptAutocompleteSuggestion } from "claude-code"

import type { PickerOption } from "../types"

import type { ReadMode } from "./config"
import { DEFAULT_VOICE, MODE_SUMMARIES, MODES, SPEEDS, VOLUMES } from "./settings"
import { table } from "./status"

/**
 * One `/tts` subcommand: what the completion says of it, and the line `/tts help` gives it, `usage` and
 * `help` (its summary where none); a subcommand without `usage` is told on another's line.
 */
export type Subcommand = { name: string; summary: string; usage?: string; help?: string }

export const SUBCOMMANDS: readonly Subcommand[] = [
  { name: "on", summary: "読み上げる", usage: "on | off", help: "読み上げる・読み上げない" },
  { name: "off", summary: "読み上げない" },
  { name: "stop", summary: "読んでいるものを止め、このターンの残りも読まない", usage: "stop" },
  { name: "replay", summary: "最後の回答を最初から全部読み直す", usage: "replay [select]", help: "最後の回答を最初から全部読み直す。select で最近のブロックから選ぶ" },
  { name: "test", summary: "テストの文を読む（文を付けるとその文）", usage: "test [文]" },
  { name: "mode", summary: "読むもの（stream・final・notify）", usage: "mode [stream|final|notify]", help: "読むもの" },
  { name: "summary", summary: "長い回答は、1行目の要約だけ読む", usage: "summary [on|off]" },
  { name: "voice", summary: "声を選ぶ", usage: "voice [id]" },
  { name: "model", summary: "モデルごとの声（どのモデルが話しているか声で分かる）", usage: "model [名前] [id|off]", help: "モデルごとの声。off で既定の声に戻す" },
  { name: "speed", summary: "速さ（1 が等倍）", usage: "speed [n]", help: "速さ（0.1〜4。1 が等倍）" },
  { name: "volume", summary: "音量（1 が等倍）", usage: "volume [n]", help: "音量（0〜4。1 が等倍）" },
  { name: "engine", summary: "エンジンを、応答するか確かめて選ぶ", usage: "engine [名前]" },
  { name: "pin", summary: "このディレクトリのエンジンと声を固定する", usage: "pin | unpin", help: "このディレクトリのエンジンと声を固定する・固定をやめる" },
  { name: "unpin", summary: "このディレクトリの固定をやめる" },
  { name: "config", summary: "すべての設定と今の値", usage: "config" },
  { name: "help", summary: "コマンドの一覧", usage: "help" },
]

/** What `/tts help` shows. */
export const HELP = [
  "/tts だけで、今の状態と変え方の案内を出します。値を付けないと、選ぶペインを開くか今の値を出します。",
  ...table([
    ["/tts", "今の状態と、変え方の案内"],
    ...SUBCOMMANDS.flatMap(({ usage, summary, help }) => (usage === undefined ? [] : [[`/tts ${usage}`, help ?? summary] as const])),
  ]),
].join("\n")

/** Drawn dim after `/tts` in the typeahead: the subcommands used most; the completion offers the rest. */
export const ARGUMENT_HINT = "[stop|replay|mode|voice|speed|volume|…|help]"

/**
 * The words typed after `/tts` before the token at `start`, which a suggestion replaces;
 * undefined where the prompt is no `/tts` command, or the token is the command itself.
 */
export function ttsArguments(text: string, start: number): string[] | undefined {
  const match = /^\s*\/tts\s+((?:\S+\s+)*)$/.exec(text.slice(0, start))
  if (match === null) return undefined
  return (match[1] ?? "").split(/\s+/).filter(Boolean)
}

/** What the completion knows of the settings in effect; `voices` lists the engine's voices, fetched once asked. */
export type CompletionFacts = {
  mode: ReadMode
  summary: boolean
  engine: string
  engines: readonly { name: string; location: string }[]
  speed: string
  volume: string
  /** The engine's voice in use; undefined for an engine without voices. */
  voice: string | undefined
  voices: () => Promise<readonly PickerOption[]>
  /** The names `/tts model` takes, with the voice each reads with where it has one. */
  models: readonly string[]
  modelVoices: Readonly<Record<string, string>>
}

/** How many rows the completion adds at most: a long voice list is narrowed by typing. */
const MAX_SUGGESTIONS = 30
const NOW = "（今）"

/** The rows the typeahead adds for `token`, the word after the `args` of `/tts`. */
export async function completeTts(args: readonly string[], token: string, facts: CompletionFacts): Promise<PromptAutocompleteSuggestion[]> {
  const typed = token.toLowerCase()
  const fits = (value: string) => value.toLowerCase().startsWith(typed)
  const rows = (choices: readonly { value: string; description: string; isNow?: boolean }[]) =>
    choices
      .filter(choice => fits(choice.value))
      .slice(0, MAX_SUGGESTIONS)
      .map(({ value, description, isNow }) => ({ text: value, description: isNow ? `${description}${NOW}` : description }))
  // A voice is found by its id's start or any part of its name: `ずんだ` finds ずんだもん's styles.
  const voiceRows = (voices: readonly PickerOption[], current: string | undefined) =>
    voices
      .filter(voice => fits(voice.value) || (typed !== "" && (voice.label ?? "").toLowerCase().includes(typed)))
      .slice(0, MAX_SUGGESTIONS)
      .map(({ value, label }) => ({ text: value, label: label === undefined ? value : `${value}  ${label}`, description: value === current ? NOW : "" }))
  const scale = (values: readonly string[], current: string) =>
    rows(
      [...new Set([...values, current])]
        .sort((a, b) => Number(a) - Number(b))
        .map(value => ({ value, description: `× ${value}`, isNow: value === current })),
    )

  const [action, ...rest] = args
  if (action === undefined) return rows(SUBCOMMANDS.map(({ name, summary }) => ({ value: name, description: summary })))
  if (rest.length === 0) {
    switch (action) {
      case "mode":
        return rows(MODES.map(mode => ({ value: mode, description: MODE_SUMMARIES[mode], isNow: mode === facts.mode })))
      case "summary":
        return rows([
          { value: "on", description: "長い回答は要約だけ読む", isNow: facts.summary },
          { value: "off", description: "回答を全部読む", isNow: !facts.summary },
        ])
      case "engine":
        return rows(facts.engines.map(({ name, location }) => ({ value: name, description: location, isNow: name === facts.engine })))
      case "speed":
        return scale(SPEEDS, facts.speed)
      case "volume":
        return scale(VOLUMES, facts.volume)
      case "replay":
        return rows([{ value: "select", description: "最近のブロックから選んで読み直す" }])
      case "voice":
        return facts.voice === undefined ? [] : voiceRows(await facts.voices(), facts.voice)
      case "model":
        return rows(facts.models.map(name => ({ value: name, description: facts.modelVoices[name] === undefined ? "既定の声" : `声 ${facts.modelVoices[name]}` })))
    }
    return []
  }
  if (action === "model" && rest.length === 1 && facts.voice !== undefined) {
    const own = facts.modelVoices[rest[0]!.toLowerCase()]
    const reset = own === undefined ? [] : [{ value: DEFAULT_VOICE, label: "既定の声に戻す" }]
    return voiceRows([...reset, ...(await facts.voices())], own)
  }
  return []
}
