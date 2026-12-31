import type { PluginOptions } from "claude-code"
import { expect, test } from "claude-code/testing"

import { toConfig } from "../hooks/config"
import { ENGINES } from "../hooks/engines"
import { configText, displayWidth, engineLine, statusText, table, valueText } from "../hooks/status"

const options = { mode: "stream", engine: "voicevox", voicevoxUrl: "http://x", voicevoxSpeaker: 3, volume: 1, maxCharsPerTurn: 600 } as PluginOptions
const voicevox = ENGINES.voicevox.load(options)
const irodori = ENGINES.irodori.load({ irodoriUrl: "http://y", irodoriVoice: "" } as PluginOptions)
const command = ENGINES.command.load({ command: "" } as PluginOptions)

test("an engine's line says its voice while it answers, and what to do otherwise", () => {
  expect(engineLine({ name: "voicevox", engine: voicevox, check: "ok", voiceLabel: "ずんだもん ノーマル" })).toBe("● voicevox  ずんだもん ノーマル（3）")
  expect(engineLine({ name: "voicevox", engine: voicevox, check: "ok" })).toBe("● voicevox  声 3")
  expect(engineLine({ name: "voicevox", engine: voicevox, check: "down" })).toBe("○ voicevox  応答なし: http://x で起動しているか確かめてください")
  expect(engineLine({ name: "irodori", engine: irodori, check: "unset" })).toBe("○ irodori  声が未設定: /tts voice で選んでください")
  expect(engineLine({ name: "command", engine: command, check: "unset" })).toBe("○ command  コマンドが未設定: /config の「TTS: コマンド」に書いてください")
})

test("/tts says how replies are read, what answers, and the commands that change it", () => {
  const text = statusText({
    isEnabled: true,
    config: toConfig({ ...options, summary: true, fallback: "irodori" } as PluginOptions),
    speed: "1.1",
    engine: { name: "voicevox", engine: voicevox, check: "ok", voiceLabel: "ずんだもん ノーマル" },
    fallback: { name: "irodori", engine: irodori, check: "unset" },
    player: "ffplay",
    isPinned: false,
  })
  expect(text).toBe([
    "読み上げ: オン",
    "  読むもの: stream（返答を一文ずつ、届くそばから読む）",
    "  1回の応答: 600 文字まで、要約だけ読む: オン",
    "  エンジン: ● voicevox  ずんだもん ノーマル（3）",
    "  予備: ○ irodori  声が未設定: /tts voice で選んでください",
    "  速さ: ×1.1、音量: ×1",
    "  再生: ffplay",
    "",
    "変えるには:",
    "  /tts on | off        読み上げる・読み上げない",
    "  /tts mode            読むもの（stream・final・notify）",
    "  /tts voice           声（/tts model でモデルごとに）",
    "  /tts speed | volume  速さ・音量",
    "  /tts engine          エンジン（応答するか確かめて選ぶ）",
    "  /tts config          すべての設定（/config で「tts」と入力しても変えられます）",
    "  /tts help            ほかのコマンド",
  ].join("\n"))
})

test("/tts says how to turn reading on, leaves out what notify mode does not read, and names a missing player", () => {
  const text = statusText({
    isEnabled: false,
    config: toConfig({ ...options, mode: "notify" } as PluginOptions),
    speed: "1",
    engine: { name: "voicevox", engine: voicevox, check: "down" },
    modelVoices: "opus=8（今の claude-opus-5-5 は 8。/tts model で変えます）",
    player: undefined,
    isPinned: true,
  })
  const lines = text.split("\n")
  expect(lines.slice(0, 7)).toEqual([
    "読み上げ: オフ（/tts on でオンにします）",
    "  読むもの: notify（完了・エラー・確認待ちなどの短い通知だけ読む）",
    "  エンジン: ○ voicevox  応答なし: http://x で起動しているか確かめてください",
    "  モデルごとの声: opus=8（今の claude-opus-5-5 は 8。/tts model で変えます）",
    "  速さ: ×1、音量: ×1",
    "  再生: 再生コマンドが見つかりません（ffplay などを入れるか、/config の「TTS: 再生コマンド」で選んでください）",
    "  このディレクトリでは、エンジンと声を固定しています（/tts unpin でやめる）",
  ])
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
