import { expect, test } from "claude-code/testing"

import { findVoices } from "../hooks/voices"

const voices = [
  { value: "2", label: "四国めたん ノーマル" },
  { value: "3", label: "ずんだもん ノーマル" },
  { value: "1", label: "ずんだもん あまあま" },
  { value: "29", label: "No.7 ノーマル" },
  { value: "sample" },
]
const found = (text: string) => findVoices(voices, text).map(voice => voice.value)

test("a voice is found by its id or its whole name, whatever the spaces, case and width", async () => {
  expect(found("3")).toEqual(["3"])
  expect(found("３")).toEqual(["3"])
  expect(found("ずんだもん　あまあま")).toEqual(["1"])
  expect(found("ずんだもんノーマル")).toEqual(["3"])
  expect(found("ＮＯ.7 ノーマル")).toEqual(["29"])
  expect(found("SAMPLE")).toEqual(["sample"])
})

test("part of a name finds every voice holding each of its words", async () => {
  expect(found("ずんだもん")).toEqual(["3", "1"])
  expect(found("ノーマル めたん")).toEqual(["2"])
  expect(found("だれか")).toEqual([])
  expect(found("  ")).toEqual([])
})
