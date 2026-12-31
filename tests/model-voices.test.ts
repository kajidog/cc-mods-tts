import { expect, test } from "claude-code/testing"

import { formatModelVoices, isModelName, modelNameOf, modelNames, parseModelVoices, voiceOfModel } from "../hooks/model-voices"

test("voices by model read from the setting and write back the same way", async () => {
  const voices = parseModelVoices(" Opus = 3, sonnet=春日部 つむぎ,\nhaiku=8, =1, fable=, broken ")
  expect(voices).toEqual({ opus: "3", sonnet: "春日部 つむぎ", haiku: "8" })
  expect(formatModelVoices(voices)).toBe("opus=3, sonnet=春日部 つむぎ, haiku=8")
  expect(parseModelVoices("")).toEqual({})
})

test("a model reads with the longest name its id contains, whatever the case", async () => {
  const voices = { opus: "3", "opus-5-6": "9", sonnet: "2" }
  expect(voiceOfModel(voices, "claude-opus-5-5")).toBe("3")
  expect(voiceOfModel(voices, "claude-opus-5-6[1m]")).toBe("9")
  expect(voiceOfModel(voices, "us.anthropic.Claude-Sonnet-5-6")).toBe("2")
  expect(voiceOfModel(voices, "claude-haiku-5-5")).toBeUndefined()
  expect(voiceOfModel(voices, undefined)).toBeUndefined()
  expect(modelNameOf(["fable", "opus"], "claude-opus-5-6")).toBe("opus")
})

test("the first word after /tts voice names a model where one is called so, and else is a voice", async () => {
  const isModel = (word: string) => isModelName(word, { mythos: "1" }, "claude-next-1")
  for (const word of ["opus", "Sonnet", "opus-4-1", "claude-haiku-5-5[1m]", "mythos", "claude-next-1"]) expect([word, isModel(word)]).toEqual([word, true])
  for (const word of ["3", "ずんだもん", "sample", "opusculum", "opus-calm", "next"]) expect([word, isModel(word)]).toEqual([word, false])
})

test("the models offered are the families, the ones given a voice, and the one in use where none stands for it", async () => {
  expect(modelNames({}, "claude-opus-5-5")).toEqual(["fable", "opus", "sonnet", "haiku"])
  expect(modelNames({ "opus-4-1": "9" }, undefined)).toEqual(["fable", "opus", "sonnet", "haiku", "opus-4-1"])
  expect(modelNames({}, "Claude-Next-1")).toEqual(["fable", "opus", "sonnet", "haiku", "claude-next-1"])
})
