import type { EngineInterface } from "claude-code"

import { Dictionary, type Entry, keyOf, parseEntries, type Scope, withEntry } from "./dictionary"
import type { LoadedEngine } from "./engines"

// The dictionary's files, read and written through Claude Code, and what tts asks of the engine and the model about readings.

/** What a dictionary file is called, in the user's Claude folder and in a repository's `.claude`. */
const FILE_NAME = "tts-dictionary.txt"

/**
 * Where the two dictionary files are for the session running in `root`: `user` is undefined where no
 * home folder is known, `repo` where it would be the same file; `isRepo`, whether `repo` is a
 * repository's, not a folder's.
 */
export type DictionaryPaths = { root: string; user: string | undefined; repo: string | undefined; isRepo: boolean }

/** A dictionary file as last read: what it held, and the stat it was read at, by which a change is told. */
type FileState = { stamp: string; entries: Entry[] }

/** The dictionary in effect, the paths it was read from and what each file held. */
export type LoadedDictionary = {
  paths: DictionaryPaths
  files: Partial<Record<Scope, FileState>>
  dictionary: Dictionary
}

export const NO_DICTIONARY: LoadedDictionary = { paths: { root: "", user: undefined, repo: undefined, isRepo: false }, files: {}, dictionary: new Dictionary([]) }

/** How long the engine may take to say how it reads a word: someone waits for the list. */
const READING_TIMEOUT_MS = 3_000
/** How many words the engine is asked about at once. */
const READING_BATCH = 8

/**
 * The files of the user, in the Claude folder (`~/.claude`, or `CLAUDE_CONFIG_DIR`), and of the checkout
 * `root` is in, in its `.claude` folder: a worktree reads its own, as committed there. Outside a
 * repository, the folder `root` is.
 */
export async function dictionaryPaths($: EngineInterface, root: string, isWindows: boolean): Promise<DictionaryPaths> {
  const [configured, home, checkout] = await Promise.all([
    $.env.get("CLAUDE_CONFIG_DIR").catch(() => undefined),
    (isWindows ? $.env.get("USERPROFILE") : $.env.get("HOME")).catch(() => undefined),
    $.vcs.detect({ path: root }).catch(() => null),
  ])
  // Written with the separator of the machine, as the person would type it to open the file.
  const separator = isWindows ? "\\" : "/"
  const folder = configured || (home ? `${trimSeparator(home)}${separator}.claude` : undefined)
  const user = folder === undefined ? undefined : `${trimSeparator(folder)}${separator}${FILE_NAME}`
  const repo = `${trimSeparator(checkout?.root ?? root)}${separator}.claude${separator}${FILE_NAME}`
  return { root, user, repo: repo === user ? undefined : repo, isRepo: checkout !== null }
}

function trimSeparator(path: string): string {
  return path.replace(/[/\\]+$/, "")
}

/** The dictionary as its files hold it now; a file is read again only where its stat changed since `last`. */
export async function loadDictionary($: EngineInterface, paths: DictionaryPaths, last: LoadedDictionary): Promise<LoadedDictionary> {
  const [user, repo] = await Promise.all(
    (["user", "repo"] as const).map(scope => readFile($, paths[scope], paths[scope] === last.paths[scope] ? last.files[scope] : undefined)),
  )
  if (paths === last.paths && user === last.files.user && repo === last.files.repo) return last
  const files = { ...(user === undefined ? {} : { user }), ...(repo === undefined ? {} : { repo }) }
  return { paths, files, dictionary: new Dictionary(Object.entries(files).map(([scope, file]) => ({ scope: scope as Scope, entries: file.entries }))) }
}

/** What the file at `path` holds; `last` again where it has not changed, undefined where there is none. */
async function readFile($: EngineInterface, path: string | undefined, last: FileState | undefined): Promise<FileState | undefined> {
  if (path === undefined) return undefined
  const stat = await $.fs.stat(path).catch(() => undefined)
  if (stat === undefined || stat.kind !== "file") return undefined
  const stamp = `${stat.mtimeMs}:${stat.size}:${stat.version ?? ""}`
  if (last?.stamp === stamp) return last
  const text = await $.fs.read(path).catch(() => undefined)
  return typeof text === "string" ? { stamp, entries: parseEntries(text) } : undefined
}

/** A word to write, and how it is read; undefined removes it. */
export type Change = { word: string; reading: string | undefined }

/**
 * Writes `changes` into the file at `path`, creating it with its header where there is none;
 * false where that changes nothing (a word removed that it does not hold).
 */
export async function writeWords($: EngineInterface, path: string, changes: readonly Change[]): Promise<boolean> {
  // Written only while the file stands as it was read: another session's change in between is read again first.
  for (let attempt = 0; attempt < 3; attempt++) {
    const stat = await $.fs.stat(path).catch(() => undefined)
    const text = stat === undefined ? undefined : await $.fs.read(path)
    if (changes.every(change => change.reading === undefined)) {
      const removed = new Set(changes.map(change => keyOf(change.word)))
      if (!parseEntries(text ?? "").some(entry => removed.has(keyOf(entry.word)))) return false
    }
    const written = changes.reduce<string | undefined>((each, { word, reading }) => withEntry(each, word, reading), text)
    if (written === undefined || written === text) return false
    // A stat a hook answered without a version leaves nothing to condition on.
    if (stat !== undefined && stat.version === undefined) {
      await $.fs.write(path, written)
      return true
    }
    if ((await $.fs.write(path, written, { ifVersion: stat?.version ?? 0 })).isSet) return true
  }
  throw new Error("辞書のファイルがほかから書き換わり続けていて、保存できませんでした")
}

/** Where `$.store` keeps the words the person turned down when the model proposed a reading. */
export const REJECTED_KEY = "dictionaryRejected"
/** How many turned-down words are kept; the oldest go first. */
const MAX_REJECTED = 500

/** The words turned down before, by their key. */
export async function readRejected($: EngineInterface): Promise<Set<string>> {
  const stored = await $.store.get(REJECTED_KEY).catch(() => undefined)
  return new Set(Array.isArray(stored) ? stored.filter((word): word is string => typeof word === "string") : [])
}

/** Remembers `rejected` as turned down and forgets `taken`, which the dictionary now holds. */
export async function noteRejected($: EngineInterface, rejected: readonly string[], taken: readonly string[]): Promise<void> {
  if (rejected.length === 0 && taken.length === 0) return
  const stored = await readRejected($)
  const dropped = new Set([...rejected, ...taken].map(keyOf))
  const kept = [...stored].filter(word => !dropped.has(word))
  // A word saved that was never turned down leaves the list as it is.
  if (rejected.length === 0 && kept.length === stored.size) return
  // What is turned down is a hint for the next search: a store that fails loses no reading.
  await $.store.set(REJECTED_KEY, [...kept, ...rejected.map(keyOf)].slice(-MAX_REJECTED)).catch(() => undefined)
}

/** How `engine` reads each of `texts` in `voice`, in katakana; undefined where it cannot say, or did not in time. */
export async function readingsOf($: EngineInterface, engine: LoadedEngine, voice: string | undefined, texts: readonly string[]): Promise<(string | undefined)[]> {
  const { reading } = engine
  if (reading === undefined) return texts.map(() => undefined)
  const readings: (string | undefined)[] = []
  for (let start = 0; start < texts.length; start += READING_BATCH) {
    readings.push(...(await Promise.all(texts.slice(start, start + READING_BATCH).map(async text => {
      const answered = await $.http.fetch(reading.url(text, voice), { method: "POST", timeoutMs: READING_TIMEOUT_MS }).catch(() => undefined)
      if (answered?.ok !== true) return undefined
      try {
        return reading.parse(answered.text)
      } catch {
        return undefined
      }
    }))))
  }
  return readings
}
