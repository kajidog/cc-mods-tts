import type { PluginOptions } from "claude-code"
import { expect, test } from "claude-code/testing"

import { inertSettings, toConfig } from "../hooks/config"
import { ENGINES } from "../hooks/engines"
import { type Current, planChange, planModelVoice, scaleChoices } from "../hooks/settings"

const options = { engine: "voicevox", voicevoxSpeaker: 3, speed: 1, volume: 1 } as PluginOptions
const current: Current = { options, config: toConfig(options), engine: ENGINES.voicevox.load(options), cwd: "/work", pin: undefined }

test("a change says how the setting reads before and after", async () => {
  expect(planChange("speed", "1.5", current)).toEqual({ label: "速さ", previous: "1", next: "1.5", config: { key: "tts.speed", value: 1.5 } })
  expect(planChange("mode", "loud", current)).toEqual({ error: "読むものは stream・final・notify のどれかです" })
})

test("speed and volume take what plugin.json's range takes", async () => {
  expect(planChange("speed", "0.1", current)).toHaveProperty("config")
  expect(planChange("speed", "4", current)).toHaveProperty("config")
  expect(planChange("speed", "0.05", current)).toEqual({ error: "速さは 0.1 から 4 までの数です（1 が等倍）" })
  expect(planChange("speed", "fast", current)).toHaveProperty("error")
  expect(planChange("volume", "0", current)).toMatchObject({ label: "音量", next: "0" })
  expect(planChange("volume", "4.5", current)).toEqual({ error: "音量は 0 から 4 までの数です（1 が等倍）" })
})

test("a scale's picker offers the value in use where it is none of the usual", async () => {
  expect(scaleChoices("speed", "1.1").map(choice => choice.value)).toEqual(["0.8", "1", "1.1", "1.2", "1.5", "2"])
  expect(scaleChoices("speed", "1.3").map(choice => choice.value)).toEqual(["0.8", "1", "1.1", "1.2", "1.3", "1.5", "2"])
  expect(scaleChoices("volume", "1")[2]).toEqual({ value: "1", label: "× 1" })
})

test("while pinned, an engine change goes to this directory's pin", async () => {
  const pin = { engine: "voicevox" as const, voices: {} }
  const change = planChange("engine", "irodori", { ...current, pin })
  if (!("pins" in change)) throw new Error("expected a pin change")
  expect(change.label).toBe("エンジン（このディレクトリ）")
  expect(change.pins({ "/work": pin })).toEqual({ "/work": { engine: "irodori", voices: {} } })
})

test("a model's voice is added, changed and removed in the engine's voices by model", async () => {
  const withVoices = { ...options, voicevoxModelSpeakers: "opus=8" } as PluginOptions
  const here = { config: toConfig(withVoices), engine: ENGINES.voicevox.load(withVoices) }
  expect(planModelVoice("Sonnet", "2", here)).toEqual({
    label: "voicevox の sonnet の声",
    previous: "既定",
    next: "2",
    config: { key: "tts.voicevoxModelSpeakers", value: "opus=8, sonnet=2" },
  })
  expect(planModelVoice("opus", "9", here)).toMatchObject({ previous: "8", next: "9", config: { value: "opus=9" } })
  expect(planModelVoice("opus", "off", here)).toMatchObject({ previous: "8", next: "既定", config: { value: "" } })
  expect(planModelVoice("haiku", "off", here)).toEqual({ error: "haiku には専用の声がありません（voicevox の声で読んでいます）" })
  expect(planModelVoice("op=us", "2", here)).toHaveProperty("error")
  const command = { engine: "command", command: "say" } as PluginOptions
  expect(planModelVoice("opus", "2", { config: toConfig(command), engine: ENGINES.command.load(command) })).toEqual({
    error: "command エンジンには声がありません（声はコマンドの側で決めます。/config の「TTS: コマンド」）",
  })
})

test("/config leaves out the settings that change nothing as the settings stand", async () => {
  const stream = toConfig({ ...options, mode: "stream", fallback: "none", sharePlayback: true } as PluginOptions)
  expect(inertSettings(stream)).toEqual([
    "irodoriUrl",
    "irodoriVoice",
    "irodoriModelVoices",
    "command",
    "noticeDone",
    "noticeError",
    "noticeRefusal",
  ])
  // The fallback's settings stay, and notify mode leaves out what shapes an answer instead.
  const notify = toConfig({ ...options, mode: "notify", fallback: "command", sharePlayback: false } as PluginOptions)
  expect(inertSettings(notify)).toEqual(["irodoriUrl", "irodoriVoice", "irodoriModelVoices", "summary", "modelPrompt", "maxCharsPerTurn", "noticeCut", "maxWaitSeconds"])
  // A directory pinned to another engine keeps that engine's settings too.
  const pinned = toConfig({ ...options, engine: "irodori", fallback: "none" } as PluginOptions)
  expect(inertSettings(stream, pinned)).toEqual(["command", "noticeDone", "noticeError", "noticeRefusal"])
})
