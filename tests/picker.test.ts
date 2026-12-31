import { describe, expect, test } from "claude-code/testing"

import { MODELS_ROW, pickerText, pickerView, turnTo } from "../hooks/picker"
import type { Picker, PickerOption } from "../types"

/** Characters of `styles` voices each, numbered from 0. */
function voicesOf(styles: readonly number[]): PickerOption[] {
  let id = 0
  return styles.flatMap((count, name) => Array.from({ length: count }, () => ({ value: String(id++), label: `話者${name} ${id}`, group: `話者${name}` })))
}
const shown = (options: PickerOption[], value = "0"): Picker => ({ action: "voice", title: "声", usage: "/tts voice <番号か名前>", options, value })
const labels = (picker: Picker) => pickerView(picker).rows.map(row => row.label)

describe("pickerView", () => {
  test("a few voices are one list, however they are grouped", async () => {
    const view = pickerView(shown([...voicesOf([2, 1]), MODELS_ROW], "2"))
    expect(view.rows.map(row => row.value)).toEqual(["0", "1", "2", MODELS_ROW.value])
    expect(view.value).toBe("2")
  })

  test("many voices are listed by character, the one in use marked by its character's row, and open to its styles", async () => {
    const picker = shown([...voicesOf([20, 1, 3]), MODELS_ROW], "22")
    expect(labels(picker)).toEqual(["話者0（20種類）", "話者1 21", "話者2（3種類）", "モデルごとに声を変える"])
    const { rows, value } = pickerView(picker)
    expect(value).toBe(rows[2]?.value)

    const styles = turnTo(picker, rows[2]!.value)!
    expect(pickerView(styles).rows.map(row => row.label)).toEqual(["話者2 22", "話者2 23", "話者2 24", "← 話者の一覧に戻る"])
    expect(pickerView(styles).value).toBe("22")
    expect(turnTo(styles, pickerView(styles).rows[3]!.value)).toEqual({ ...picker, group: undefined, page: undefined })
  })

  test("a list longer than Claude Code takes is turned by rows of its own, starting where the value in use is", async () => {
    const options = Array.from({ length: 130 }, (_, id) => ({ value: String(id) }))
    const picker = shown(options, "125")
    const last = pickerView(picker)
    expect(last.value).toBe("125")
    expect(last.rows[0]?.label).toBe("← 前の 60 件")
    const middle = pickerView(turnTo(picker, last.rows[0]!.value)!)
    expect(middle.rows.length).toBe(62)
    expect(middle.rows.at(-1)?.label).toBe("→ 次の 10 件")
    expect(middle.value).toBeUndefined()
    expect(middle.key).not.toBe(last.key)
  })

  test("a choice is no turn to another list", async () => {
    const picker = shown(voicesOf([2]))
    expect(turnTo(picker, "1")).toBeUndefined()
    expect(turnTo(picker, MODELS_ROW.value)).toBeUndefined()
  })
})

test("where no list can be drawn, every choice is a line with what the command takes", async () => {
  expect(pickerText(shown([{ value: "0", label: "ずんだもん" }, { value: "sample" }, MODELS_ROW]))).toBe("声  /tts voice <番号か名前>\n  0: ずんだもん  ← いま\n  sample")
})
