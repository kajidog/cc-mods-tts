import type { PluginOptions } from "claude-code"
import { expect, test } from "claude-code/testing"

import { pinAt, pinnedOptions, toPins } from "../hooks/pins"

const options = { engine: "irodori", irodoriVoice: "a", voicevoxSpeaker: 3 } as PluginOptions

test("a pin overrides the engine and each engine's voice", async () => {
  const pinned = pinnedOptions(options, { engine: "voicevox", voices: { voicevox: "8", irodori: "b" } })
  expect(pinned).toEqual({ engine: "voicevox", irodoriVoice: "b", voicevoxSpeaker: 8 })
})

test("no pin leaves the options as they are", async () => {
  expect(pinnedOptions(options, undefined)).toBe(options)
})

test("stored pins keep only known engines", async () => {
  expect(toPins({ "/a": { engine: "voicevox", voices: {} }, "/b": { engine: "gone", voices: {} }, "/c": 1 })).toEqual({
    "/a": { engine: "voicevox", voices: {} },
  })
  expect(toPins(undefined)).toEqual({})
})

test("the pin in effect is the project's own, else its repository's, which its worktrees share", async () => {
  const pins = toPins({ "/repo": { engine: "irodori", voices: {} }, "/repo/app": { engine: "command", voices: {} } })
  expect(pinAt(pins, { root: "/repo/app", repo: "/repo" })).toEqual({ directory: "/repo/app", pin: pins["/repo/app"] })
  expect(pinAt(pins, { root: "/repo/.claude/worktrees/fix", repo: "/repo" })).toEqual({ directory: "/repo", pin: pins["/repo"] })
  expect(pinAt(pins, { root: "/elsewhere" })).toBeUndefined()
})
