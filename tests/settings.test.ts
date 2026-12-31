import type { PluginOptions } from "claude-code"
import { expect, test } from "claude-code/testing"

import { toConfig } from "../hooks/config"
import { ENGINES } from "../hooks/engines"
import { choicesOf, type Current, optionLine, planChange, planModelVoice } from "../hooks/settings"

const options = { engine: "voicevox", voicevoxSpeaker: 3, speed: 1, volume: 1 } as PluginOptions
const current: Current = { options, config: toConfig(options), engine: ENGINES.voicevox.load(options), pinned: undefined }
const names: Record<string, string> = { 2: "四国めたん", 3: "ずんだもん", 8: "春日部つむぎ" }
const nameOf = (voice: string) => names[voice] ?? voice

test("a change says how the setting reads before and after", async () => {
  expect(planChange("speed", "1.5", current)).toEqual({ label: "速さ", previous: "1", next: "1.5", config: { key: "tts.speed", value: 1.5 } })
  expect(planChange("speed", "１．５", current)).toMatchObject({ next: "1.5" })
  expect(planChange("summary", "on", current)).toEqual({ label: "長い回答は要約だけ読む", previous: "オフ", next: "オン", config: { key: "tts.summary", value: true } })
  expect(planChange("voice", "8", current, nameOf)).toEqual({ label: "声", previous: "ずんだもん", next: "春日部つむぎ", config: { key: "tts.voicevoxSpeaker", value: 8 } })
})

test("a value a setting does not take is refused, saying what it takes", async () => {
  expect(planChange("mode", "loud", current)).toEqual({ error: "読むものは stream / final / notify のどれかです" })
  expect(planChange("engine", "siri", current)).toEqual({ error: "エンジンは voicevox / irodori / command のどれかです" })
  expect(planChange("volume", "loud", current)).toEqual({ error: "音量は、0 より大きく 4 までの数にしてください（1 が等倍）" })
  expect(planChange("summary", "maybe", current)).toEqual({ error: "/tts summary on か /tts summary off です" })
})

test("while pinned, the engine and the voice go to the pin in effect, wherever it is kept", async () => {
  const pin = { engine: "voicevox" as const, voices: {} }
  const here = { ...current, pinned: { directory: "/repo", pin } }
  const engine = planChange("engine", "irodori", here)
  if (!("pins" in engine)) throw new Error("expected a pin change")
  expect(engine.label).toBe("エンジン（このフォルダだけ）")
  expect(engine.pins({ "/repo": pin, "/other": pin })).toEqual({ "/repo": { engine: "irodori", voices: {} }, "/other": pin })
  const voice = planChange("voice", "8", here, nameOf)
  if (!("pins" in voice)) throw new Error("expected a pin change")
  expect(voice).toMatchObject({ label: "声（このフォルダだけ）", next: "春日部つむぎ" })
  expect(voice.pins({ "/repo": pin })).toEqual({ "/repo": { engine: "voicevox", voices: { voicevox: "8" } } })
  // The rest is every directory's, pinned or not.
  expect(planChange("speed", "2", here)).toHaveProperty("config")
})

test("a model's voice is added, changed and removed in the engine's voices by model", async () => {
  const withVoices = { ...options, voicevoxModelSpeakers: "opus=8" } as PluginOptions
  const here = { config: toConfig(withVoices), engine: ENGINES.voicevox.load(withVoices) }
  expect(planModelVoice("Sonnet", "2", here, nameOf)).toEqual({
    label: "sonnet の声",
    previous: "共通の声",
    next: "四国めたん",
    config: { key: "tts.voicevoxModelSpeakers", value: "opus=8, sonnet=2" },
  })
  expect(planModelVoice("opus", "9", here)).toMatchObject({ previous: "8", next: "9", config: { value: "opus=9" } })
  expect(planModelVoice("opus", "off", here, nameOf)).toMatchObject({ previous: "春日部つむぎ", next: "共通の声", config: { value: "" } })
  expect(planModelVoice("haiku", "off", here)).toEqual({ error: "haiku には専用の声がなく、いまも共通の声で読んでいます" })
  expect(planModelVoice("op=us", "2", here)).toHaveProperty("error")
  const command = { engine: "command", command: "say" } as PluginOptions
  expect(planModelVoice("opus", "2", { config: toConfig(command), engine: ENGINES.command.load(command) })).toEqual({
    error: "エンジン command では声を選べません\n→ /tts config の「読み上げコマンド」で変える",
  })
})

test("the choices of a setting hold the value in use, in order, and a listing marks it", async () => {
  expect(choicesOf("speed", "1.35").map(choice => choice.value)).toEqual(["0.8", "1", "1.1", "1.2", "1.35", "1.5", "2"])
  expect(choicesOf("volume", "1").filter(choice => choice.value === "1")).toHaveLength(1)
  expect(choicesOf("mode", "final").map(choice => optionLine(choice, "final"))[1]).toBe("  final   ターンが終わってから、最後の回答だけ  ← いま")
})
