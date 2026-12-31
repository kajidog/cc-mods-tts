import { expect, test } from "claude-code/testing"

import { describeRow } from "../hooks/config-rows"

const row = { label: "VOICEVOX の声（番号）", description: "声のスタイルの番号です。", isHidden: false }
const set = { engine: "voicevox", fallback: undefined } as const

test("the rows of an engine not in use are left out", async () => {
  expect(describeRow("tts.voicevoxUrl", row, { set, pin: undefined })).toBe(row)
  expect(describeRow("tts.irodoriVoice", row, { set, pin: undefined })).toEqual({ ...row, isHidden: true })
  expect(describeRow("tts.command", row, { set, pin: undefined }).isHidden).toBe(true)
  // Used by the fallback, or pinned here: shown.
  expect(describeRow("tts.command", row, { set: { ...set, fallback: "command" }, pin: undefined }).isHidden).toBe(false)
  expect(describeRow("tts.irodoriVoice", row, { set, pin: { engine: "irodori", voices: {} } }).isHidden).toBe(false)
  expect(describeRow("tts.mode", row, { set, pin: undefined })).toBe(row)
})

test("a value the pin here overrides is named as the other directories'", async () => {
  const pin = { engine: "irodori", voices: { voicevox: "8" } } as const
  expect(describeRow("tts.engine", { ...row, label: "エンジン" }, { set, pin }).label).toBe("他フォルダのエンジン")
  expect(describeRow("tts.voicevoxSpeaker", row, { set, pin }).label).toBe("他フォルダの VOICEVOX の声")
  // No voice of this engine is pinned: the one set is what is read with here.
  expect(describeRow("tts.irodoriVoice", { ...row, label: "Irodori の声" }, { set, pin }).label).toBe("Irodori の声")
  expect(describeRow("tts.speed", { ...row, label: "速さ" }, { set, pin }).label).toBe("速さ")
  // Nor is anything, where no pin is in effect.
  expect(describeRow("tts.engine", { ...row, label: "エンジン" }, { set, pin: undefined }).label).toBe("エンジン")
})
