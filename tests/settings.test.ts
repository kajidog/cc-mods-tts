import type { PluginOptions } from "claude-code"
import { expect, test } from "claude-code/testing"

import { toConfig } from "../hooks/config"
import { ENGINES } from "../hooks/engines"
import { type Current, planChange, planModelVoice } from "../hooks/settings"

const options = { engine: "voicevox", voicevoxSpeaker: 3, speed: 1, volume: 1 } as PluginOptions
const current: Current = { options, config: toConfig(options), engine: ENGINES.voicevox.load(options), cwd: "/work", pin: undefined }

test("a change says how the setting reads before and after", async () => {
  expect(planChange("speed", "1.5", current)).toEqual({ label: "speed", previous: "1", next: "1.5", config: { key: "tts.speed", value: 1.5 } })
  expect(planChange("mode", "loud", current)).toEqual({ error: "mode is one of stream, final, notify" })
})

test("while pinned, an engine change goes to this directory's pin", async () => {
  const pin = { engine: "voicevox" as const, voices: {} }
  const change = planChange("engine", "irodori", { ...current, pin })
  if (!("pins" in change)) throw new Error("expected a pin change")
  expect(change.label).toBe("engine (this directory)")
  expect(change.pins({ "/work": pin })).toEqual({ "/work": { engine: "irodori", voices: {} } })
})

test("a model's voice is added, changed and removed in the engine's voices by model", async () => {
  const withVoices = { ...options, voicevoxModelSpeakers: "opus=8" } as PluginOptions
  const here = { config: toConfig(withVoices), engine: ENGINES.voicevox.load(withVoices) }
  expect(planModelVoice("Sonnet", "2", here)).toEqual({
    label: "voicevox voice for sonnet",
    previous: "default",
    next: "2",
    config: { key: "tts.voicevoxModelSpeakers", value: "opus=8, sonnet=2" },
  })
  expect(planModelVoice("opus", "9", here)).toMatchObject({ previous: "8", next: "9", config: { value: "opus=9" } })
  expect(planModelVoice("opus", "off", here)).toMatchObject({ previous: "8", next: "default", config: { value: "" } })
  expect(planModelVoice("haiku", "off", here)).toEqual({ error: "haiku has no voice of its own: it reads with the voicevox voice" })
  expect(planModelVoice("op=us", "2", here)).toHaveProperty("error")
  const command = { engine: "command", command: "say" } as PluginOptions
  expect(planModelVoice("opus", "2", { config: toConfig(command), engine: ENGINES.command.load(command) })).toEqual({
    error: "engine=command has no voices; set it up in /config",
  })
})
