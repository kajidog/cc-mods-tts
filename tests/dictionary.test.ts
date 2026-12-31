import { describe, expect, test } from "claude-code/testing"

import { candidatesIn, DICTIONARY_HEADER, Dictionary, type Entry, parseEntries, withEntry } from "../hooks/dictionary"

const read = (entries: readonly Entry[], repo: readonly Entry[] = []) =>
  new Dictionary([
    { scope: "user", entries },
    { scope: "repo", entries: repo },
  ])
const say = (text: string, entries: readonly Entry[], repo?: readonly Entry[]) => read(entries, repo).apply(text)
const entry = (word: string, reading: string): Entry => ({ word, reading })

describe("a dictionary file", () => {
  test("holds a word and its reading a line; a line opening with # is a comment, and the last = parts the two", async () => {
    const text = ["# 見本", "  Claude = クロード  ", "", "C#=シーシャープ", "a=b=エービー", "読み=", "=よみ", "等号なし", "# GitHub=ギットハブ"].join("\r\n")
    expect(parseEntries(text)).toEqual([entry("Claude", "クロード"), entry("C#", "シーシャープ"), entry("a=b", "エービー")])
  })

  test("a new one starts with how to write in it and samples, none of them in effect", async () => {
    const created = withEntry(undefined, "Claude", "クロード")
    expect(created.startsWith(`${DICTIONARY_HEADER}\n`)).toBe(true)
    expect(created.endsWith("\nClaude=クロード\n")).toBe(true)
    expect(parseEntries(DICTIONARY_HEADER)).toEqual([])
  })

  test("a word is rewritten on its own line, kept in place; a second line of it goes, and other lines stay as written", async () => {
    const text = "# 自分の辞書\r\nClaude=クラウド\r\nnpm=エヌピーエム\r\nClaude=クラウデ\r\n"
    expect(withEntry(text, "Claude", "クロード")).toBe("# 自分の辞書\r\nClaude=クロード\r\nnpm=エヌピーエム\r\n")
    expect(withEntry(text, "GitHub", "ギットハブ")).toBe(`${text}GitHub=ギットハブ\r\n`)
    expect(withEntry("npm=エヌピーエム", "Ｃｌａｕｄｅ", "クロード")).toBe("npm=エヌピーエム\nＣｌａｕｄｅ=クロード\n")
  })

  test("a word removed takes every line of it, the same word in full-width forms too", async () => {
    expect(withEntry("Claude=クラウド\nnpm=エヌピーエム\nＣｌａｕｄｅ=クラウデ\n", "Claude", undefined)).toBe("npm=エヌピーエム\n")
  })
})

describe("reading a text", () => {
  test("a Latin word is read where it stands alone or is one of the words of an identifier, never inside a word", async () => {
    const entries = [entry("Claude", "クロード"), entry("go", "ゴー"), entry("Python", "パイソン"), entry("HTTP", "エイチティーティーピー")]
    expect(say("ClaudeCode と MyClaude、go言語と google", entries)).toBe("クロードCode と Myクロード、ゴー言語と google")
    expect(say("Python3 で HTTPServer を立てる", entries)).toBe("パイソン3 で エイチティーティーピーServer を立てる")
    expect(say("Claudes と Claudette と AWSClaude", entries)).toBe("Claudes と Claudette と AWSクロード")
  })

  test("a word in lowercase matches in any case; one with a capital, that spelling alone", async () => {
    const entries = [entry("github", "ギットハブ"), entry("US", "ユーエス")]
    expect(say("GitHub, GITHUB, github", entries)).toBe("ギットハブ, ギットハブ, ギットハブ")
    expect(say("US と us", entries)).toBe("ユーエス と us")
  })

  test("full-width and half-width forms are one word, in the file and in the text", async () => {
    expect(say("Ｃｌａｕｄｅ と Claude", [entry("Claude", "クロード")])).toBe("クロード と クロード")
    expect(say("NPM を入れる", [entry("ＮＰＭ", "エヌピーエム")])).toBe("エヌピーエム を入れる")
  })

  test("the longest word is read where several match, each reading once and never read again", async () => {
    const entries = [entry("Claude", "クロード"), entry("Claude Code", "クロードコード"), entry("A", "B"), entry("B", "C")]
    expect(say("Claude Code と Claude", entries)).toBe("クロードコード と クロード")
    expect(say("A B", entries)).toBe("B C")
  })

  test("symbols end a word where they stand: C# and C++ read, ABC# not", async () => {
    const entries = [entry("C#", "シーシャープ"), entry("C++", "シープラプラ"), entry("Node.js", "ノードジェイエス")]
    expect(say("C#とC++で、ABC#ではなく Node.jsで", entries)).toBe("シーシャープとシープラプラで、ABC#ではなく ノードジェイエスで")
  })

  test("a word in katakana matches its half-width forms, the voiced marks apart, in the file and in the text", async () => {
    expect(say("ガイドを読む。ｶﾞｲﾄﾞを読む。", [entry("ｶﾞｲﾄﾞ", "ガイドブック")])).toBe("ガイドブックを読む。ガイドブックを読む。")
    expect(say("ﾊﾟｰﾂとパーツ", [entry("パーツ", "部品")])).toBe("部品と部品")
    // The kana a voiced mark follows is the voiced one, which an unvoiced word leaves whole.
    expect(say("ﾒｶﾞｻｲｽﾞとﾒｶとﾊﾟｽﾀ", [entry("メカ", "メカニズム"), entry("ハ", "は")])).toBe("ﾒｶﾞｻｲｽﾞとメカニズムとﾊﾟｽﾀ")
    expect(read([entry("ｶﾞｲﾄﾞ", "ガイドブック")]).find("ｶﾞｲﾄﾞ")?.reading).toBe("ガイドブック")
  })

  test("a Japanese word is read wherever it appears", async () => {
    expect(say("既定値と既定の動き", [entry("既定", "きてい")])).toBe("きてい値ときていの動き")
  })

  test("this repository's reading of a word wins over the one every directory has", async () => {
    expect(say("Claude", [entry("Claude", "クラウド")], [entry("Claude", "クロード")])).toBe("クロード")
    expect(say("Claude", [entry("Claude", "クラウド"), entry("Claude", "クロード")])).toBe("クロード")
  })

  test("an empty dictionary leaves the text as it is", async () => {
    expect(say("Claude", [])).toBe("Claude")
  })
})

describe("finding a word", () => {
  test("finds the entry written for it, else the one that reads it whole", async () => {
    const dictionary = read([entry("claude", "クロード"), entry("GitHub", "ギットハブ")], [entry("npm", "エヌピーエム")])
    expect(dictionary.find("Claude")).toEqual({ word: "claude", reading: "クロード", scope: "user" })
    expect(dictionary.find("ＮＰＭ")).toEqual({ word: "npm", reading: "エヌピーエム", scope: "repo" })
    expect(dictionary.find("github")).toBeUndefined()
    expect(dictionary.find("ClaudeCode")).toBeUndefined()
  })
})

describe("the words a dictionary may need", () => {
  test("Latin words come first, then kanji compounds, newest first and each once", async () => {
    const sentences = ["Claude が README を書きます。", "既定の設定で npm を使う。", "README と既定値。"]
    expect(candidatesIn(sentences)).toEqual([
      { word: "README", sentence: "README と既定値。" },
      { word: "npm", sentence: "既定の設定で npm を使う。" },
      { word: "Claude", sentence: "Claude が README を書きます。" },
      { word: "既定値", sentence: "README と既定値。" },
      { word: "既定", sentence: "既定の設定で npm を使う。" },
      { word: "設定", sentence: "既定の設定で npm を使う。" },
    ])
  })

  test("keeps symbols that belong to a word, and leaves single letters", async () => {
    expect(candidatesIn(["C# と C++ と Node.js と a と I"]).map(candidate => candidate.word)).toEqual(["C#", "C++", "Node.js"])
  })
})
