import { expect, test } from "claude-code/testing"

import { cellsOf, padCells, shorten, twoColumns } from "../hooks/columns"

test("Japanese takes two cells a character, so columns line up beside Latin text", async () => {
  expect(cellsOf("速さ 1.1")).toBe(8)
  expect(padCells("声", 4)).toBe("声  ")
  expect(padCells("長い名前", 4)).toBe("長い名前")
  expect(twoColumns([["速さ", "1.1 倍"], ["voice", "ずんだもん\n→ 直し方"]])).toEqual([
    "  速さ   1.1 倍",
    "  voice  ずんだもん",
    "         → 直し方",
  ])
})

test("a long text is cut to one line of the width given, by whole characters", async () => {
  expect(shorten("一行目\n  二行目", 13)).toBe("一行目 二行目")
  expect(shorten("一行目\n  二行目", 12)).toBe("一行目 二行…")
  expect(shorten("😀😀😀😀", 5)).toBe("😀😀…")
})
