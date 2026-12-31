import type { Picker, PickerOption } from "../types"

import { optionLine } from "./settings"

/** How many choices one list holds: Claude Code refuses a Select with more than 64, the rows leading elsewhere among them. */
const PAGE_SIZE = 60
/** With more choices than this, the ones in groups (a character's voices) are opened by their group first. */
const GROUPED_OVER = 20

// The values of the rows that open another list; the rest of `value` says which.
const GROUP = "tts:group:"
const PAGE = "tts:page:"
const GROUPS = "tts:groups"
/** The choice after the voices that opens the models, each to be given a voice of its own. */
export const MODELS_ROW: PickerOption = { value: "tts:models", label: "モデルごとに声を変える" }

/** The choices of `shown` as one list to draw: where they are many, by their group or a page at a time. */
export function pickerView(shown: Picker): { key: string; rows: PickerOption[]; value: string | undefined } {
  const rows = choicesIn(shown)
  const current = rows.find(row => row.value === shown.value) ?? rows.find(row => row.value === GROUP + groupOf(shown))
  const last = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1)
  const page = Math.min(last, shown.page ?? Math.floor(Math.max(0, current === undefined ? 0 : rows.indexOf(current)) / PAGE_SIZE))
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  return {
    key: [shown.action, shown.model, shown.group, String(page)].filter(part => part !== undefined).join("-"),
    rows: [
      ...(page === 0 ? [] : [{ value: `${PAGE}${page - 1}`, label: `← 前の ${PAGE_SIZE} 件` }]),
      ...visible,
      ...(page === last ? [] : [{ value: `${PAGE}${page + 1}`, label: `→ 次の ${Math.min(PAGE_SIZE, rows.length - (page + 1) * PAGE_SIZE)} 件` }]),
      ...(shown.group === undefined ? [] : [{ value: GROUPS, label: "← 話者の一覧に戻る" }]),
    ],
    value: current !== undefined && visible.includes(current) ? current.value : undefined,
  }
}

/** `shown` as text, for where no list can be drawn: the command that takes a choice, and the choices. */
export function pickerText({ title, usage, options, value }: Picker): string {
  const choices = options.filter(option => option.value !== MODELS_ROW.value)
  return [`${title}  ${usage}`, ...choices.map(option => optionLine(option, value))].join("\n")
}

/** The list a row opens in place of `shown`; undefined for a choice. */
export function turnTo(shown: Picker, row: string): Picker | undefined {
  if (row.startsWith(PAGE)) return { ...shown, page: Number(row.slice(PAGE.length)) }
  if (row.startsWith(GROUP)) return { ...shown, group: row.slice(GROUP.length), page: undefined }
  if (row === GROUPS) return { ...shown, group: undefined, page: undefined }
  return undefined
}

/** The choices of the group opened, or all of them; where they are many, each group of several is one row. */
function choicesIn({ options, group }: Picker): PickerOption[] {
  if (group !== undefined) return options.filter(option => option.group === group)
  if (options.length <= GROUPED_OVER) return options
  const sizes = new Map<string, number>()
  for (const option of options) if (option.group !== undefined) sizes.set(option.group, (sizes.get(option.group) ?? 0) + 1)
  const opened = new Set<string>()
  return options.flatMap(option => {
    const size = option.group === undefined ? 1 : sizes.get(option.group)!
    if (option.group === undefined || size === 1) return [option]
    if (opened.has(option.group)) return []
    opened.add(option.group)
    return [{ value: GROUP + option.group, label: `${option.group}（${size}種類）` }]
  })
}

function groupOf({ options, value }: Picker): string | undefined {
  return options.find(option => option.value === value)?.group
}
