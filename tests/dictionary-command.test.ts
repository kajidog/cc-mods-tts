import type { ModelCompleteInput, On } from "claude-code"
import { describe, type Engine, expect, test } from "claude-code/testing"

import { DICTIONARY_HEADER, Dictionary } from "../hooks/dictionary"
import { readingOfQuery } from "../hooks/engines/voicevox"
import { toSentences } from "../hooks/speech-text"
import { command, completed, host, settle, start } from "./host"

const options = { engine: "command", command: "synth {out}", player: "aplay" }
const voicevox = { engine: "voicevox", voicevoxUrl: "http://x", voicevoxSpeaker: 3, player: "aplay" }
const USER_FILE = "/home/me/.claude/tts-dictionary.txt"
const REPO_FILE = "/review/.claude/tts-dictionary.txt"
const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

const say = async ($: Engine, args: string) => (await $.command.run(command(args))).text

/** Has VOICEVOX answer an audio query with the reading `readings` gives its text; any other text fails. */
function readAs(on: On, readings: Record<string, string>) {
  on("http.fetch", (_, e) => {
    const reading = readings[new URL(e.url).searchParams.get("text") ?? ""]
    if (reading === undefined) return { value: { status: 500, ok: false, headers: {}, text: "" } }
    const query = { accent_phrases: [{ moras: Array.from(reading, text => ({ text })), pause_mora: null }] }
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify(query) } }
  })
}

/** The texts VOICEVOX was asked to read, as synthesis queried them. */
const queried = (observed: ReturnType<typeof host>) =>
  observed.processes.flatMap(e => e.argv).filter(arg => arg.includes("/audio_query?")).map(arg => new URL(arg).searchParams.get("text"))

/** Places every pane opened, or none; answers which are open. */
function panes(on: On, isPlaced = true) {
  const open: string[] = []
  on("ui.open", (_, e) => {
    if (isPlaced && !open.includes(e.id)) open.push(e.id)
    return { value: isPlaced ? { isPlaced } : { isPlaced, reason: "no pane" } }
  })
  on("ui.close", (_, e) => {
    if (open.includes(e.id)) open.splice(open.indexOf(e.id), 1)
    return { value: undefined }
  })
  on("ui.panes", () => ({ value: open.map(id => ({ id, title: id, isShown: true, isFocused: true, isPlaced: true })) }))
  return open
}

const mountDictionary = ($: Engine, surface: "terminal" | "mobile" = "terminal") => $.ui.mount({
  plugin: "tts", surface, component: "Pane", requestId: "tts-dictionary",
  props: { title: "tts", isFocused: true, bodyColumns: 80, placement: "inline", scroll: { offset: 0, bodyRows: 14 }, view: {} },
})

/** The labels of the pane's list as drawn now. */
async function labelsOf($: Engine): Promise<string[]> {
  const ui = await mountDictionary($)
  const select = await ui.find({ type: "Select" })
  await ui.unmount()
  return ((select?.props.options ?? []) as { label: string }[]).map(option => option.label)
}

/** The pane's text as drawn now. */
async function textOf($: Engine): Promise<string> {
  const ui = await mountDictionary($)
  const texts = await ui.findAll({ type: "Text" })
  await ui.unmount()
  return texts.map(each => each.text).join("\n")
}

/** Settles until `isDone`, as a search left running after the command answered ends. */
async function until(isDone: () => Promise<boolean>) {
  for (let tries = 0; tries < 50; tries++) {
    if (await isDone()) return
    await settle()
  }
  throw new Error("it never happened")
}

describe("/tts dict", () => {
  test("saves a word to the file every folder shares, which replies are read with from then on", { options }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    await $.session.start(start)
    expect(await say($, "dict Claude クロード")).toBe("辞書に登録しました: Claude → クロード（全フォルダ共通）\n→ ~/.claude/tts-dictionary.txt")
    // A file made for the first time starts with how to write it, and the samples commented out.
    expect(observed.files.get(USER_FILE)).toBe(`${DICTIONARY_HEADER}\nClaude=クロード\n`)
    expect(await say($, "dict Claude クロード")).toContain("もう登録しています: Claude → クロード")
    await $.command.run(command("test Claude に聞く。ClaudeCode と Claudette はそのまま。"))
    await observed.idle()
    // The word is said as it is saved, then the test reads it as a word of an identifier too, never inside a word.
    expect(observed.spoken()).toEqual(["クロード", "クロード", "クロード に聞く。", "クロードCode と Claudette はそのまま。"])
  })

  test("a word alone says how it is read, and off removes it", { options }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    observed.edit(USER_FILE, "# 読みの辞書\nclaude=クロード\n")
    await $.session.start(start)
    expect(await say($, "dict Claude")).toBe("Claude → クロード（辞書・全フォルダ共通）\n→ 変えるには /tts dict Claude 読み、消すには /tts dict Claude off")
    // The entry written in lowercase reads every case: removing the word typed removes it.
    expect(await say($, "dict Claude off")).toBe("辞書から消しました: claude（全フォルダ共通）")
    expect(observed.files.get(USER_FILE)).toBe("# 読みの辞書\n")
    expect(await say($, "dict Claude")).toBe("Claude は辞書にありません\n→ command は読みを教えないので、いま読んだ音で確かめてください\n→ 登録するには /tts dict Claude 読み")
    expect(await say($, "dict Claude off")).toBe("Claude は辞書にありません\n→ /tts dict 言葉 読み で登録、/tts dict 言葉 off で消す")
    // Each word shown or removed was said as it reads.
    await observed.idle()
    expect(observed.spoken()).toEqual(["クロード", "Claude", "Claude"])
  })

  test("= parts a word with spaces from its reading, and nothing after it removes the word", { options }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    await $.session.start(start)
    expect(await say($, "dict Claude Code=クロードコード")).toContain("辞書に登録しました: Claude Code → クロードコード（全フォルダ共通）")
    await $.command.run(command("test Claude Code で直す。"))
    await observed.idle()
    expect(observed.spoken()).toEqual(["クロードコード", "クロードコード で直す。"])
    expect(await say($, "dict Claude Code=")).toBe("辞書から消しました: Claude Code（全フォルダ共通）")
    expect(await say($, "dict =クロード")).toContain("言葉がありません")
    // Without =, a word and its reading are one word each: more is taken for a mistake.
    expect(await say($, "dict Claude Code クロードコード")).toBe("保存しませんでした（読みに空白があります）\n→ 空白を含む言葉や読みは = でつなぎます（例: /tts dict Claude Code=クロードコード）")
    expect(observed.files.get(USER_FILE)).toBe(`${DICTIONARY_HEADER}\n`)
    await observed.idle()
  })

  test("a repository's file reads over the shared one, and a file changed outside is read at the next command", { options }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    observed.place.repo = "/review"
    observed.edit(USER_FILE, "Claude=クロード\nREADME=リードミー\n")
    observed.edit(REPO_FILE, "Claude=クラウド\n")
    await $.session.start(start)
    await $.command.run(command("test Claude の README。"))
    await observed.idle()
    expect(observed.spoken()).toEqual(["クラウド の リードミー。"])
    expect(await say($, "")).toContain("  読みの辞書      2語（全フォルダ共通 1、このリポジトリ 1。/tts dict で直す）")
    // A word the repository's file holds is saved there.
    expect(await say($, "dict Claude クロード")).toContain("（このリポジトリだけ）")
    expect(observed.files.get(REPO_FILE)).toBe("Claude=クロード\n")
    observed.edit(USER_FILE, "README=レドメ\n")
    await $.command.run(command("test README。"))
    await observed.idle()
    expect(observed.spoken().at(-1)).toBe("レドメ。")
  })

  test("a reply, a notice and a question in a dialog are read with the dictionary", { options: { ...options, mode: "notify", noticeDone: "Claude が終わりました。" } }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    observed.edit(USER_FILE, "Claude=クロード\n")
    await $.session.start(start)
    await $.turn.complete(completed("Claude で直しました。"))
    await observed.idle()
    expect(observed.spoken()).toEqual(["クロード が終わりました。"])
  })

  test("with no home folder, words go to the folder's file", { options }, async ($, on) => {
    const observed = host(on)
    await $.session.start(start)
    expect(await say($, "dict Claude クロード")).toBe("辞書に登録しました: Claude → クロード（このフォルダだけ）\n→ /review/.claude/tts-dictionary.txt")
    expect(observed.files.get(REPO_FILE)).toBe(`${DICTIONARY_HEADER}\nClaude=クロード\n`)
    await observed.idle()
  })
})

describe("the words list", () => {
  test("lists the words read lately with how the engine reads them, and saves the reading written for one", { options: voicevox }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    readAs(on, { "README を Claude で開く。": "レアドメヲクラウデデヒラク", README: "レアドメ", Claude: "クラウデ" })
    panes(on)
    await $.session.start(start)
    expect(await say($, "test README を Claude で開く。")).toBe("テストの文を voicevox で読みます\n→ 読み: レアドメヲクラウデデヒラク")
    await observed.idle()
    expect(await say($, "dict")).toBeUndefined()
    expect(await textOf($)).toContain("直前の文: README を Claude で開く。\n読み: レアドメヲクラウデデヒラク")
    expect(await labelsOf($)).toEqual([
      "AI に読み間違いを探させる（/tts fix）",
      "保存先: 全フォルダ共通（Enter で切り替え）",
      "README  レアドメ",
      "Claude  クラウデ",
    ])

    const ui = await mountDictionary($)
    await ui.select({ key: "words", value: "w:0" })
    const field = await ui.find({ type: "Input" })
    expect([field?.key, field?.props.label]).toEqual(["reading-0", "README の読み: "])
    await ui.input({ key: "reading-0", text: "リードミー" })
    await ui.unmount()
    await observed.idle()
    expect(observed.files.get(USER_FILE)).toBe(`${DICTIONARY_HEADER}\nREADME=リードミー\n`)
    // The word is heard when picked, then its sentence as it reads now.
    expect(queried(observed).slice(-2)).toEqual(["README", "リードミー を Claude で開く。"])
    expect(await labelsOf($)).toContain("README  リードミー  辞書（全フォルダ共通）")
    expect(await textOf($)).toContain("README を「リードミー」と読みます（全フォルダ共通）")

    // Saved again, the sentence is heard with the reading saved last.
    const again = await mountDictionary($)
    await again.select({ key: "words", value: "w:0" })
    await again.input({ key: "reading-0", text: "リードミ" })
    await again.unmount()
    await observed.idle()
    expect(observed.files.get(USER_FILE)).toBe(`${DICTIONARY_HEADER}\nREADME=リードミ\n`)
    expect(queried(observed).slice(-2)).toEqual(["リードミー", "リードミ を Claude で開く。"])
  })

  test("the row of where to save switches to the repository's file", { options }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    observed.place.repo = "/review"
    panes(on)
    await $.session.start(start)
    await $.command.run(command("test Rust で書く。"))
    await observed.idle()
    await say($, "dict")
    const ui = await mountDictionary($)
    await ui.select({ key: "words", value: "tts:scope" })
    await ui.select({ key: "words", value: "w:0" })
    await ui.input({ key: "reading-0", text: "ラスト" })
    await ui.unmount()
    expect(observed.files.get(REPO_FILE)).toBe(`${DICTIONARY_HEADER}\nRust=ラスト\n`)
    expect(observed.files.has(USER_FILE)).toBe(false)
    await observed.idle()
    expect(observed.spoken()).toEqual(["Rust で書く。", "Rust", "ラスト で書く。"])
  })

  test("says there is nothing yet before anything was read, and lists as text where no pane is placed", { options }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    panes(on, false)
    await $.session.start(start)
    expect(await say($, "dict")).toBe("読みを直す言葉（新しい順）。/tts dict 言葉 読み で登録、/tts dict 言葉 off で消す\nまだ何も読んでいません。読んだ文の言葉が、ここに並びます")
  })
})

describe("/tts fix", () => {
  /** Answers the model's search with these fixes, and records what it was asked. */
  function proposes(on: On, fixes: { word: string; reading: string }[]) {
    const asked: ModelCompleteInput[] = []
    on("model.complete", (_, e) => {
      asked.push(e)
      return { value: { isAnswered: true as const, text: JSON.stringify({ fixes }), usage } }
    })
    return asked
  }
  const replies = (on: On, ...texts: string[]) =>
    on("session.messages", () => ({
      value: [{ role: "user" as const, text: "Python で直して", toolUses: [] }, ...texts.map(text => ({ role: "assistant" as const, text, toolUses: [] }))],
    }))

  test("asks the model about the words of this session's replies, and saves the proposals taken", { options: voicevox }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    readAs(on, { README: "レアドメ", npm: "ンプム", Claude: "クロード", 設定: "セッテイ" })
    replies(on, "README と npm を Claude で設定します。")
    const asked = proposes(on, [{ word: "README", reading: "リードミー" }, { word: "npm", reading: "エヌピーエム" }, { word: "Claude", reading: "クロード" }])
    panes(on)
    await $.session.start(start)
    expect(await say($, "fix")).toBeUndefined()
    await until(async () => (await labelsOf($)).length > 0)
    expect(asked[0]?.model).toBe("haiku")
    // Only the replies' words go, with how the engine reads them and their sentence.
    expect(asked[0]?.prompt.split("\n").slice(1)).toEqual([
      '{"word":"README","reading":"レアドメ","sentence":"README と npm を Claude で設定します。"}',
      '{"word":"npm","reading":"ンプム","sentence":"README と npm を Claude で設定します。"}',
      '{"word":"Claude","reading":"クロード","sentence":"README と npm を Claude で設定します。"}',
      '{"word":"設定","reading":"セッテイ","sentence":"README と npm を Claude で設定します。"}',
    ])
    // A proposal that reads as the engine does already is no fix.
    expect(await labelsOf($)).toEqual([
      "☑ の 2語を保存する（全フォルダ共通）",
      "保存先: 全フォルダ共通（Enter で切り替え）",
      "☑ README  レアドメ → リードミー",
      "☑ npm     ンプム → エヌピーエム",
    ])
    expect(await textOf($)).toContain("4語のうち、2語の読みが違うようです")

    const ui = await mountDictionary($)
    await ui.select({ key: "proposals", value: "p:1" })
    await ui.input({ key: "edit-0", text: "README=リードミ" })
    await ui.select({ key: "proposals", value: "tts:save" })
    await ui.unmount()
    await observed.idle()
    expect(observed.files.get(USER_FILE)).toBe(`${DICTIONARY_HEADER}\nREADME=リードミ\n`)
    expect(observed.stored.get("dictionaryRejected")).toEqual(["npm"])
    expect(observed.toasts.at(-1)).toBe("tts: 1語を辞書に保存しました（全フォルダ共通）。外した1語は、次からは聞きません")
    expect(queried(observed).at(-1)).toBe("リードミ")

    // The words saved, turned down or found right are not asked again.
    await say($, "fix")
    await until(async () => (await textOf($)).includes("確かめる言葉がありません"))
    expect(asked).toHaveLength(1)
  })

  test("answers as text where no pane is placed, and says why the model gave nothing", { options }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    replies(on, "Kubernetes に載せます。")
    let isAnswered = true
    on("model.complete", () => ({
      value: isAnswered
        ? { isAnswered: true as const, text: '{"fixes":[{"word":"Kubernetes","reading":"クバネティス"}]}', usage }
        : { isAnswered: false as const, reason: "api-error" as const, status: 529, error: "overloaded" as const, usage },
    }))
    panes(on, false)
    await $.session.start(start)
    expect(await say($, "fix")).toBe("読み間違いの候補（1語）。登録するときは、その行のコマンドを打ちます\n  /tts dict Kubernetes クバネティス  （いま: ？）")
    isAnswered = false
    expect(await say($, "fix")).toBe("AI に聞けませんでした（API のエラー: overloaded）")
    expect(observed.files.size).toBe(0)
  })

  test("a word found read right is asked again once another engine reads", { options: { ...voicevox, command: "synth {out}" } }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    readAs(on, { Kubernetes: "クバネテス" })
    replies(on, "Kubernetes に載せます。")
    const asked = proposes(on, [])
    panes(on, false)
    await $.session.start(start)
    expect(await say($, "fix")).toBe("1語を確かめました。読み間違いは見つかりませんでした")
    expect(await say($, "fix")).toBe("確かめる言葉がありません（この会話の英単語と漢字の言葉は、辞書にあるか、確かめたものです）")
    await say($, "pin")
    await say($, "engine command")
    expect(await say($, "fix")).toBe("1語を確かめました。読み間違いは見つかりませんでした")
    expect(asked.map(each => each.prompt.split("\n").slice(1))).toEqual([
      ['{"word":"Kubernetes","reading":"クバネテス","sentence":"Kubernetes に載せます。"}'],
      ['{"word":"Kubernetes","reading":"","sentence":"Kubernetes に載せます。"}'],
    ])
  })

  test("proposals found once the pane shows another list wait there for the next /tts fix", { options }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    replies(on, "Kubernetes に載せます。")
    let answer = () => {}
    const answered = new Promise<void>(resolve => {
      answer = resolve
    })
    let calls = 0
    on("model.complete", async () => {
      calls += 1
      await answered
      return { value: { isAnswered: true as const, text: '{"fixes":[{"word":"Kubernetes","reading":"クバネティス"}]}', usage } }
    })
    panes(on)
    await $.session.start(start)
    expect(await say($, "fix")).toBeUndefined()
    // The words list takes the pane while the model looks: what it finds leaves the list as it is.
    expect(await say($, "dict")).toBeUndefined()
    answer()
    await until(async () => observed.toasts.includes("tts: 1語のうち、1語の読みが違うようです。/tts fix で見直せます"))
    expect(await textOf($)).toContain("まだ何も読んでいません")
    expect(await say($, "fix")).toBeUndefined()
    expect(await labelsOf($)).toContain("☑ Kubernetes  ？ → クバネティス")
    expect(calls).toBe(1)
  })

  test("the model set for it is the session's when asked so", { options: { ...options, fixModel: "session" } }, async ($, on) => {
    const observed = host(on)
    observed.place.home = "/home/me"
    on("session.model", () => ({ value: "claude-opus-5-5" }))
    replies(on, "Kubernetes に載せます。")
    const asked = proposes(on, [])
    panes(on, false)
    await $.session.start(start)
    expect(await say($, "fix")).toBe("1語を確かめました。読み間違いは見つかりませんでした")
    expect(asked[0]?.model).toBe("claude-opus-5-5")
  })
})

test("the dictionary reads a line once its URLs are cut, before identifiers are split and marks removed", async () => {
  const dictionary = new Dictionary([{ scope: "user", entries: [{ word: "maxCharsPerTurn", reading: "上限" }, { word: "claude", reading: "クロード" }] }])
  const read = (text: string) => dictionary.apply(text)
  expect(toSentences("`maxCharsPerTurn` を https://claude.ai で **Claude** に聞く。", read)).toEqual(["上限 を URL で クロード に聞く。"])
  // Without it, the identifier is read as words.
  expect(toSentences("`maxCharsPerTurn` を見る。")).toEqual(["max Chars Per Turn を見る。"])
})

test("an audio query reads as its morae, a pause as 、 and a question as ？", async () => {
  const phrase = (text: string, more: Record<string, unknown> = {}) => ({ moras: Array.from(text, each => ({ text: each })), ...more })
  expect(readingOfQuery(JSON.stringify({ accent_phrases: [phrase("クロード", { pause_mora: { text: "、" } }), phrase("デスカ", { is_interrogative: true })] }))).toBe("クロード、デスカ？")
  expect(readingOfQuery("{}")).toBeUndefined()
})
