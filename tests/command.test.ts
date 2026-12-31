import type { On, PromptAutocompleteInput, PromptAutocompleteResult } from "claude-code"
import { describe, type Engine, expect, test } from "claude-code/testing"

import { cellsOf } from "../hooks/columns"
import { command, host, respondSilently, settle, start, step } from "./host"

const voicevox = { engine: "voicevox", voicevoxUrl: "http://x", voicevoxSpeaker: 3, speed: 1.2, volume: 1, player: "aplay", sharePlayback: true, maxWaitSeconds: 60 }
const byModel = { ...voicevox, voicevoxModelSpeakers: "opus=8, opus-4-1=9" }

/** Has VOICEVOX list these voices: the ids of each character's styles, by name. */
function listVoices(on: On, characters: Record<string, Record<string, number>>) {
  const speakers = Object.entries(characters).map(([name, styles]) => ({ name, styles: Object.entries(styles).map(([style, id]) => ({ id, name: style })) }))
  on("http.fetch", () => ({ value: { status: 200, ok: true, headers: {}, text: JSON.stringify(speakers) } }))
}
const FEW = { ずんだもん: { ノーマル: 3, あまあま: 1 }, 春日部つむぎ: { ノーマル: 8 } }

/** Records what is saved to `/config`, which in Claude Code reloads the mod. */
function savedSettings(on: On) {
  const saved: Record<string, unknown>[] = []
  on("config.set", (_, e) => {
    saved.push({ [e.key]: e.value })
    return { value: e.value }
  })
  return saved
}

/** Whether panes are placed, and the titles of the ones opened. */
function panes(on: On, isPlaced = true) {
  const opened: string[] = []
  on("ui.open", (_, e) => {
    opened.push(e.title ?? "")
    return { value: isPlaced ? { isPlaced } : { isPlaced, reason: "no pane" } }
  })
  on("ui.close", () => ({ value: undefined }))
  return opened
}

const mountPicker = ($: Engine, surface: "terminal" | "desktop" | "mobile") => $.ui.mount({
  plugin: "tts", surface, component: "Pane", requestId: "tts-picker",
  props: { title: "tts", isFocused: true, bodyColumns: 80, placement: "inline", scroll: { offset: 0, bodyRows: 14 }, view: {} },
})

/** The picker as its pane draws it now; `pick` chooses the row whose label starts so, and leaves the pane. */
async function openedPicker($: Engine, surface: "terminal" | "desktop" = "terminal") {
  const ui = await mountPicker($, surface)
  const select = await ui.find({ type: "Select" })
  const rows = (select?.props.options ?? []) as { value: string; label: string }[]
  return {
    rows,
    labels: rows.map(row => row.label),
    value: select?.props.value,
    pick: async (label: string) => {
      const row = rows.find(each => each.label.startsWith(label))
      if (select?.key === undefined || row === undefined) throw new Error(`no row ${label} among ${rows.map(each => each.label).join(", ")}`)
      await ui.select({ key: select.key, value: row.value })
      await ui.unmount()
    },
  }
}

const say = async ($: Engine, args: string) => (await $.command.run(command(args))).text

for (const [count, surface] of [[64, "terminal"], [65, "terminal"], [127, "terminal"], [129, "terminal"], [127, "desktop"]] as const) {
  test(`the voice picker reaches all ${count} styles on ${surface} and saves a selection`, { options: { ...voicevox, voicevoxSpeaker: count - 1 } }, async ($, on) => {
    host(on)
    const saved = savedSettings(on)
    const opened = panes(on)
    listVoices(on, { テスト話者: Object.fromEntries(Array.from({ length: count }, (_, id) => [`スタイル${id}`, id])) })
    await $.session.start(start)
    // The pane speaks for itself: nothing is written to the transcript.
    expect(await say($, "voice")).toBeUndefined()

    const characters = await openedPicker($, surface)
    expect(characters.labels).toEqual([`テスト話者（${count}種類）`, "モデルごとに声を変える"])
    await characters.pick("テスト話者")
    let styles = await openedPicker($, surface)
    expect(styles.value).toBe(String(count - 1))
    while (styles.labels[0]?.startsWith("← 前の")) {
      await styles.pick("← 前の")
      styles = await openedPicker($, surface)
    }
    const reached: string[] = []
    for (;;) {
      // Claude Code refuses a Select with more.
      expect(styles.rows.length <= 64).toBe(true)
      reached.push(...styles.rows.map(row => row.value).filter(value => /^\d+$/.test(value)))
      if (!styles.labels.some(label => label.startsWith("→ 次の"))) break
      await styles.pick("→ 次の")
      styles = await openedPicker($, surface)
    }
    expect(reached).toEqual(Array.from({ length: count }, (_, id) => String(id)))
    await styles.pick("← 話者の一覧に戻る")
    await (await openedPicker($, surface)).pick("テスト話者")
    await (await openedPicker($, surface)).pick(`テスト話者 スタイル${count - 2}`)
    expect(saved).toEqual([{ "tts.voicevoxSpeaker": count - 2 }])
    expect(new Set(opened)).toEqual(new Set(["tts: voicevox の声"]))
  })
}

describe("/tts", () => {
  test("says what reads the replies here now, by the names of the voices, for the person alone", { options: byModel }, async ($, on) => {
    host(on)
    listVoices(on, FEW)
    on("session.model", () => ({ value: "claude-opus-5-5" }))
    await $.session.start(start)
    const answer = await $.command.run(command(""))
    expect(answer.isTextDisplayOnly).toBe(true)
    expect(answer.text).toContain("\n/review での読み上げ\n")
    expect(answer.text).toContain("● voicevox（http://x）")
    expect(answer.text).toMatch(/春日部つむぎ ノーマル（いまのモデル opus 専用の声）\n +opus-4-1: 9 番\n +ほかのモデル: ずんだもん ノーマル\n/)
    expect(answer.text).toContain("フォルダの固定  なし")
  })

  test("says why the last sentence was not read, until one is", { options: { ...voicevox, engine: "command", command: "synth {out}" } }, async ($, on) => {
    const observed = host(on)
    observed.engine.synthesisExit = 3
    await $.session.start(start)
    await $.command.run(command("test 一文目。"))
    await observed.idle()
    expect(await say($, "")).toContain("直前の失敗      synth exited 3\n")
    observed.engine.synthesisExit = 0
    await $.command.run(command("test 二文目。"))
    await observed.idle()
    expect(await say($, "")).not.toContain("直前の失敗")
  })

  test("says what each engine failed with where the fallback did not read the sentence either", { options: { ...voicevox, engine: "command", command: "synth {out}", fallback: "irodori", irodoriUrl: "http://y", irodoriVoice: "" } }, async ($, on) => {
    const observed = host(on)
    observed.engine.synthesisExit = 3
    await $.session.start(start)
    await $.command.run(command("test 一文目。"))
    await observed.idle()
    expect(await say($, "")).toContain("直前の失敗      command: synth exited 3、irodori: 声が決まっていません\n")
  })

  test("an unknown command answers the list of them", { options: voicevox }, async ($, on) => {
    host(on)
    await $.session.start(start)
    expect(await say($, "volme 2")).toContain("volme というコマンドはありません\n\nコマンドの一覧")
    expect(await say($, "help")).toContain("/tts pin ")
  })
})

describe("/tts voice", () => {
  test("takes a voice by its name or its id, and says the names it changes between", { options: voicevox }, async ($, on) => {
    host(on)
    listVoices(on, FEW)
    const saved = savedSettings(on)
    await $.session.start(start)
    expect(await say($, "voice ずんだもん あまあま")).toBe("声: ずんだもん ノーマル → ずんだもん あまあま")
    expect(await say($, "voice つむぎ")).toBe("声: ずんだもん ノーマル → 春日部つむぎ ノーマル")
    expect(await say($, "voice 1")).toBe("声: ずんだもん ノーマル → ずんだもん あまあま")
    expect(saved).toEqual([{ "tts.voicevoxSpeaker": 1 }, { "tts.voicevoxSpeaker": 8 }, { "tts.voicevoxSpeaker": 1 }])
  })

  test("a name several voices share offers those, and one no voice has saves nothing", { options: voicevox }, async ($, on) => {
    host(on)
    listVoices(on, FEW)
    const saved = savedSettings(on)
    const opened = panes(on)
    await $.session.start(start)
    expect(await say($, "voice だれか")).toBe("voicevox に「だれか」という声はありません\n→ /tts voice で一覧から選ぶ")
    expect(await say($, "voice opus だれか")).toContain("→ /tts voice opus で一覧から選ぶ")
    expect(await say($, "voice 999")).toContain("「999」という声はありません")
    expect(saved).toEqual([])
    expect(await say($, "voice ずんだもん")).toBeUndefined()
    expect(opened).toEqual(["tts: 「ずんだもん」に合う声"])
    const offered = await openedPicker($)
    expect(offered.labels).toEqual(["ずんだもん ノーマル", "ずんだもん あまあま"])
    await offered.pick("ずんだもん あまあま")
    expect(saved).toEqual([{ "tts.voicevoxSpeaker": 1 }])
  })

  test("while the engine does not answer, an id is saved unchecked, and a name says why it cannot be", { options: voicevox }, async ($, on) => {
    host(on)
    on("http.fetch", () => {
      throw new Error("connection refused")
    })
    const saved = savedSettings(on)
    await $.session.start(start)
    const trouble = "voicevox: 応答しません（http://x）\n→ 起動するか、/tts config で URL を直す"
    expect(await say($, "voice ずんだもん")).toBe(trouble)
    expect(await say($, "voice")).toBe(trouble)
    expect(await say($, "voice 8")).toBe(`声: 3 番 → 8 番\n→ この声があるかは確かめていません\n→ ${trouble}`)
    expect(saved).toEqual([{ "tts.voicevoxSpeaker": 8 }])
  })

  test("a listing the engine refuses or garbles is an error, not a crash", { options: voicevox }, async ($, on) => {
    host(on)
    let text = "busy"
    let status = 503
    on("http.fetch", () => ({ value: { status, ok: status === 200, headers: {}, text } }))
    await $.session.start(start)
    expect(await say($, "voice")).toContain("声の一覧を取得できません（http://x/speakers が 503 を返しました）")
    status = 200
    text = "<html>"
    expect(await say($, "voice")).toContain("声の一覧を読み取れません（http://x/speakers）")
  })

  test("with a model's name first, sets, lists and removes the voice of that model alone", { options: byModel }, async ($, on) => {
    host(on)
    listVoices(on, FEW)
    const saved = savedSettings(on)
    panes(on, false)
    respondSilently(on)
    await $.session.start(start)
    for await (const _ of $.turn.step({ ...step, model: "claude-opus-5-5" })) { /* Opus is in use. */ }
    expect(await say($, "voice Sonnet ずんだもん あまあま")).toBe("sonnet の声: 共通の声 → ずんだもん あまあま")
    expect(await say($, "voice opus off")).toBe("opus の声: 春日部つむぎ ノーマル → 共通の声")
    expect(await say($, "voice haiku off")).toBe("haiku には専用の声がなく、いまも共通の声で読んでいます")
    expect(saved).toEqual([{ "tts.voicevoxModelSpeakers": "opus=8, opus-4-1=9, sonnet=1" }, { "tts.voicevoxModelSpeakers": "opus-4-1=9" }])
    // The voice the rest read with is saved, and that the model in use is not one of them is said.
    expect(await say($, "voice 1")).toBe("声: ずんだもん ノーマル → ずんだもん あまあま\n→ いまのモデルは opus 専用の声で読みます。変えるには /tts voice opus")
    // Without a pane, the choices are lines of text.
    expect(await say($, "voice opus")).toBe([
      "opus 専用の声（voicevox）  /tts voice opus <番号か名前>",
      "  off: opus 専用の声をやめて、共通の声に戻す",
      "  3: ずんだもん ノーマル",
      "  1: ずんだもん あまあま",
      "  8: 春日部つむぎ ノーマル  ← いま",
    ].join("\n"))
  })

  test("the picker goes on from the voices to the models, and from a model to its voices", { options: byModel }, async ($, on) => {
    const observed = host(on)
    listVoices(on, FEW)
    const saved = savedSettings(on)
    const opened = panes(on)
    await $.session.start(start)
    await $.command.run(command("voice"))
    await (await openedPicker($)).pick("モデルごとに声を変える")
    const models = await openedPicker($)
    expect(models.labels).toEqual([
      "fable     共通の声",
      "opus      春日部つむぎ ノーマル",
      "sonnet    共通の声",
      "haiku     共通の声",
      "opus-4-1  9 番",
    ])
    await models.pick("sonnet")
    const voices = await openedPicker($)
    // Sonnet has no voice of its own yet: nothing to go back from, and the pick starts at the voice it is read with.
    expect(voices.labels).toEqual(["ずんだもん ノーマル", "ずんだもん あまあま", "春日部つむぎ ノーマル"])
    expect(voices.value).toBe("3")
    await voices.pick("ずんだもん あまあま")
    expect(opened).toEqual(["tts: voicevox の声", "tts: モデルごとの声（voicevox）", "tts: sonnet 専用の声（voicevox）"])
    expect(saved).toEqual([{ "tts.voicevoxModelSpeakers": "opus=8, opus-4-1=9, sonnet=1" }])
    expect(observed.toasts).toEqual(["tts: sonnet の声: 共通の声 → ずんだもん あまあま"])
  })

  test("/tts model still runs, and takes the name of any model", { options: voicevox }, async ($, on) => {
    host(on)
    listVoices(on, FEW)
    const saved = savedSettings(on)
    const opened = panes(on)
    await $.session.start(start)
    expect(await say($, "model mythos 1")).toBe("mythos の声: 共通の声 → ずんだもん あまあま")
    expect(saved).toEqual([{ "tts.voicevoxModelSpeakers": "mythos=1" }])
    await $.command.run(command("model"))
    expect(opened).toEqual(["tts: モデルごとの声（voicevox）"])
  })
})

describe("the other settings", () => {
  test("no value opens the choices, and a pick saves and says the change", { options: { ...voicevox, mode: "final" } }, async ($, on) => {
    const observed = host(on)
    const saved = savedSettings(on)
    const opened = panes(on)
    await $.session.start(start)
    for (const [args, value, pick] of [["speed", "1.2", "1.5"], ["volume", "1", "1.25"], ["mode", "final", "notify"], ["summary", "off", "on"]] as const) {
      expect(await say($, args)).toBeUndefined()
      const offered = await openedPicker($)
      expect(offered.value).toBe(value)
      await offered.pick(pick)
    }
    expect(opened).toEqual(["tts: 速さ", "tts: 音量", "tts: 読むもの", "tts: 長い回答は要約だけ読む"])
    expect(saved).toEqual([{ "tts.speed": 1.5 }, { "tts.volume": 1.25 }, { "tts.mode": "notify" }, { "tts.summary": true }])
    expect(observed.toasts.at(-2)).toBe("tts: 読むもの: final → notify")
  })

  test("a phone, which draws no list to pick from, reads the choices and the command that takes one", { options: voicevox }, async ($, on) => {
    host(on)
    panes(on)
    await $.session.start(start)
    await $.command.run(command("volume"))
    const ui = await mountPicker($, "mobile")
    expect(await ui.find({ type: "Select" })).toBeUndefined()
    expect((await ui.find({ type: "Text" }))?.text).toContain("音量  /tts volume <値>\n  0.5 倍\n  0.75 倍\n  1 倍  ← いま")
    await ui.unmount()
  })

  test("/tts engine offers each engine with whether it reads, and a switch to one that does not says so", { options: { ...voicevox, irodoriUrl: "http://y", irodoriVoice: "", command: "", fallback: "irodori" } }, async ($, on) => {
    host(on)
    const saved = savedSettings(on)
    panes(on)
    await $.session.start(start)
    await $.command.run(command("engine"))
    expect((await openedPicker($)).labels).toEqual(["● voicevox（http://x）", "○ irodori: 声が決まっていません  予備", "○ command: コマンドが決まっていません"])
    expect(await say($, "engine irodori")).toBe("エンジン: voicevox → irodori\n→ irodori: 声が決まっていません\n→ /tts voice で選ぶ")
    expect(saved).toEqual([{ "tts.engine": "irodori" }])
  })

  test("a speed the engine in use does not take is saved, with a note", { options: { ...voicevox, engine: "command", command: "synth {out}" } }, async ($, on) => {
    host(on)
    const saved = savedSettings(on)
    await $.session.start(start)
    expect(await say($, "speed 1.5")).toBe("速さ: 1.2 → 1.5\n→ いまのエンジン command では効きません")
    expect(await say($, "voice 3")).toBe("エンジン command では声を選べません\n→ /tts config の「読み上げコマンド」で変える")
    expect(saved).toEqual([{ "tts.speed": 1.5 }])
  })

  test("a value /config refuses is said not to be saved", { options: voicevox }, async ($, on) => {
    host(on)
    on("config.set", () => ({ deny: "locked by policy" }))
    await $.session.start(start)
    expect(await say($, "speed 1.5")).toBe("保存できませんでした: locked by policy")
    expect(await say($, "off")).toBe("保存できませんでした: locked by policy")
  })

  test("/tts on says what keeps replies from being heard", { options: { ...voicevox, engine: "irodori", irodoriUrl: "http://y", irodoriVoice: "", enabled: false } }, async ($, on) => {
    host(on)
    savedSettings(on)
    await $.session.start(start)
    expect(await say($, "on")).toBe("オンにしました\n→ irodori: 声が決まっていません\n→ /tts voice で選ぶ")
  })
})

describe("/tts test", () => {
  test("reads with the voice of the model in use when the engine has no voice of its own", { options: { engine: "irodori", irodoriUrl: "http://x", irodoriVoice: "", irodoriModelVoices: "opus=a", player: "aplay" } }, async ($, on) => {
    const observed = host(on)
    on("session.model", () => ({ value: "claude-opus-5-5" }))
    respondSilently(on)
    await $.session.start(start)
    expect(await say($, "test")).toBe("テストの文を irodori で読みます\n→ 最初の1回は、モデルの読み込みで時間がかかることがあります")
    await observed.idle()
    const asked = observed.processes.filter(e => e.argv.includes("http://x/v1/audio/speech")).map(e => JSON.parse(e.input ?? "{}").voice)
    expect(asked).toEqual(["a"])
    // A model without a voice of its own still says what is missing.
    for await (const _ of $.turn.step({ ...step, model: "claude-sonnet-5" })) { /* Sonnet is in use. */ }
    expect(await say($, "test")).toBe("irodori: 声が決まっていません\n→ /tts voice で選ぶ")
  })

  test("says when formatting leaves nothing to read", { options: voicevox }, async ($, on) => {
    const observed = host(on)
    await $.session.start(start)
    expect(await say($, "test ---")).toBe("読む文がありません（コードブロック・表・URL は読みません）")
    await observed.idle()
    expect(observed.processes).toEqual([])
  })
})

describe("pins", () => {
  test("/tts pin keeps this project's engine and voice, which the changes after it go to", { options: { ...voicevox, irodoriUrl: "http://y" } }, async ($, on) => {
    const observed = host(on)
    listVoices(on, FEW)
    const saved = savedSettings(on)
    await $.session.start(start)
    expect(await say($, "unpin")).toBe("このフォルダは固定していません（/tts pin で固定します）")
    expect(await say($, "pin")).toBe("このフォルダに固定しました（voicevox・ずんだもん ノーマル）\n→ /tts engine と /tts voice は、このフォルダだけに効きます\n→ やめるには /tts unpin")
    expect(observed.stored.get("pins")).toEqual({ "/review": { engine: "voicevox", voices: { voicevox: "3" } } })
    expect(await say($, "pin")).toContain("もう固定しています")
    expect(await say($, "voice つむぎ")).toBe("声（このフォルダだけ）: ずんだもん ノーマル → 春日部つむぎ ノーマル")
    expect(await say($, "")).toContain("あり（エンジンと声はここだけの設定。解除は /tts unpin）")
    expect(saved).toEqual([])
    expect(await say($, "unpin")).toBe("固定をやめました: voicevox・春日部つむぎ ノーマル → voicevox・ずんだもん ノーマル")
    expect(observed.stored.get("pins")).toEqual({})
  })

  test("a pin holds for the project whatever directory its shell has moved to", { options: voicevox }, async ($, on) => {
    const observed = host(on)
    observed.stored.set("pins", { "/review": { engine: "voicevox", voices: { voicevox: "8" } } })
    // Where `!cd sub` leaves the shell: the module loaded again since goes by the project's root all the same.
    on("session.cwd", () => ({ value: "/review/sub" }))
    await $.session.start(start)
    await $.command.run(command("test 確認。"))
    await observed.idle()
    expect(observed.processes.flatMap(e => e.argv).filter(arg => arg.includes("/synthesis?"))).toEqual(["http://x/synthesis?speaker=8"])
  })

  test("a repository's pin holds in its worktrees, and is what /tts unpin removes there", { options: voicevox }, async ($, on) => {
    const observed = host(on)
    observed.place.root = "/repo/.claude/worktrees/fix"
    observed.place.repo = "/repo"
    observed.stored.set("pins", { "/repo": { engine: "voicevox", voices: { voicevox: "8" } }, "/other": { engine: "irodori", voices: {} } })
    await $.session.start(start)
    expect(await say($, "")).toContain("8 番")
    expect(await say($, "")).toContain("あり（/repo の固定。解除は /tts unpin）")
    expect(await say($, "unpin")).toContain("/repo の固定をやめました: ")
    expect(observed.stored.get("pins")).toEqual({ "/other": { engine: "irodori", voices: {} } })
  })

  test("a session moved to another directory reads as that one is pinned from the next prompt", { options: voicevox }, async ($, on) => {
    const observed = host(on)
    on("prompt.submit", (_, e) => ({ text: e.text }))
    observed.stored.set("pins", { "/elsewhere": { engine: "voicevox", voices: { voicevox: "8" } } })
    await $.session.start(start)
    observed.place.root = "/elsewhere"
    await $.prompt.submit({ text: "続けて", origin: { kind: "composer" }, wait: false })
    await $.command.run(command("test 確認。"))
    await observed.idle()
    expect(observed.processes.flatMap(e => e.argv).filter(arg => arg.includes("/synthesis?"))).toEqual(["http://x/synthesis?speaker=8"])
  })
})

describe("/config", () => {
  test("/tts config opens it at the terminal, and elsewhere lists its rows as it takes them", { options: voicevox }, async ($, on) => {
    const observed = host(on)
    observed.clock.isElapsing = true
    observed.menu.rows = [
      { key: "tts.speed", label: "速さ", value: 1.2, kind: "number" },
      { key: "tts.modelPrompt", label: "Claude への指示", value: "長い文".repeat(30), kind: "text" },
      { key: "theme", label: "Theme", value: "dark", kind: "choice" },
    ]
    const ran: string[] = []
    let surfaces: ("terminal" | "mobile")[] = ["terminal"]
    on("session.surfaces", () => ({ value: surfaces }))
    on("command.run", { command: "config" }, (_, e) => {
      ran.push(e.command)
      return {}
    })
    await $.session.start(start)
    expect(await say($, "config")).toBe("設定を開きます。tts と打つと、読み上げの設定だけになります")
    await settle()
    expect(ran).toEqual(["config"])
    surfaces = ["mobile"]
    const listed = (await say($, "config")) ?? ""
    expect(listed).toContain("  速さ             tts.speed=1.2\n  Claude への指示  tts.modelPrompt=長い文")
    expect(listed).not.toContain("theme")
    // What fits a line of an 80-column terminal, a long value cut to it.
    expect(listed.split("\n").filter(line => cellsOf(line) > 75)).toEqual([])
    // Asked from a phone, it is not opened on the terminal the session also draws on.
    surfaces = ["terminal", "mobile"]
    const remote = { ...command("config"), origin: { kind: "bridge" as const } }
    expect((await $.command.run(remote)).text).toContain("tts.speed=1.2")
    expect(ran).toEqual(["config"])
  })

  test("a value nothing could be read with is refused there, and any other goes through", { options: voicevox }, async ($, on) => {
    host(on)
    const saved = savedSettings(on)
    await $.session.start(start)
    const set = (key: string, value: string | number) => $.config.set({ key, value, previous: "", origin: { kind: "composer" }, provider: { plugin: "tts", tier: "user" } })
    expect(await set("tts.speed", -1)).toEqual({ deny: "0 より大きく 4 までの数にしてください（1 が等倍）" })
    expect(await set("tts.command", "say hello")).toEqual({ deny: "書き出す wav のパスになる {out} を入れてください" })
    await set("tts.speed", 2)
    expect(saved).toEqual([{ "tts.speed": 2 }])
  })

  test("its rows are the ones in use here, a pinned one named as the others'", { options: voicevox }, async ($, on) => {
    const observed = host(on)
    observed.stored.set("pins", { "/review": { engine: "voicevox", voices: { voicevox: "8" } } })
    on("config.describe", (_, e) => ({ label: e.label, description: e.description, isHidden: e.isHidden }))
    await $.session.start(start)
    const described = (key: string, label: string) => $.config.describe({ key, label, isHidden: false, provider: { plugin: "tts", tier: "user" } })
    expect(await described("tts.voicevoxSpeaker", "VOICEVOX の声（番号）")).toMatchObject({ label: "他フォルダの VOICEVOX の声", isHidden: false })
    expect(await described("tts.irodoriVoice", "Irodori の声")).toMatchObject({ isHidden: true })
    expect(await described("tts.speed", "速さ")).toMatchObject({ label: "速さ", isHidden: false })
  })
})

// What an app or `claude -p` runs has no `/config` rows for a mod's settings, and `$.config.set` rejects a key without one.
describe("in a session without the settings' rows", () => {
  const locked = "このセッションからは、全フォルダ共通の設定を変えられません\n→ ターミナルの Claude Code で同じコマンドを打つと、ここにもすぐ効きます"

  test("a command that would change a setting says where it can be, and offers nothing to pick", { options: voicevox }, async ($, on) => {
    const observed = host(on)
    observed.menu.rows = []
    const saved = savedSettings(on)
    const opened = panes(on)
    on("session.surfaces", () => ({ value: ["desktop"] }))
    await $.session.start(start)
    for (const args of ["on", "speed", "speed 2", "mode final", "summary", "volume 1", "voice opus", "voice opus 3", "model", "config"]) expect(await say($, args)).toBe(locked)
    expect(await say($, "off")).toBe(`${locked}\n→ いまの読み上げを止めるだけなら /tts stop`)
    for (const args of ["engine", "engine irodori", "voice", "voice 1"]) {
      expect(await say($, args)).toBe(`${locked}\n→ エンジンと声は、/tts pin でこのフォルダに固定すれば、ここで変えられます`)
    }
    expect([saved, opened]).toEqual([[], []])
  })

  test("the engine and the voice change there once pinned", { options: { ...voicevox, irodoriUrl: "http://y", irodoriVoice: "a" } }, async ($, on) => {
    const observed = host(on)
    observed.menu.rows = []
    listVoices(on, FEW)
    panes(on)
    await $.session.start(start)
    await $.command.run(command("pin"))
    expect(await say($, "voice")).toBeUndefined()
    await (await openedPicker($, "desktop")).pick("春日部つむぎ ノーマル")
    expect(observed.toasts).toEqual(["tts: 声（このフォルダだけ）: ずんだもん ノーマル → 春日部つむぎ ノーマル"])
    expect(await say($, "engine irodori")).toBe("エンジン（このフォルダだけ）: voicevox → irodori")
    expect(observed.stored.get("pins")).toEqual({ "/review": { engine: "irodori", voices: { voicevox: "8" } } })
    expect(await say($, "speed 2")).toBe(locked)
  })
})

test("the words after /tts complete as they are typed, voices by the names the engine lists", { options: byModel }, async ($, on) => {
  host(on)
  let isUp = false
  let asked = 0
  on("http.fetch", () => {
    asked += 1
    if (!isUp) throw new Error("connection refused")
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify([{ name: "ずんだもん", styles: [{ id: 3, name: "ノーマル" }] }]) } }
  })
  on("prompt.autocomplete", () => ({ suggestions: [{ text: "beneath" }] }))
  await $.session.start(start)
  // The kit's types leave this event out of `$`, which raises it all the same.
  const prompt = $.prompt as unknown as { autocomplete: (input: PromptAutocompleteInput) => Promise<PromptAutocompleteResult> }
  const completed = async (text: string) => {
    const at = text.lastIndexOf(" ") + 1
    const { suggestions } = await prompt.autocomplete({ text, cursor: text.length, token: text.slice(at), start: at })
    return suggestions.map(row => row.text)
  }
  expect(await completed("/tts sp")).toEqual(["beneath", "speed"])
  expect(asked).toBe(0)
  // The engine is asked again while it does not answer, and once it has, no more.
  expect(await completed("/tts voice ずん")).toEqual(["beneath"])
  isUp = true
  expect(await completed("/tts voice ずんだ")).toEqual(["beneath", "3"])
  expect(await completed("/tts voice opus ずんだも")).toEqual(["beneath", "3"])
  expect(asked).toBe(2)
  // Another command's words are its own.
  expect(await completed("/other sp")).toEqual(["beneath"])
})
