import type { PluginOptions } from "claude-code"
import { describe, expect, test } from "claude-code/testing"

import { toConfig } from "../hooks/config"
import { type EngineName, ENGINES } from "../hooks/engines"
import { checkedLine, type EngineCheck, shortPath, type Status, statusText, troubleOf } from "../hooks/status"

const options = {
  enabled: true, mode: "stream", engine: "voicevox", voicevoxUrl: "http://v", voicevoxSpeaker: 3, irodoriUrl: "http://i", irodoriVoice: "", command: "nosuch {out}",
  speed: 1.1, volume: 1, fallback: "none", maxCharsPerTurn: 600, interruptOnPrompt: true, stopOnEscape: false, sharePlayback: true, maxWaitSeconds: 60, player: "auto", modelPrompt: "",
} as PluginOptions
const checked = (name: EngineName, check: EngineCheck) => ({ name, engine: ENGINES[name].load(options), check })

const usual: Status = {
  config: toConfig(options),
  speed: "1.1",
  speech: "idle",
  isMuted: false,
  directory: "~/app",
  pinned: undefined,
  engine: checked("voicevox", "ok"),
  fallback: undefined,
  voice: { now: "ずんだもん ノーマル", model: undefined, common: "ずんだもん ノーマル", byModel: [] },
  player: "ffplay（自動で選んだもの）",
  failure: undefined,
  dictionary: { user: 0, repo: 0, isRepo: true },
}
const said = (status: Partial<Status> = {}, set: Partial<Record<string, unknown>> = {}) =>
  statusText({ ...usual, ...status, config: toConfig({ ...options, ...set } as PluginOptions) })

describe("statusText", () => {
  test("says what reads the replies here and now, then the settings every directory shares", async () => {
    expect(said().split("\n")).toEqual([
      "オン（いまは何も読んでいません）",
      "",
      "~/app での読み上げ",
      "  エンジン        ● voicevox（http://v）",
      "  声              ずんだもん ノーマル",
      "  再生プレイヤー  ffplay（自動で選んだもの）",
      "  フォルダの固定  なし（/tts pin で、ここだけのエンジンと声にできます）",
      "  読みの辞書      なし（/tts dict で、読み方を登録できます）",
      "",
      "主な設定（全フォルダ共通。変えるときは /tts config）",
      "  読むもの                    stream: 返答を一文ずつ、流れてくるそばから",
      "  速さ                        1.1 倍",
      "  音量                        1 倍",
      "  予備のエンジン              なし（voicevox が読めない文は飛ばす）",
      "  読む文字数の上限            1回の返答で 600 文字（残りは最後の一文だけ）",
      "  送信したら読み上げを止める  オン",
      "  Esc で読み上げを止める      オフ",
      "  他のセッションと順番に読む  オン（途中経過は 60 秒待ったら飛ばす）",
      "  Claude への指示             なし",
      "",
      "コマンドの一覧は /tts help",
    ])
  })

  test("counts the words of the dictionary here, by the file that holds them", async () => {
    const line = (dictionary: Status["dictionary"]) => said({ dictionary }).split("\n").find(each => each.includes("読みの辞書"))
    expect(line({ user: 10, repo: 2, isRepo: true })).toBe("  読みの辞書      12語（全フォルダ共通 10、このリポジトリ 2。/tts dict で直す）")
    expect(line({ user: 0, repo: 3, isRepo: false })).toBe("  読みの辞書      3語（このフォルダ 3。/tts dict で直す）")
  })

  test("opens with whether it is reading, or what it waits for", async () => {
    const opens = (status: Partial<Status>, set?: Partial<Record<string, unknown>>) => said(status, set).split("\n")[0]
    expect(opens({ speech: "playing" })).toBe("オン（読んでいます）")
    expect(opens({ speech: "waiting" })).toBe("オン（ほかのセッションが読み終わるのを待っています）")
    expect(opens({ speech: "preparing" })).toBe("オン（次の音声を作っています）")
    expect(opens({ isMuted: true })).toContain("/tts stop で止めました")
    expect(opens({}, { enabled: false })).toBe("オフ（/tts on で読み上げます）")
  })

  test("an engine that does not read says what to do about it, and what reads meanwhile", async () => {
    const down = said({ engine: checked("voicevox", "down"), fallback: checked("command", "ok") })
    expect(down).toContain("  エンジン        ○ voicevox: 応答しません（http://v）\n                  → 起動するか、/tts config で URL を直す\n                  → それまでは予備の command で読みます")
    expect(down).toContain("● command（voicevox が読めない文を読む）")
    const unset = said({ engine: checked("irodori", "unset"), fallback: checked("command", "down") })
    expect(unset).toContain("○ irodori: 声が決まっていません\n                  → /tts voice で選ぶ\n  声")
    expect(unset).toContain("○ command: nosuch が見つかりません\n                              → 入れるか、/tts config でコマンドを直す")
    // `/tts voice` sets the voice of the engine in use, not the fallback's.
    expect(said({ fallback: checked("irodori", "unset") })).toContain("○ irodori: 声が決まっていません\n                              → /tts config の「Irodori の声」に書く")
  })

  test("the voice of the model in use comes first, then the other models', a line each", async () => {
    const voice = { now: "春日部つむぎ", model: "opus", common: "ずんだもん", byModel: [["opus", "春日部つむぎ"], ["sonnet", "四国めたん"]] } as const
    const beneath = "\n                  "
    expect(said({ voice })).toContain(`  声              春日部つむぎ（いまのモデル opus 専用の声）${beneath}sonnet: 四国めたん${beneath}ほかのモデル: ずんだもん\n  再生プレイヤー`)
    expect(said({ voice: { ...voice, now: "ずんだもん", model: undefined } })).toContain(`ずんだもん（共通の声）${beneath}opus: 春日部つむぎ${beneath}sonnet: 四国めたん\n  再生プレイヤー`)
    expect(said({ voice: undefined })).not.toContain("  声 ")
  })

  test("a pin says whose it is, and what stands in the way of a sound is said", async () => {
    expect(said({ pinned: "~/app" })).toContain("あり（エンジンと声はここだけの設定。解除は /tts unpin）")
    expect(said({ directory: "~/app/sub", pinned: "~/app" })).toContain("あり（~/app の固定。解除は /tts unpin）")
    expect(said({ player: undefined })).toContain("再生できるコマンドが見つかりません\n                  → ffplay")
    expect(said({ failure: "curl exited 22" })).toContain("直前の失敗      curl exited 22")
    // Where no engine reads, their own lines say why.
    expect(said({ engine: checked("voicevox", "down"), failure: "curl exited 7" })).not.toContain("直前の失敗")
    expect(said({ engine: checked("voicevox", "down"), fallback: checked("command", "ok"), failure: "say exited 1" })).toContain("直前の失敗      say exited 1")
    expect(said({ engine: checked("command", "ok") })).toContain("エンジン command では変わりません")
  })

  test("the settings say what their values do", async () => {
    const text = said({}, { maxCharsPerTurn: 0, sharePlayback: false, summary: true, modelPrompt: "聞いて分かるように、短い文で、日本語で書いてください。" })
    expect(text).toContain("なし（全部読む）")
    expect(text).toContain("オフ（重なって聞こえることがある）")
    expect(text).toContain("（長い回答は要約だけ）")
    expect(text).toContain("「聞いて分かるように、短い文で、日本語で…」")
    expect(said({}, { maxWaitSeconds: 0 })).toContain("他のセッションと順番に読む  オン\n")
  })
})

test("an engine's trouble names it, then what to do", async () => {
  expect(troubleOf(checked("voicevox", "ok"), undefined)).toEqual([])
  expect(troubleOf(checked("irodori", "unset"), undefined)).toEqual(["irodori: 声が決まっていません", "/tts voice で選ぶ"])
  expect(troubleOf(checked("irodori", "unset"), checked("voicevox", "ok")).at(-1)).toBe("それまでは予備の voicevox で読みます")
  expect(checkedLine(checked("voicevox", "ok"))).toBe("● voicevox（http://v）")
  const say = "say -v Kyoko -f - --file-format=WAVE --data-format=LEI16@22050 -o {out}"
  expect(checkedLine({ name: "command", engine: ENGINES.command.load({ ...options, command: say } as PluginOptions), check: "ok" })).toBe("● command（say -v Kyoko -f - --file-format=WAVE --dat…）")
})

test("a directory under the home is shown from there", async () => {
  expect(shortPath("/home/me/app", "/home/me")).toBe("~/app")
  expect(shortPath("/home/me", "/home/me")).toBe("~")
  expect(shortPath("/home/meg/app", "/home/me")).toBe("/home/meg/app")
  expect(shortPath("C:\\Users\\me\\app", "C:\\Users\\me")).toBe("~\\app")
  expect(shortPath("/srv/app", undefined)).toBe("/srv/app")
})
