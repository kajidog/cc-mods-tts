import { expect, test } from "claude-code/testing"

import { formatModelVoices, modelNameOf, parseModelVoices, voiceOfModel } from "../hooks/model-voices"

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
