import { describe, expect, test } from "claude-code/testing"

import { type CompletionFacts, completeTts, HELP, SUBCOMMANDS, ttsArguments } from "../hooks/commands"

const facts: CompletionFacts = {
  mode: "stream",
  summary: false,
  engine: "voicevox",
  engines: [
    { name: "voicevox", location: "http://localhost:50021" },
    { name: "irodori", location: "http://localhost:8088" },
    { name: "command", location: "（未設定）" },
  ],
  speed: "1.3",
  volume: "1",
  voice: "3",
  voices: async () => [
    { value: "3", label: "ずんだもん ノーマル" },
    { value: "1", label: "ずんだもん あまあま" },
    { value: "8", label: "春日部つむぎ ノーマル" },
    { value: "30", label: "No.7 ノーマル" },
  ],
  models: ["fable", "opus", "sonnet", "haiku"],
  modelVoices: { opus: "8" },
}

/** What the typeahead adds for the draft `text`, its cursor at the end. */
async function complete(text: string, given = facts) {
  const start = text.search(/\S*$/)
  const args = ttsArguments(text, start)
  return args === undefined ? undefined : completeTts(args, text.slice(start), given)
}

describe("ttsArguments", () => {
  test("names the words typed after /tts, before the token being typed", () => {
    expect(ttsArguments("/tts mo", 5)).toEqual([])
    expect(ttsArguments("/tts mode s", 10)).toEqual(["mode"])
    expect(ttsArguments("  /tts  model opus 3", 19)).toEqual(["model", "opus"])
  })

  test("is undefined for another command, plain text, or /tts itself", () => {
    expect(ttsArguments("/tts", 0)).toBeUndefined()
    expect(ttsArguments("/ttsx mo", 6)).toBeUndefined()
    expect(ttsArguments("say /tts mo", 9)).toBeUndefined()
  })
})

describe("completeTts", () => {
  test("offers the subcommands that start with what is typed, each with what it does", async () => {
    expect(await complete("/tts mo")).toEqual([
      { text: "mode", description: "読むもの（stream・final・notify）" },
      { text: "model", description: "モデルごとの声（どのモデルが話しているか声で分かる）" },
    ])
    expect((await complete("/tts S"))?.map(row => row.text)).toEqual(["stop", "summary", "speed"])
  })

  test("offers a subcommand's values, the one in effect marked", async () => {
    expect(await complete("/tts mode f")).toEqual([{ text: "final", description: "ターンが終わってから、最後の回答だけ読む" }])
    expect((await complete("/tts mode s"))?.[0]).toEqual({ text: "stream", description: "返答を一文ずつ、届くそばから読む（今）" })
    expect(await complete("/tts summary o")).toEqual([
      { text: "on", description: "長い回答は要約だけ読む" },
      { text: "off", description: "回答を全部読む（今）" },
    ])
    expect((await complete("/tts engine i"))?.[0]).toEqual({ text: "irodori", description: "http://localhost:8088" })
    expect(await complete("/tts replay s")).toEqual([{ text: "select", description: "最近のブロックから選んで読み直す" }])
    expect(await complete("/tts on x")).toEqual([])
  })

  test("offers the usual speeds with the one in effect among them", async () => {
    expect((await complete("/tts speed 1"))?.map(row => row.text)).toEqual(["1", "1.1", "1.2", "1.3", "1.5"])
    expect((await complete("/tts speed 1.3"))?.[0]).toEqual({ text: "1.3", description: "× 1.3（今）" })
  })

  test("finds a voice by the start of its id or any part of its name", async () => {
    expect(await complete("/tts voice 3")).toEqual([
      { text: "3", label: "3  ずんだもん ノーマル", description: "（今）" },
      { text: "30", label: "30  No.7 ノーマル", description: "" },
    ])
    expect((await complete("/tts voice ずんだ"))?.map(row => row.text)).toEqual(["3", "1"])
    expect(await complete("/tts voice 3", { ...facts, voice: undefined })).toEqual([])
  })

  test("offers the models, then a model's voices with off where it has one", async () => {
    expect(await complete("/tts model o")).toEqual([{ text: "opus", description: "声 8" }])
    expect((await complete("/tts model h"))?.[0]).toEqual({ text: "haiku", description: "既定の声" })
    expect((await complete("/tts model opus o"))?.[0]).toEqual({ text: "off", label: "off  既定の声に戻す", description: "" })
    expect((await complete("/tts model opus つむぎ"))?.[0]).toEqual({ text: "8", label: "8  春日部つむぎ ノーマル", description: "（今）" })
    // A model without a voice of its own has none to go back from.
    expect(await complete("/tts model sonnet off")).toEqual([])
  })
})

test("/tts help lists every subcommand, a pair on one line", () => {
  for (const { name } of SUBCOMMANDS) expect(HELP).toContain(name)
  expect(HELP).toContain("/tts on | off")
  expect(HELP).toContain("読み上げる・読み上げない")
  expect(HELP).toContain("/tts pin | unpin")
})
