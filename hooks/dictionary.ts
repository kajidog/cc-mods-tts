/**
 * The pronunciation dictionary: words and how to read them, kept in plain text files of one
 * `word=reading` a line. Every engine hears the reading in place of the word. Its files are read in
 * dictionary-files.ts; this is what they hold and how a text is read by them.
 */

/** Which file a word is kept in: the one every directory reads, or this repository's, which wins. */
export type Scope = "user" | "repo"

/** One line of a dictionary file: the word as written there, and how it is read. */
export type Entry = { word: string; reading: string }

/** An entry in effect, and the file it is kept in. */
export type Word = Entry & { scope: Scope }

/** What a dictionary file says first, as it is created: how to write in it, and samples to start from. */
export const DICTIONARY_HEADER = [
  "# tts の読み方の辞書。1行に1語、「言葉=読み」で書きます。",
  "# 行頭に # がある行は使いません。見本を使うときは # を消してください。",
  "# 小文字だけで書くと大文字・小文字を問わずに当て、大文字を含めるとその綴りだけに当てます。",
  "# Claude=クロード",
  "# Anthropic=アンソロピック",
  "# GitHub=ギットハブ",
  "# README=リードミー",
  "# npm=エヌピーエム",
  "# C#=シーシャープ",
].join("\n")

/** How a word is told apart from another: full-width and half-width forms alike, spaces as one. */
export function keyOf(word: string): string {
  return word.normalize("NFKC").trim().replace(/\s+/g, " ")
}

/** The word and reading a line holds; undefined for a comment, a blank, or a line without both. */
function entryOf(line: string): Entry | undefined {
  const text = line.trim()
  if (text === "" || text.startsWith("#")) return undefined
  // The last `=` parts them: a word may hold one, a reading never does.
  const at = text.lastIndexOf("=")
  if (at < 0) return undefined
  const word = text.slice(0, at).trim()
  const reading = text.slice(at + 1).trim()
  return word === "" || reading === "" ? undefined : { word, reading }
}

/** The entries of a dictionary file, in order; a line it cannot read is left out. */
export function parseEntries(text: string): Entry[] {
  return text.split(/\r?\n/).flatMap(line => entryOf(line) ?? [])
}

/**
 * `text` with `word` read as `reading`: its line rewritten where the file has one (a second is
 * removed), else added at the end; every line of it removed where `reading` is undefined.
 * A new file starts with the header and its samples.
 */
export function withEntry(text: string | undefined, word: string, reading: string | undefined): string {
  const newline = text?.includes("\r\n") ? "\r\n" : "\n"
  const lines = text === undefined || text === "" ? [DICTIONARY_HEADER] : text.split(/\r?\n/)
  // The line break the file ends with is kept apart, so an added line goes before it.
  const isEnded = lines.at(-1) === ""
  if (isEnded) lines.pop()
  const key = keyOf(word)
  const line = reading === undefined ? undefined : `${word.trim()}=${reading.trim()}`
  let isWritten = false
  const kept = lines.flatMap(each => {
    const entry = entryOf(each)
    if (entry === undefined || keyOf(entry.word) !== key) return [each]
    if (line === undefined || isWritten) return []
    isWritten = true
    return [line]
  })
  if (line !== undefined && !isWritten) kept.push(line)
  return kept.join(newline) + newline
}

// Letters and digits by their ASCII and full-width forms: a reply may hold either.
const LOWER = String.raw`a-z\uff41-\uff5a`
const UPPER = String.raw`A-Z\uff21-\uff3a`
const DIGIT = String.raw`0-9\uff10-\uff19`
const ALNUM = LOWER + UPPER + DIGIT
/**
 * Where a word written in Latin letters may start or end: not inside another word, save where an
 * identifier's words meet (ClaudeCode, HTTPServer, Python3). `go` never matches inside `google`.
 */
const BOUNDARY = [
  `(?<![${ALNUM}])`,
  `(?![${ALNUM}])`,
  `(?<=[${LOWER}])(?=[${UPPER}])`,
  `(?<=[${LOWER}${UPPER}])(?=[${DIGIT}])`,
  `(?<=[${DIGIT}])(?=[${LOWER}${UPPER}])`,
  `(?<=[${UPPER}])(?=[${UPPER}][${LOWER}])`,
].join("|")

/** Whether a word is written in lowercase alone, which matches whatever the case of the text. */
function isCaseless(key: string): boolean {
  return key === key.toLowerCase() && key !== key.toUpperCase()
}

/**
 * The half-width katakana each full-width character is written as, its voiced mark a character of its
 * own: ｶﾞ for ガ. A key holds the full-width form, as NFKC writes it.
 */
const HALF_WIDTH_KANA: ReadonlyMap<string, readonly string[]> = (() => {
  const forms = new Map<string, string[]>()
  for (let code = 0xff61; code <= 0xff9f; code++) {
    const half = String.fromCharCode(code)
    for (const written of [half, `${half}\uff9e`, `${half}\uff9f`]) {
      const full = written.normalize("NFKC")
      // A mark that does not join the kana before it, as on ｱﾞ, is no character of its own.
      if (Array.from(full).length === 1) forms.set(full, [...(forms.get(full) ?? []), written])
    }
  }
  return forms
})()

/** `text` as a pattern that matches it alone. */
function literal(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|/-]/g, String.raw`\$&`)
}

/** A character of a word's key as the text may hold it: in either case where `caseless`, full-width or half-width too. */
function charPattern(char: string, caseless: boolean): string {
  if (/\s/.test(char)) return String.raw`\s+`
  const code = char.codePointAt(0)!
  if (code < 0x21 || code > 0x7e) {
    const halves = HALF_WIDTH_KANA.get(char) ?? []
    if (halves.length === 0) return literal(char)
    // A half-width kana with a voiced mark after it is another one: the ｶ of ｶﾞ is no カ.
    const forms = halves.map(half => (half.length === 1 ? `${literal(half)}(?![\uff9e\uff9f])` : literal(half)))
    return `(?:${[literal(char), ...forms].join("|")})`
  }
  const forms = caseless && /[a-z]/.test(char) ? [char, char.toUpperCase()] : [char]
  // U+FF01 to U+FF5E are the full-width forms of `!` to `~`.
  const all = forms.flatMap(form => [form, String.fromCodePoint(form.codePointAt(0)! + 0xfee0)])
  return `[${all.map(form => `\\u${form.codePointAt(0)!.toString(16).padStart(4, "0")}`).join("")}]`
}

/** What matches a word in a text: its characters, and a boundary at each end written in Latin letters or digits. */
function patternOf(key: string): string {
  const chars = Array.from(key)
  const caseless = isCaseless(key)
  const body = chars.map(char => charPattern(char, caseless)).join("")
  const isEdge = (char: string | undefined) => char !== undefined && /[A-Za-z0-9]/.test(char)
  const start = isEdge(chars[0]) ? `(?:${BOUNDARY})` : ""
  const end = isEdge(chars.at(-1)) ? `(?:${BOUNDARY})` : ""
  return start + body + end
}

/**
 * The words of the dictionary files in effect, and the reading they give a text. A word in both
 * files is read as this repository's says; within a file, its last line for the word counts.
 */
export class Dictionary {
  /** The words in effect, longest first: where two match at one place, the longer is read. */
  readonly words: readonly Word[]
  private readonly pattern: RegExp | undefined

  constructor(files: readonly { scope: Scope; entries: readonly Entry[] }[]) {
    const byKey = new Map<string, Word>()
    for (const scope of ["user", "repo"] as const) {
      for (const file of files) {
        if (file.scope !== scope) continue
        for (const entry of file.entries) {
          const key = keyOf(entry.word)
          byKey.delete(key)
          byKey.set(key, { ...entry, scope })
        }
      }
    }
    // Longest first, then an exact spelling before one in lowercase, then this repository's before every directory's.
    const ranked = [...byKey.entries()].sort(([a, first], [b, second]) =>
      Array.from(b).length - Array.from(a).length ||
      Number(isCaseless(a)) - Number(isCaseless(b)) ||
      Number(second.scope === "repo") - Number(first.scope === "repo"),
    )
    this.words = ranked.map(([, word]) => word)
    this.pattern = ranked.length === 0 ? undefined : new RegExp(ranked.map(([key]) => `(${patternOf(key)})`).join("|"), "g")
  }

  /**
   * `text` with each word the dictionary holds read as it says, in one pass: a reading is never
   * read again by another word. `onRead` hears each word read.
   */
  apply(text: string, onRead?: (word: Word) => void): string {
    const { pattern } = this
    if (pattern === undefined) return text
    return text.replace(pattern, (...matched: unknown[]) => {
      const index = matched.slice(1, this.words.length + 1).findIndex(group => group !== undefined)
      const word = this.words[index]!
      onRead?.(word)
      return word.reading
    })
  }

  /** The entry written for `word` itself; else the one that reads it whole, as it reads in a text. */
  find(word: string): Word | undefined {
    const key = keyOf(word)
    const own = this.words.find(each => keyOf(each.word) === key)
    if (own !== undefined || this.pattern === undefined) return own
    let found: Word | undefined
    const isWhole = this.apply(key, read => {
      found ??= read
    }) === found?.reading
    return isWhole ? found : undefined
  }
}

/** A word in a sentence read aloud, which the dictionary could hold. */
export type Candidate = { word: string; sentence: string }

/** Latin words of two letters or more (Node.js, C++, don't), and kanji compounds of two or more. */
const CANDIDATE = /[A-Za-z][A-Za-z0-9]*(?:[.'+#-][A-Za-z0-9]+)*[+#]*|[\p{Script=Han}々〆ヶ]{2,}/gu

/**
 * The words of `sentences` that the dictionary may need, newest first and each once: Latin words
 * first, as engines most often read those wrong, then kanji compounds. The sentences are as read,
 * oldest first.
 */
export function candidatesIn(sentences: readonly string[]): Candidate[] {
  const seen = new Set<string>()
  const latin: Candidate[] = []
  const kanji: Candidate[] = []
  for (const sentence of [...sentences].reverse()) {
    for (const [word] of sentence.matchAll(CANDIDATE)) {
      const isLatin = /^[A-Za-z]/.test(word)
      if ((isLatin && word.length < 2) || seen.has(keyOf(word))) continue
      seen.add(keyOf(word))
      ;(isLatin ? latin : kanji).push({ word, sentence })
    }
  }
  return [...latin, ...kanji]
}
