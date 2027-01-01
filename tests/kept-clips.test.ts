import type { PluginOptions } from "claude-code"
import { expect, test } from "claude-code/testing"

import { ENGINES } from "../hooks/engines"
import { keptName } from "../hooks/kept-clips"

const options = (values: Record<string, unknown>) =>
  ({ speed: 1.1, voicevoxUrl: "http://x", voicevoxSpeaker: 3, irodoriUrl: "http://x", irodoriVoice: "a", command: "say -o {out}", ...values }) as PluginOptions

test("a clip is kept under its text, what the engine's sound depends on, and the player's padding", () => {
  const voicevox = (values: Record<string, unknown> = {}, voice?: string) => ENGINES.voicevox.load(options(values)).sound(voice)
  const name = keptName(voicevox(), false, "完了しました。")
  expect(keptName(voicevox(), false, "完了しました。")).toBe(name)
  expect(name).toMatch(/^[0-9a-f]{32}\.wav$/)
  const others = [
    keptName(voicevox(), false, "エラーで止まりました。"),
    keptName(voicevox({}, "8"), false, "完了しました。"),
    keptName(voicevox({ speed: 1.2 }), false, "完了しました。"),
    keptName(voicevox({ voicevoxUrl: "http://y" }), false, "完了しました。"),
    keptName(voicevox(), true, "完了しました。"),
    keptName(ENGINES.irodori.load(options({})).sound(), false, "完了しました。"),
  ]
  expect(new Set([name, ...others]).size).toBe(others.length + 1)
  // A model's own voice sounds as the voice set does where the two are the same: they share a clip.
  expect(voicevox({}, "3")).toBe(voicevox())
  expect(voicevox({}, "8")).toBe(voicevox({ voicevoxSpeaker: 8 }))
})

test("irodori's sound is its voice and speed, and a command's the command alone", () => {
  const irodori = (values: Record<string, unknown>, voice?: string) => ENGINES.irodori.load(options(values)).sound(voice)
  expect(irodori({})).not.toBe(irodori({ irodoriVoice: "b" }))
  expect(irodori({}, "b")).toBe(irodori({ irodoriVoice: "b" }))
  expect(irodori({})).not.toBe(irodori({ speed: 1.5 }))
  const command = (values: Record<string, unknown>) => ENGINES.command.load(options(values)).sound()
  expect(command({ speed: 1.5 })).toBe(command({}))
  expect(command({ command: "espeak -w {out}" })).not.toBe(command({}))
})
