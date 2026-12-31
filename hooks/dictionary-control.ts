import { atom, read, update } from "claude-code"
import type { CommandRunResult, EngineInterface } from "claude-code"

import type { DictionaryRow, DictionaryScope, DictionaryView, Proposal } from "../types"

import { cellsOf, noted, padCells, shorten } from "./columns"
import { reply } from "./control"
import { type Candidate, candidatesIn, keyOf, type Word } from "./dictionary"
import { type LoadedDictionary, noteRejected, readingsOf, readRejected, writeWords } from "./dictionary-files"
import type { LoadedEngine } from "./engines"
import { toSentences } from "./speech-text"
import { shortPath } from "./status"

// What `/tts dict` and `/tts fix` do: list the words read lately with how they are read, save a reading,
// and have a model find the words read wrong. The pane they open is drawn in register.tsx.

export const DICTIONARY_PANE = "tts-dictionary"
const pane = atom({ plugin: "tts", key: "dictionary" } as const, null as DictionaryView | null)
const unseen = atom({ plugin: "tts", key: "dictionaryFound" } as const, null as (DictionaryView & { kind: "review" }) | null)

/** The rows of the lists that do something other than pick a word. */
export const FIX_ROW = "tts:fix"
export const SCOPE_ROW = "tts:scope"
export const SAVE_ROW = "tts:save"
/** The value of a word's row is its index after this. */
export const WORD_ROW = "w:"
export const PROPOSAL_ROW = "p:"

/** Words not yet in the dictionary the list holds at most: a Select takes 64, the other rows among them. */
const MAX_WORDS = 40
/** Words of the dictionary read lately that the list shows after them. */
const MAX_DICTIONARY_WORDS = 15
/** Words the model is asked about at once, the newest. */
const MAX_FIX_WORDS = 60
/** How much of the sentence a word was read in goes with it to the model. */
const CONTEXT_CELLS = 120
/** How long the model may take to answer. */
const FIX_TIMEOUT_MS = 90_000
/**
 * The rows the pane opens in while the model looks: an open pane keeps its size when opened again, so
 * this is the size its proposals are shown in, a longer list scrolling.
 */
const FIX_PANE_ROWS = 14

/** What the dictionary commands go by: the dictionary now, the engine reading, and what was read lately. */
export type Lexicon = {
  /** Reads the files again, as another session or an editor may have changed them; answers what they hold now. */
  reload: () => Promise<LoadedDictionary>
  engine: LoadedEngine
  engineName: string
  /** The voice the engine reads with now, which it is asked readings in. */
  voice: string | undefined
  /** The sentences read lately, as the engine was sent them, oldest first. */
  heard: readonly string[]
  /** The dictionary's words read lately, oldest first. */
  readWords: readonly Word[]
  /** Says `text` as a reply's text is read, the dictionary's words included, once what is being said stops. */
  say: (text: string) => Promise<void>
  /** Says `text` as it is, once what is being said stops. */
  sayAsIs: (text: string) => Promise<void>
  home: string | undefined
  /** The model that looks for words read wrong, as `$.model.complete` takes it. */
  fixModel: string
  /**
   * The words the model found read right in this session, by key, for each engine they were read by
   * (`checkedBy`): they are not sent again while that engine reads.
   */
  checked: Map<string, Set<string>>
  /** Names a search for words read wrong, so that only the pane it opened takes its proposals. */
  nextSearch: () => number
}

/** The words found read right by the engine reading now; another engine, or the same at another URL, may not. */
function checkedBy(lexicon: Lexicon): Set<string> {
  const engine = `${lexicon.engineName} ${lexicon.engine.location}`
  const words = lexicon.checked.get(engine) ?? new Set<string>()
  lexicon.checked.set(engine, words)
  return words
}

/** How replies call a dictionary file. */
function scopeName(scope: DictionaryScope, isRepo: boolean): string {
  return scope === "user" ? "全フォルダ共通" : isRepo ? "このリポジトリだけ" : "このフォルダだけ"
}

/** The command that reads `word` as `reading`: with `=` where the word has a space. */
function commandFor(word: string, reading: string): string {
  return /\s/.test(word) ? `/tts dict ${word}=${reading}` : `/tts dict ${word} ${reading}`
}

const USAGE = "/tts dict 言葉 読み で登録、/tts dict 言葉 off で消す"

/** The files there are here, and the one a word goes to unless the person picks another. */
function baseOf(loaded: LoadedDictionary): Pick<DictionaryView, "scope" | "scopes" | "isRepo"> {
  const scopes = (["user", "repo"] as const).filter(scope => loaded.paths[scope] !== undefined)
  return { scope: scopes[0] ?? "user", scopes, isRepo: loaded.paths.isRepo }
}

/** The file a word typed in a command goes to: the one holding it already, else every directory's. */
function scopeFor(loaded: LoadedDictionary, word: string): DictionaryScope {
  const key = keyOf(word)
  const isHeld = (scope: DictionaryScope) => loaded.files[scope]?.entries.some(entry => keyOf(entry.word) === key) ?? false
  if (isHeld("repo") || loaded.paths.user === undefined) return "repo"
  return "user"
}

/** `/tts dict` and what follows it: the list where nothing does; else a word to show, save or remove. */
export async function dictionaryCommand($: EngineInterface, lexicon: Lexicon, args: string): Promise<CommandRunResult> {
  const given = args.trim()
  if (given === "") return openWords($, lexicon)
  // `=` parts a word with spaces from its reading: `/tts dict Claude Code=クロードコード`.
  const at = given.lastIndexOf("=")
  if (at >= 0) {
    const word = given.slice(0, at).trim()
    const reading = given.slice(at + 1).trim()
    if (word === "") return reply(noted("言葉がありません", USAGE))
    return reply(reading === "" ? await removeWord($, lexicon, word) : await saveWord($, lexicon, word, reading))
  }
  const [word = "", ...rest] = given.split(/\s+/)
  if (rest.length === 0) return reply(await showWord($, lexicon, word))
  // `/tts dict Claude Code クロードコード` would read Claude as "Code クロードコード": a space is typed with `=`.
  if (rest.length > 1) return reply(noted("保存しませんでした（読みに空白があります）", "空白を含む言葉や読みは = でつなぎます（例: /tts dict Claude Code=クロードコード）"))
  const [reading = ""] = rest
  return reply(reading === "off" ? await removeWord($, lexicon, word) : await saveWord($, lexicon, word, reading))
}

/** Saves `word` as read `reading`, in `scope` or the file a command saves it to, then says it. */
async function saveWord($: EngineInterface, lexicon: Lexicon, word: string, reading: string, scope?: DictionaryScope): Promise<string> {
  const loaded = await lexicon.reload()
  const target = scope ?? scopeFor(loaded, word)
  const path = loaded.paths[target]
  if (path === undefined) return "辞書のファイルを置く場所が分かりません（ホームフォルダが見つかりません）"
  let isChanged: boolean
  try {
    isChanged = await writeWords($, path, [{ word, reading }])
  } catch (error) {
    return `保存できませんでした: ${error instanceof Error ? error.message : String(error)}`
  }
  await Promise.all([lexicon.reload(), noteRejected($, [], [word])])
  await lexicon.say(word)
  const said = `${word} → ${reading}（${scopeName(target, loaded.paths.isRepo)}）`
  return noted(isChanged ? `辞書に登録しました: ${said}` : `もう登録しています: ${said}`, shortPath(path, lexicon.home))
}

/** Removes `word` from every file holding it, the entry that reads it where none is written as it is typed. */
async function removeWord($: EngineInterface, lexicon: Lexicon, word: string): Promise<string> {
  const loaded = await lexicon.reload()
  // `/tts dict claude off` removes the `Claude` that reads it where no `claude` is written.
  const written = (["repo", "user"] as const).some(scope => loaded.files[scope]?.entries.some(entry => keyOf(entry.word) === keyOf(word)))
    ? word
    : (loaded.dictionary.find(word)?.word ?? word)
  const scopes = (["user", "repo"] as const).filter(scope => loaded.files[scope]?.entries.some(entry => keyOf(entry.word) === keyOf(written)))
  if (scopes.length === 0) return noted(`${word} は辞書にありません`, USAGE)
  try {
    for (const scope of scopes) await writeWords($, loaded.paths[scope]!, [{ word: written, reading: undefined }])
  } catch (error) {
    return `消せませんでした: ${error instanceof Error ? error.message : String(error)}`
  }
  const now = await lexicon.reload()
  await lexicon.say(word)
  const still = now.dictionary.find(word)
  const names = scopes.map(scope => scopeName(scope, loaded.paths.isRepo)).join("・")
  return noted(`辞書から消しました: ${written}（${names}）`, ...(still === undefined ? [] : [`${still.word} の「${still.reading}」で読みます（${scopeName(still.scope, loaded.paths.isRepo)}）`]))
}

/** Says `word` and how it is read now: as the dictionary has it, or as the engine says. */
async function showWord($: EngineInterface, lexicon: Lexicon, word: string): Promise<string> {
  const loaded = await lexicon.reload()
  const found = loaded.dictionary.find(word)
  const [heard] = found === undefined ? await readingsOf($, lexicon.engine, lexicon.voice, [word]) : []
  await lexicon.say(word)
  if (found !== undefined) {
    return noted(`${word} → ${found.reading}（辞書・${scopeName(found.scope, loaded.paths.isRepo)}）`, `変えるには ${commandFor(word, "読み")}、消すには /tts dict ${word} off`)
  }
  const register = `登録するには ${commandFor(word, "読み")}`
  if (heard !== undefined) return noted(`${word} → ${heard}（${lexicon.engineName} の読み。辞書にはありません）`, register)
  const why = lexicon.engine.reading === undefined ? `${lexicon.engineName} は読みを教えないので、いま読んだ音で確かめてください` : `${lexicon.engineName} から読みを聞けませんでした`
  return noted(`${word} は辞書にありません`, why, register)
}

/** What the dictionary pane shows now. */
export async function readDictionaryPane($: EngineInterface): Promise<DictionaryView | null> {
  return read($, pane)
}

/** Shows `view` in the pane, drawn again where it is open. */
export async function showOnPane($: EngineInterface, view: DictionaryView): Promise<void> {
  await update($, pane, () => view)
}

/**
 * Opens the pane on `view`, in a size of its own or `rows`; false when the surface cannot place it.
 * A pane open already keeps its size: closed first, it opens in the size of its new view.
 */
export async function openPane($: EngineInterface, view: DictionaryView, rows?: number): Promise<boolean> {
  if (await isPaneOpen($)) await $.ui.close({ id: DICTIONARY_PANE })
  await update($, pane, () => view)
  // The title and the frame take four rows; a longer list scrolls.
  const opened = await $.ui.open({ id: DICTIONARY_PANE, title: "tts: 読みの辞書", focus: true, closeOnEscape: true, rows: rows ?? Math.min(paneLines(view) + 4, 22) })
  return opened.isPlaced
}

/** Whether the dictionary pane is open, drawn or waiting to be. */
async function isPaneOpen($: EngineInterface): Promise<boolean> {
  const open = await $.ui.panes().catch(() => [])
  return open.some(each => each.id === DICTIONARY_PANE)
}

/** How many lines the pane draws `view` in. */
function paneLines(view: DictionaryView): number {
  const note = view.note === undefined ? 0 : 1
  switch (view.kind) {
    case "words":
      return 1 + (view.last === undefined ? 0 : 2) + wordOptions(view).length + 1 + note
    case "review":
      return 1 + proposalOptions(view).length + 1 + note
    case "fixing":
      return 1 + note
  }
}

/** Opens the words of what was read lately, each with how it is read now. */
async function openWords($: EngineInterface, lexicon: Lexicon): Promise<CommandRunResult> {
  const loaded = await lexicon.reload()
  const view = await wordsView($, lexicon, loaded, baseOf(loaded))
  return (await openPane($, view)) ? {} : reply(viewText(view))
}

/**
 * The words of the sentences read lately, newest first: the ones the dictionary has not, Latin words
 * first, with how the engine reads them; then the dictionary's words read lately, with their reading.
 */
async function wordsView(
  $: EngineInterface,
  lexicon: Lexicon,
  loaded: LoadedDictionary,
  base: Pick<DictionaryView, "scope" | "scopes" | "isRepo">,
): Promise<DictionaryView> {
  const { dictionary } = loaded
  const words = candidatesIn(lexicon.heard).filter(candidate => dictionary.find(candidate.word) === undefined).slice(0, MAX_WORDS)
  const seen = new Set<string>()
  const newestFirst = [...lexicon.heard].reverse()
  const held = [...lexicon.readWords].reverse().flatMap((read): DictionaryRow[] => {
    const word = dictionary.find(read.word)
    if (word === undefined || seen.has(keyOf(word.word))) return []
    seen.add(keyOf(word.word))
    return [{ word: word.word, reading: word.reading, scope: word.scope, sentence: newestFirst.find(sentence => sentence.includes(word.reading)) ?? word.reading }]
  })
  const last = lexicon.heard.at(-1)
  const readings = await readingsOf($, lexicon.engine, lexicon.voice, [...(last === undefined ? [] : [last]), ...words.map(candidate => candidate.word)])
  const lastReading = last === undefined ? undefined : readings.shift()
  const rows = [...words.map((candidate, index) => ({ word: candidate.word, reading: readings[index], sentence: candidate.sentence })), ...held.slice(0, MAX_DICTIONARY_WORDS)]
  return {
    ...base,
    kind: "words",
    ...(last === undefined ? {} : { last: { text: last, reading: lastReading } }),
    rows,
    ...(last === undefined ? { note: "まだ何も読んでいません。読んだ文の言葉が、ここに並びます" } : {}),
  }
}

/** The rows of the words list: the model's search, where a word is saved, then the words. */
export function wordOptions(view: DictionaryView & { kind: "words" }): { value: string; label: string }[] {
  const width = Math.max(0, ...view.rows.map(row => cellsOf(row.word))) + 2
  return [
    { value: FIX_ROW, label: "AI に読み間違いを探させる（/tts fix）" },
    ...scopeOption(view),
    ...view.rows.map((row, index) => ({
      value: `${WORD_ROW}${index}`,
      label: padCells(row.word, width) + (row.reading ?? "") + (row.scope === undefined ? "" : `  辞書（${scopeName(row.scope, view.isRepo)}）`),
    })),
  ]
}

/** The row that switches where a word is saved, where there are two files to save to. */
function scopeOption(view: DictionaryView): { value: string; label: string }[] {
  if (view.scopes.length < 2) return []
  return [{ value: SCOPE_ROW, label: `保存先: ${scopeName(view.scope, view.isRepo)}（Enter で切り替え）` }]
}

/** `view` saving to the other file. */
export function switchScope(view: DictionaryView): DictionaryView {
  const scope = view.scopes.find(each => each !== view.scope) ?? view.scope
  return { ...view, scope, note: `保存先を「${scopeName(scope, view.isRepo)}」にしました` }
}

/** Says the word of the row picked, and has the field below the list take its reading. */
export async function pickWord(lexicon: Lexicon, view: DictionaryView & { kind: "words" }, index: number): Promise<DictionaryView> {
  const row = view.rows[index]
  if (row === undefined) return view
  await lexicon.say(row.word)
  const { note: _note, ...rest } = view
  return { ...rest, editing: index }
}

/**
 * Saves the reading written in the field for the row picked, in the file holding its word or the one
 * chosen, and says its sentence again with it; an empty one removes the word from the dictionary.
 */
export async function saveRow($: EngineInterface, lexicon: Lexicon, view: DictionaryView & { kind: "words" }, written: string): Promise<DictionaryView> {
  const row = view.editing === undefined ? undefined : view.rows[view.editing]
  if (row === undefined) return view
  const { editing: _editing, ...rest } = view
  const reading = written.trim()
  // A row's sentence holds its word as the engine is sent it: as its reading while the dictionary has it.
  if (reading === "") {
    if (row.scope === undefined) return { ...rest, note: "読みが空なので、保存しませんでした" }
    const note = await removeWord($, lexicon, row.word)
    const engineReading = (await readingsOf($, lexicon.engine, lexicon.voice, [row.word]))[0]
    const sentence = row.reading === undefined ? row.sentence : row.sentence.replaceAll(row.reading, row.word)
    return { ...rest, rows: view.rows.map(each => (each === row ? { word: row.word, reading: engineReading, sentence } : each)), note: note.split("\n")[0] }
  }
  const scope = row.scope ?? view.scope
  const loaded = await lexicon.reload()
  const path = loaded.paths[scope]
  if (path === undefined) return { ...rest, note: "辞書のファイルを置く場所が分かりません" }
  try {
    await writeWords($, path, [{ word: row.word, reading }])
  } catch (error) {
    return { ...rest, note: `保存できませんでした: ${error instanceof Error ? error.message : String(error)}` }
  }
  const [now] = await Promise.all([lexicon.reload(), noteRejected($, [], [row.word])])
  // A word the dictionary read was sent as its old reading: that is what changes in the sentence.
  const sentence = row.scope !== undefined && row.reading !== undefined ? row.sentence.replaceAll(row.reading, reading) : now.dictionary.apply(row.sentence)
  await lexicon.sayAsIs(sentence)
  return {
    ...rest,
    rows: view.rows.map(each => (each === row ? { ...row, reading, scope, sentence } : each)),
    note: `${row.word} を「${reading}」と読みます（${scopeName(scope, view.isRepo)}）`,
  }
}

/** The proposals a model's answer holds: a word it was asked about, with a reading other than the engine's. */
export function proposalsIn(text: string, asked: readonly (Candidate & { heard?: string })[]): Proposal[] {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end < start) return []
  let fixes: unknown
  try {
    fixes = (JSON.parse(text.slice(start, end + 1)) as { fixes?: unknown }).fixes
  } catch {
    return []
  }
  if (!Array.isArray(fixes)) return []
  const byKey = new Map(asked.map(candidate => [keyOf(candidate.word), candidate]))
  const proposed = new Set<string>()
  return fixes.flatMap((fix: unknown): Proposal[] => {
    const { word, reading } = (typeof fix === "object" && fix !== null ? fix : {}) as { word?: unknown; reading?: unknown }
    if (typeof word !== "string" || typeof reading !== "string") return []
    const key = keyOf(word)
    const candidate = byKey.get(key)
    const trimmed = reading.trim()
    if (candidate === undefined || proposed.has(key) || trimmed === "" || sameReading(trimmed, candidate.heard)) return []
    proposed.add(key)
    return [{ word: candidate.word, ...(candidate.heard === undefined ? {} : { heard: candidate.heard }), reading: trimmed, isTaken: true }]
  })
}

/** Whether two readings sound alike: hiragana as katakana, pauses and marks aside. */
function sameReading(reading: string, heard: string | undefined): boolean {
  if (heard === undefined) return false
  const plain = (text: string) =>
    text
      .normalize("NFKC")
      .replace(/[\u3041-\u3096]/g, char => String.fromCharCode(char.charCodeAt(0) + 0x60))
      .replace(/[\s、。，．・？！?!]/g, "")
  return plain(reading) === plain(heard)
}

/** What the model is told to do with the words it is sent. */
const FIX_SYSTEM = [
  "日本語の音声合成エンジンが、言葉をどう読み上げたかを確かめます。",
  "言葉ごとに、エンジンの読み（カタカナ）と、その言葉が出てきた文を渡します。読みが空の言葉は、エンジンが読みを教えないものです。",
  "読み間違えている言葉だけを選び、正しい読みをカタカナで返してください。",
  "英単語・製品名・略語は、日本のソフトウェア開発者がふつうに口にする読みにします（例: GitHub → ギットハブ、npm → エヌピーエム）。",
  "漢字の言葉は、その文での意味に合う読みにします。",
  "いまの読みで通じるものや、好みで読みが分かれるものは返しません。読みが空の言葉は、読み間違えやすいものだけ返します。",
  '次の形の JSON だけを返します: {"fixes":[{"word":"言葉","reading":"ヨミ"}]}。直すものがなければ {"fixes":[]}。',
].join("\n")

/** What the answer is held to, where the provider takes a schema. */
const FIX_SCHEMA = {
  type: "object",
  properties: {
    fixes: {
      type: "array",
      items: {
        type: "object",
        properties: { word: { type: "string" }, reading: { type: "string" } },
        required: ["word", "reading"],
        additionalProperties: false,
      },
    },
  },
  required: ["fixes"],
  additionalProperties: false,
}

/** Why the model gave no answer, as a reply says it. */
const NO_ANSWER: Record<string, string> = { "api-error": "API のエラー", "empty-reply": "答えが空でした", aborted: "時間切れで止めました" }

/** What a search for words read wrong found: the model's proposals and how many words it was asked, or why there are none. */
type Found = { proposals: Proposal[]; asked: number } | { error: string }

/**
 * Has the model find the words read wrong in this session's replies: each word not in the dictionary,
 * nor turned down or found right before, goes with how the engine reads it and the sentence it is in.
 */
async function findFixes($: EngineInterface, lexicon: Lexicon, loaded: LoadedDictionary): Promise<Found> {
  const messages = await $.session.messages().catch(() => [])
  const read = (text: string) => loaded.dictionary.apply(text)
  const sentences = messages
    .filter(message => message.role === "assistant")
    .flatMap(message => toSentences(message.text, read).filter((sentence): sentence is string => typeof sentence === "string"))
  const rejected = await readRejected($)
  const checked = checkedBy(lexicon)
  const candidates = candidatesIn(sentences)
    .filter(({ word }) => loaded.dictionary.find(word) === undefined && !rejected.has(keyOf(word)) && !checked.has(keyOf(word)))
    .slice(0, MAX_FIX_WORDS)
  if (candidates.length === 0) return { error: "確かめる言葉がありません（この会話の英単語と漢字の言葉は、辞書にあるか、確かめたものです）" }
  const heard = await readingsOf($, lexicon.engine, lexicon.voice, candidates.map(candidate => candidate.word))
  const asked = candidates.map((candidate, index) => ({ ...candidate, ...(heard[index] === undefined ? {} : { heard: heard[index] }) }))
  const prompt = [
    "確かめる言葉（word: 言葉、reading: エンジンの読み、sentence: 出てきた文）:",
    ...asked.map(({ word, heard, sentence }) => JSON.stringify({ word, reading: heard ?? "", sentence: shorten(sentence, CONTEXT_CELLS) })),
  ].join("\n")
  const answer = await $.model
    .complete({ model: lexicon.fixModel, system: FIX_SYSTEM, prompt, schema: FIX_SCHEMA, maxTokens: 4096, timeoutMs: FIX_TIMEOUT_MS })
    .catch((error: unknown) => ({ isAnswered: false as const, reason: error instanceof Error ? error.message : String(error) }))
  if (!answer.isAnswered) {
    const detail = "error" in answer && typeof answer.error === "string" ? `: ${answer.error}` : ""
    return { error: `AI に聞けませんでした（${NO_ANSWER[answer.reason] ?? answer.reason}${detail}）` }
  }
  const proposals = proposalsIn(answer.text, asked)
  const proposed = new Set(proposals.map(proposal => keyOf(proposal.word)))
  for (const { word } of asked) if (!proposed.has(keyOf(word))) checked.add(keyOf(word))
  return { proposals, asked: asked.length }
}

/**
 * `/tts fix`: opens the pane at once and has the model look for words read wrong, its proposals shown
 * there once they come; where no pane can be placed, answers them as text once they do. Proposals
 * found after the pane closed are opened instead of looking again.
 */
export async function fixCommand($: EngineInterface, lexicon: Lexicon): Promise<CommandRunResult> {
  const waiting = await read($, unseen)
  if (waiting !== null) {
    await update($, unseen, () => null)
    return (await openPane($, waiting)) ? {} : reply(viewText(waiting))
  }
  const loaded = await lexicon.reload()
  const fixing = { ...baseOf(loaded), kind: "fixing" as const, search: lexicon.nextSearch() }
  const isOpen = await openPane($, fixing, FIX_PANE_ROWS)
  const found = search($, lexicon, loaded)
  if (isOpen) {
    void found.then(result => showFound($, result, fixing))
    return {}
  }
  // A pane that waits undrawn shows it once drawn, not the search going on.
  const view = foundView(await found, fixing)
  if (await isShowing($, fixing)) await showOnPane($, view)
  return reply(view.kind === "review" ? viewText(view) : (view.note ?? ""))
}

/** Starts the search from the words list, in the same pane and its size; the list stays free meanwhile. */
export async function fixFromPane($: EngineInterface, lexicon: Lexicon, view: DictionaryView): Promise<void> {
  const loaded = await lexicon.reload()
  const fixing = { scope: view.scope, scopes: view.scopes, isRepo: view.isRepo, kind: "fixing" as const, search: lexicon.nextSearch() }
  await showOnPane($, fixing)
  void search($, lexicon, loaded).then(found => showFound($, found, fixing))
}

/** Whether the pane shows the search `fixing` opened it for still: no other list took it since. */
async function isShowing($: EngineInterface, fixing: DictionaryView & { kind: "fixing" }): Promise<boolean> {
  const now = await read($, pane)
  return now?.kind === "fixing" && now.search === fixing.search
}

/** Looks for the words read wrong; a search that fails says so as what it found. */
function search($: EngineInterface, lexicon: Lexicon, loaded: LoadedDictionary): Promise<Found> {
  return findFixes($, lexicon, loaded).catch((error: unknown) => ({ error: `探せませんでした: ${error instanceof Error ? error.message : String(error)}` }))
}

/** What the search found, as the pane shows it: the proposals to review, or why there are none. */
function foundView(found: Found, { scope, scopes, isRepo }: Pick<DictionaryView, "scope" | "scopes" | "isRepo">): DictionaryView {
  const base = { scope, scopes, isRepo }
  if ("error" in found) return { ...base, kind: "fixing", note: found.error }
  if (found.proposals.length === 0) return { ...base, kind: "fixing", note: `${found.asked}語を確かめました。読み間違いは見つかりませんでした` }
  return { ...base, kind: "review", proposals: found.proposals, edits: 0, note: `${found.asked}語のうち、${found.proposals.length}語の読みが違うようです` }
}

/**
 * Shows what the search found in the pane it opened. Where the pane closed meanwhile, or shows another
 * list since, a toast says it, and the proposals wait for the next `/tts fix`.
 */
async function showFound($: EngineInterface, found: Found, fixing: DictionaryView & { kind: "fixing" }): Promise<void> {
  const view = foundView(found, fixing)
  if ((await isShowing($, fixing)) && (await isPaneOpen($))) return showOnPane($, view)
  if (view.kind === "review") {
    await update($, unseen, () => view)
    $.ui.toast(`tts: ${view.note}。/tts fix で見直せます`)
  } else $.ui.toast(`tts: ${view.note}`)
}

/** The rows of the review: save, where to, then each proposal with whether it is taken. */
export function proposalOptions(view: DictionaryView & { kind: "review" }): { value: string; label: string }[] {
  const taken = view.proposals.filter(proposal => proposal.isTaken).length
  const width = Math.max(0, ...view.proposals.map(proposal => cellsOf(proposal.word))) + 2
  return [
    { value: SAVE_ROW, label: taken === 0 ? "どれも保存せずに閉じる" : `☑ の ${taken}語を保存する（${scopeName(view.scope, view.isRepo)}）` },
    ...scopeOption(view),
    ...view.proposals.map((proposal, index) => ({
      value: `${PROPOSAL_ROW}${index}`,
      label: `${proposal.isTaken ? "☑" : "☐"} ${padCells(proposal.word, width)}${proposal.heard ?? "？"} → ${proposal.reading}`,
    })),
  ]
}

/** `view` with the proposal at `index` taken, or left out where it was taken. */
export function toggleProposal(view: DictionaryView & { kind: "review" }, index: number): DictionaryView {
  const { note: _note, ...rest } = view
  return { ...rest, at: index, proposals: view.proposals.map((proposal, at) => (at === index ? { ...proposal, isTaken: !proposal.isTaken } : proposal)) }
}

/** `view` with the `word=reading` written in the field below the list: that word's reading changed and taken, or added. */
export function editProposal(view: DictionaryView & { kind: "review" }, written: string): DictionaryView {
  const at = written.lastIndexOf("=")
  const word = at < 0 ? "" : written.slice(0, at).trim()
  const reading = at < 0 ? "" : written.slice(at + 1).trim()
  if (word === "" || reading === "") return { ...view, edits: view.edits + 1, note: "「言葉=読み」の形で書いてください（例: Claude=クロード）" }
  const key = keyOf(word)
  const index = view.proposals.findIndex(proposal => keyOf(proposal.word) === key)
  const proposals = index < 0
    ? [...view.proposals, { word, reading, isTaken: true }]
    : view.proposals.map((proposal, at) => (at === index ? { ...proposal, reading, isTaken: true } : proposal))
  return { ...view, proposals, edits: view.edits + 1, note: `${word} を「${reading}」にしました` }
}

/** Saves the proposals taken to the file chosen and remembers the rest as turned down; answers what was done. */
export async function saveProposals($: EngineInterface, lexicon: Lexicon, view: DictionaryView & { kind: "review" }): Promise<string> {
  const loaded = await lexicon.reload()
  const taken = view.proposals.filter(proposal => proposal.isTaken)
  const rejected = view.proposals.filter(proposal => !proposal.isTaken).map(proposal => proposal.word)
  const path = loaded.paths[view.scope]
  if (taken.length > 0) {
    if (path === undefined) return "辞書のファイルを置く場所が分かりません"
    try {
      await writeWords($, path, taken.map(({ word, reading }) => ({ word, reading })))
    } catch (error) {
      return `保存できませんでした: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  await Promise.all([noteRejected($, rejected, taken.map(proposal => proposal.word)), lexicon.reload()])
  if (taken.length > 0) await lexicon.sayAsIs(taken.map(proposal => proposal.reading).join("、"))
  const left = rejected.length === 0 ? [] : [`外した${rejected.length}語は、次からは聞きません`]
  if (taken.length === 0) return noted("保存しませんでした", ...left)
  return noted(`${taken.length}語を辞書に保存しました（${scopeName(view.scope, view.isRepo)}）`, ...left)
}

/** `view` as text, for where no list can be drawn: the words or proposals, and the commands that save them. */
export function viewText(view: DictionaryView): string {
  switch (view.kind) {
    case "words": {
      const last = view.last === undefined ? [] : [`直前の文: ${view.last.text}`, ...(view.last.reading === undefined ? [] : [`読み: ${view.last.reading}`])]
      const width = Math.max(0, ...view.rows.map(row => cellsOf(row.word))) + 2
      const rows = view.rows.map(row => `  ${padCells(row.word, width)}${row.reading ?? ""}${row.scope === undefined ? "" : "  辞書"}`)
      return [`読みを直す言葉（新しい順）。${USAGE}`, ...last, ...rows, ...(view.note === undefined ? [] : [view.note])].join("\n")
    }
    case "review": {
      const lines = view.proposals.map(proposal => `  ${commandFor(proposal.word, proposal.reading)}  （いま: ${proposal.heard ?? "？"}）`)
      return [`読み間違いの候補（${view.proposals.length}語）。登録するときは、その行のコマンドを打ちます`, ...lines].join("\n")
    }
    case "fixing":
      return view.note ?? "AI が読み間違いを探しています…"
  }
}
