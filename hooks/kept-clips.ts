import type { EngineInterface } from "claude-code"

// The clips of fixed phrases (notices), kept between sessions and reloads in the plugin's data folder,
// each under a name made of what its sound depends on. They are only ever touched through `$.fs`: a
// session copies one into its own audio directory to play it, and copies a clip it synthesized in.

/** Changed when what a kept clip holds changes: the clips kept before are never read again, and go in time. */
const VERSION = 1
/** How many clips are kept; past it the oldest go as a session starts. */
export const MAX_KEPT = 200
/** A part copied this long ago is one a session stopped copying. */
const STALE_PART_MS = 3_600_000

/** Where clips are kept: a folder of the plugin's data folder; undefined where Claude Code gives it none. */
export async function keptFolder($: EngineInterface): Promise<string | undefined> {
  const data = (await $.process.hookEnv().catch(() => undefined))?.CLAUDE_PLUGIN_DATA
  if (data === undefined || data === "") return undefined
  const separator = data.includes("\\") && !data.includes("/") ? "\\" : "/"
  return `${data.replace(/[\\/]+$/, "")}${separator}notices`
}

/**
 * The name a clip of `text` is kept under: `sound` is what the engine's audio depends on
 * (LoadedEngine.sound), `isPadded` whether the player's trim pads its end.
 */
export function keptName(sound: string, isPadded: boolean, text: string): string {
  return `${hash128(JSON.stringify([VERSION, sound, isPadded, text]))}.wav`
}

/**
 * 128 bits of `text` as hex (cyrb128, public domain): no cryptographic hash is needed to tell a few
 * hundred phrases apart, and this one is worked out at once, where crypto.subtle answers later.
 */
function hash128(text: string): string {
  let [h1, h2, h3, h4] = [1779033703, 3144134277, 1013904242, 2773480762]
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    h1 = h2 ^ Math.imul(h1 ^ code, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ code, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ code, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ code, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  h1 ^= h2 ^ h3 ^ h4
  h2 ^= h1
  h3 ^= h1
  h4 ^= h1
  return [h1, h2, h3, h4].map(part => (part >>> 0).toString(16).padStart(8, "0")).join("")
}

/** Copies the clip kept as `name` to `file`; false where none is kept (or it cannot be read). */
export async function takeKept($: EngineInterface, folder: string, name: string, file: string): Promise<boolean> {
  return $.fs.copy(join(folder, name), file).then(
    () => true,
    () => false,
  )
}

/**
 * Keeps `file` as `name`: copied beside it under a name of its own first, then moved in one step, so a
 * session reading it never finds half a clip, and two sessions keeping it at once leave one whole.
 */
export async function keep($: EngineInterface, folder: string, name: string, file: string): Promise<void> {
  const part = join(folder, `${name}.${crypto.randomUUID()}.part`)
  try {
    await $.fs.copy(file, part)
    await $.fs.rename(part, join(folder, name))
  } catch (error) {
    await $.fs.remove(part).catch(() => undefined)
    throw error
  }
}

/** Removes the parts a session left copying, and the oldest clips past MAX_KEPT. */
export async function evictKept($: EngineInterface, folder: string, now: number): Promise<void> {
  const files = (await $.fs.list(folder).catch(() => [])).filter(entry => entry.kind === "file")
  const stale = files.filter(entry => entry.name.endsWith(".part") && now - entry.mtimeMs > STALE_PART_MS)
  const oldest = files.filter(entry => entry.name.endsWith(".wav")).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(MAX_KEPT)
  await Promise.all([...stale, ...oldest].map(entry => $.fs.remove(join(folder, entry.name)).catch(() => undefined)))
}

/** How many clips are kept. */
export async function countKept($: EngineInterface, folder: string): Promise<number> {
  return (await $.fs.list(folder).catch(() => [])).filter(entry => entry.kind === "file" && entry.name.endsWith(".wav")).length
}

/** Removes every clip kept, and the parts being copied; gives how many clips were removed. */
export async function clearKept($: EngineInterface, folder: string): Promise<number> {
  const files = (await $.fs.list(folder).catch(() => [])).filter(entry => entry.kind === "file" && /\.(wav|part)$/.test(entry.name))
  const removed = await Promise.all(
    files.map(entry =>
      $.fs.remove(join(folder, entry.name)).then(
        () => entry.name.endsWith(".wav"),
        () => false,
      ),
    ),
  )
  return removed.filter(Boolean).length
}

function join(folder: string, name: string): string {
  return `${folder}${folder.includes("\\") && !folder.includes("/") ? "\\" : "/"}${name}`
}
