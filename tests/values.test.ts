import { expect, test } from "claude-code/testing"

import { refusalOf } from "../hooks/values"

const manifest: Record<string, unknown> = {
  // The defaults plugin.json gives the settings that are checked.
  speed: 1.1, volume: 1, maxCharsPerTurn: 600, maxWaitSeconds: 60, voicevoxSpeaker: 3, command: "",
  voicevoxUrl: "http://localhost:50021", irodoriUrl: "http://localhost:8088", voicevoxModelSpeakers: "", irodoriModelVoices: "",
}

test("every default and what the README suggests is taken", async () => {
  for (const [key, value] of Object.entries(manifest)) expect([key, refusalOf(key, value)]).toEqual([key, undefined])
  for (const [key, value] of [
    ["speed", 4], ["maxCharsPerTurn", 0], ["maxWaitSeconds", 0.5], ["voicevoxSpeaker", 0], ["command", "say -v Kyoko -o {out} --data-format=LEI16@22050"],
    ["voicevoxUrl", "https://voice.example/"], ["voicevoxModelSpeakers", "opus=3, sonnet=2"], ["irodoriModelVoices", "opus = sample,\nsonnet=narrator"],
    ["noticeDone", ""], ["mode", "stream"],
  ] as const) expect([key, refusalOf(key, value)]).toEqual([key, undefined])
})

test("a value nothing could be read with is refused, saying what the setting takes", async () => {
  for (const [key, value, says] of [
    ["speed", 0, "0 より大きく 4 まで"], ["speed", -1, "0 より大きく 4 まで"], ["volume", 4.1, "0 より大きく 4 まで"], ["speed", Number.NaN, "0 より大きく 4 まで"],
    ["maxCharsPerTurn", 1.5, "0 以上の整数"], ["maxWaitSeconds", -1, "0 以上の秒数"], ["voicevoxSpeaker", -1, "/tts voice"],
    ["command", "say -o out.wav", "{out}"], ["voicevoxUrl", "localhost:50021", "http://"], ["irodoriUrl", "", "http://"],
    ["voicevoxModelSpeakers", "opus=ずんだもん", "opus=3, sonnet=2"], ["voicevoxModelSpeakers", "opus:3", "opus=3, sonnet=2"], ["irodoriModelVoices", "opus", "opus=sample"],
  ] as const) expect(refusalOf(key, value)).toContain(says)
})
