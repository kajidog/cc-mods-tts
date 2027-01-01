import { describe, expect, test } from "claude-code/testing"

import { cellsOf } from "../hooks/columns"
import { ARGUMENT_HINT, complete, HELP, type Known } from "../hooks/commands"

const known: Known = {
  currentValue: setting => ({ mode: "stream", summary: "off", speed: "1.3", volume: "1", engine: "voicevox" })[setting],
  engines: [{ value: "voicevox", label: "http://localhost:50021" }, { value: "irodori", label: "http://localhost:8088" }],
  voices: [{ value: "3", label: "ずんだもん ノーマル" }, { value: "8", label: "春日部つむぎ ノーマル" }],
  voice: "3",
  byModel: { opus: "8" },
  models: ["fable", "opus", "sonnet", "haiku"],
  model: "claude-opus-5-5",
  words: [{ word: "Claude", reading: "クロード" }, { word: "Claude Code", reading: "クロードコード" }, { word: "既定", reading: "きてい" }],
}
const offered = (before: string, word = "") => complete(before, word, known).map(row => row.text)

describe("complete", () => {
  test("commands complete by their start, and by what they do in Japanese", async () => {
    expect(offered("/tts ", "s")).toEqual(["stop", "speed", "summary"])
    expect(offered("/tts ", "音量")).toEqual(["volume"])
    expect(offered("/tts ")).toContain("unpin")
  })

  test("the values of a setting are offered, the one in use marked and kept though it is no preset", async () => {
    expect(offered("/tts mode ")).toEqual(["stream", "final", "notify"])
    expect(complete("/tts speed ", "1.3", known)).toEqual([{ text: "1.3", label: "1.3 倍", description: "← いま" }])
    expect(complete("/tts engine ", "v", known)).toEqual([{ text: "voicevox", description: "http://localhost:50021  ← いま" }])
    expect(offered("/tts replay ")).toEqual(["select"])
  })

  test("the dictionary's words are offered after /tts dict, with their reading", async () => {
    expect(complete("/tts dict ", "cl", known)).toEqual([{ text: "Claude", description: "クロード" }])
    expect(offered("/tts dict ")).toEqual(["Claude", "既定"])
    expect(offered("/tts dict Claude ")).toEqual([])
  })

  test("a voice is offered by its name and written as its id, for every model or for one", async () => {
    expect(offered("/tts voice ", "つむぎ")).toEqual(["8"])
    expect(offered("/tts voice ")).toEqual(["fable", "opus", "sonnet", "haiku", "3", "8"])
    // A model with a voice of its own can go back to the common one.
    expect(offered("/tts voice opus ")).toEqual(["off", "3", "8"])
    expect(offered("/tts voice sonnet ")).toEqual(["3", "8"])
    expect(offered("/tts model ")).toEqual(["fable", "opus", "sonnet", "haiku"])
  })

  test("nothing is offered past the last word a command takes", async () => {
    for (const before of ["/tts mode final ", "/tts voice 3 ", "/tts voice opus 3 ", "/tts on ", "/tts test "]) expect(offered(before)).toEqual([])
  })
})

test("the help lists every command within 80 cells, and the hint stays on one line", async () => {
  for (const name of ["on", "off", "stop", "replay", "voice", "speed", "volume", "mode", "summary", "engine", "pin", "unpin", "test", "dict", "fix", "cache", "config", "help"]) {
    expect(HELP).toContain(`/tts ${name}`)
  }
  // Drawn five cells in, under the command, after the name of the mod.
  for (const line of `tts: ${HELP}`.split("\n")) expect([line, cellsOf(line) <= 75]).toEqual([line, true])
  expect(cellsOf(ARGUMENT_HINT) <= 60).toBe(true)
})
