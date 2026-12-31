/** Characters a terminal draws in two cells: East Asian wide and full-width ones, and emoji. */
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u

/** How many cells of a terminal `text` takes. */
export function cellsOf(text: string): number {
  let cells = 0
  for (const character of text) cells += WIDE.test(character) ? 2 : 1
  return cells
}

/** `text` with spaces after it up to `cells`. */
export function padCells(text: string, cells: number): string {
  return text + " ".repeat(Math.max(0, cells - cellsOf(text)))
}

/** Rows of a name and what it holds, lined up in two columns; a further line of a value goes beneath its first. */
export function twoColumns(rows: readonly (readonly [name: string, value: string])[]): string[] {
  const width = Math.max(0, ...rows.map(([name]) => cellsOf(name))) + 2
  return rows.flatMap(([name, value]) => value.split("\n").map((line, index) => `  ${padCells(index === 0 ? name : "", width)}${line}`))
}

/** `text`, and beneath it a line for each of what else there is to know or to do. */
export function noted(text: string, ...notes: readonly string[]): string {
  return [text, ...notes].join("\n→ ")
}

/** `text` on one line, cut to `cells`. */
export function shorten(text: string, cells: number): string {
  const line = text.replace(/\s+/g, " ").trim()
  if (cellsOf(line) <= cells) return line
  let cut = ""
  // The cut is marked by one more character.
  let taken = 1
  for (const character of line) {
    taken += cellsOf(character)
    if (taken > cells) break
    cut += character
  }
  return `${cut}…`
}
