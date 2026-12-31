import type { PluginOptions } from "claude-code"
import { expect, test } from "claude-code/testing"

import { toConfig } from "../hooks/config"
import { ENGINES } from "../hooks/engines"
import { configText, displayWidth, type EngineFacts, engineLine, engineVoiceText, statusText, table, valueText } from "../hooks/status"

const options = { mode: "stream", engine: "voicevox", voicevoxUrl: "http://x", voicevoxSpeaker: 3, volume: 1, maxCharsPerTurn: 600 } as PluginOptions
const voicevox = ENGINES.voicevox.load(options)
const irodori = ENGINES.irodori.load({ irodoriUrl: "http://y", irodoriVoice: "" } as PluginOptions)
const command = ENGINES.command.load({ command: "" } as PluginOptions)

test("an engine's line says its voice while it answers, and what is wrong otherwise", () => {
  expect(engineLine({ name: "voicevox", engine: voicevox, check: "ok", voiceLabel: "ずんだもん ノーマル" })).toBe("● voicevox  ずんだもん ノーマル（3）")
  expect(engineLine({ name: "voicevox", engine: voicevox, check: "ok" })).toBe("● voicevox  声 3")
  expect(engineLine({ name: "voicevox", engine: voicevox, check: "down" })).toBe("○ voicevox  応答なし（x）")
  // Which command sets a voice depends on whether the engine is in use: the line leaves it to whoever shows it.
  expect(engineLine({ name: "irodori", engine: irodori, check: "unset" })).toBe("○ irodori  声が未設定")
  expect(engineLine({ name: "command", engine: command, check: "unset" })).toBe("○ command  コマンドが未設定（/config の「TTS: コマンド」）")
  expect(engineVoiceText("voicevox", voicevox)).toBe("voicevox（声 3）")
  expect(engineVoiceText("irodori", irodori)).toBe("irodori（声 未設定）")
  expect(engineVoiceText("command", command)).toBe("command")
})

test("/tts lines up each row's command past the values, for the rows a subcommand changes", () => {
  const text = statusText({
    isEnabled: true,
    config: toConfig({ ...options, fallback: "irodori" } as PluginOptions),
    engine: { name: "voicevox", engine: voicevox, check: "ok", voiceLabel: "ずんだもん ノーマル" },
    fallback: { name: "irodori", engine: irodori, check: "unset" },
    modelVoices: "opus=8（今のモデルは 8）",
    player: "ffplay",
    isPinned: false,
  })
  expect(text).toBe([
    "読み上げ          オン（stream）            /tts off",
    "このディレクトリ  全体と同じエンジンと声    /tts pin",
    "エンジン          ● voicevox                /tts engine",
    "声                ずんだもん ノーマル（3）  /tts voice",
    "モデルごとの声    opus=8（今のモデルは 8）  /tts model",
    // `/tts voice` sets the engine in use's voice, not this one's.
    "読めないとき      ○ irodori  声が未設定（/config の「TTS: Irodori の声」）",
  ].join("\n"))
})

test("/tts says what is wrong with the engine on its row, an unset voice on the voice's, and a missing player", () => {
  const status = (engine: EngineFacts) => statusText({ isEnabled: false, config: toConfig(options), engine, player: undefined, isPinned: true })
  expect(status({ name: "voicevox", engine: voicevox, check: "down" })).toBe([
    "読み上げ          オフ                       /tts on",
    "このディレクトリ  ここだけのエンジンと声     /tts unpin",
    "エンジン          ○ voicevox  応答なし（x）  /tts engine",
    "声                3                          /tts voice",
    "再生              再生コマンドが見つかりません（/config の「TTS: 再生コマンド」）",
  ].join("\n"))
  expect(status({ name: "irodori", engine: irodori, check: "unset" }).split("\n").slice(2, 4)).toEqual([
    "エンジン          ○ irodori               /tts engine",
    "声                未設定                  /tts voice",
  ])
  // The command engine has no voice: what it lacks is said on the engine's row.
  expect(status({ name: "command", engine: command, check: "unset" }).split("\n")[2]).toBe(
    "エンジン          ○ command  コマンドが未設定（/config の「TTS: コマンド」）  /tts engine",
  )
})

test("/tts config lists the settings by their /config labels, then those left out for now", () => {
  const text = configText(
    [
      { field: "enabled", label: "TTS: 読み上げ", value: true },
      { field: "noticeDone", label: "TTS 通知: 完了", value: "", isLocked: true },
      { field: "speed", value: 1.1 },
    ],
    [{ field: "irodoriUrl", value: "http://localhost:8088" }],
    "voicevox（声 3）",
  )
  expect(text).toBe([
    "設定（/config で「tts」と入力すると変えられます。/config tts.<キー>=<値> でも変えられます）:",
    "  読み上げ（enabled）: オン",
    "  通知: 完了（noticeDone）: （空）（管理者が固定）",
    "  speed: 1.1",
    "",
    "今の設定では効かないので、/config に出していないもの:",
    "  irodoriUrl: http://localhost:8088",
    "",
    "このディレクトリでは、エンジンと声を固定しています: voicevox（声 3）（/tts unpin でやめる）",
  ].join("\n"))
  expect(valueText("あ".repeat(41))).toBe(`${"あ".repeat(40)}…`)
  expect(valueText(false)).toBe("オフ")
})

test("a table pads its commands to one width as a terminal draws them, kanji two columns each", () => {
  expect(displayWidth("test [文]")).toBe(9)
  expect(table([["test [文]", "a"], ["engine [名前]", "b"], ["help", "c"]])).toEqual([
    "  test [文]      a",
    "  engine [名前]  b",
    "  help           c",
  ])
})
