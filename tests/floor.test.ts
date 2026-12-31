import { expect, test } from "claude-code/testing"

import { acquireCommand, FLOOR_TAKEN } from "../hooks/floor"

test("a wait limit below a second is still a limit, and 0 alone waits without one", () => {
  expect(acquireCommand(false, "id", 0, 0.5).at(-1)).toBe("1")
  expect(acquireCommand(false, "id", 0, 0).at(-1)).toBe("0")
  expect(acquireCommand(true, "id", 0, 0.5).at(-1)).toContain("$limit = 1;")
})

test("a wait says so on every system", () => {
  for (const isWindows of [false, true]) expect(acquireCommand(isWindows, "id", 0, 0).join("\n")).toContain(FLOOR_TAKEN)
})
