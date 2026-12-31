import type { ConfigRow, On, ProcessSpawnRequest, TurnStepResult } from "claude-code"

// What the tests of the hooks share: the host beneath the mod, and the events it raises.

export const start = { cwd: "/review", surface: "terminal" as const, isInteractive: true }
export const command = (args: string) => ({ command: "tts", args, origin: { kind: "composer" as const }, presentation: { isFullscreen: false, columns: 80 } })
export const completed = (answer: string) => ({ turnId: "turn", answer, reason: "answer" as const, durationMs: 1, isAborted: false })
export const step = { turnId: "turn", index: 0, model: "test", messageCount: 1 }
export const stepResult: TurnStepResult = { turnId: "turn", index: 0, answer: "", toolUses: [], stopReason: "end_turn", usage: null }

/** No commands or audio actually run; tests inspect the requests sent to the host. */
export function host(on: On, blockedInput?: string, isWindows = false) {
  const commands: string[][] = []
  const processes: ProcessSpawnRequest[] = []
  let directories = 0
  let onStarted: () => void = () => {}
  const started = new Promise<void>(resolve => { onStarted = resolve })
  const cancelled: string[] = []
  // The exit code of the floor's commands; every one succeeds unless a test says otherwise.
  // "block" waits until the command is cancelled, or until `unblock` lets every blocked one succeed: another session has the floor.
  // `isMarked` false plays a player that exits 75 or 76 itself, saying nothing of the floor.
  // `playError` is what starting the next player throws, once, as a player that cannot run does.
  const unblocked: (() => void)[] = []
  const floor = {
    exit: (_kind: "acquire" | "play", _argv: readonly string[]): number | "block" => 0,
    isMarked: true,
    playError: undefined as Error | undefined,
    unblock: () => {
      for (const resolve of unblocked.splice(0)) resolve()
    },
  }
  // Where the session runs, the repository holding it, and what `$.store` keeps across sessions; a test changes them.
  const place = { root: "/review", repo: undefined as string | undefined }
  const stored = new Map<string, unknown>()
  on("session.start", () => ({ cwd: "/review" }))
  on("session.root", () => ({ value: place.root }))
  on("session.repo", () => ({ value: place.repo === undefined ? null : { root: place.repo, remote: null, internal: false, name: null } }))
  on("env.get", () => ({ value: isWindows ? "Windows_NT" : undefined }))
  on("session.end", (_, e) => ({ sessionId: e.sessionId }))
  on("classic.SessionStart", () => ({}))
  on("store.get", (_, e) => ({ value: stored.get(e.key) }))
  on("store.set", (_, e) => {
    stored.set(e.key, e.value)
    return { value: undefined }
  })
  on("command.register", () => ({ value: { command: "tts" } }))
  // What `/config` lists: the mod's settings in a terminal session; a test empties it for one an app runs, or fills it.
  const menu = { rows: [{ key: "tts.speed", label: "速さ", value: 1.1, kind: "number" }] as Pick<ConfigRow, "key" | "label" | "value" | "kind">[] }
  on("config.list", () => ({ value: menu.rows as ConfigRow[] }))
  const statuses: (string | undefined)[] = []
  const toasts: string[] = []
  on("ui.status", (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  on("ui.toast", (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on("ui.log", () => ({ value: undefined }))
  on("ui.invalidate", () => ({ value: undefined }))
  // Rows placed under answers, and clips Claude Code was handed to play (the player `claude`).
  // `audio.block` holds each clip until its playback is stopped.
  const placed: string[] = []
  on("ui.place", (_, e) => {
    placed.push(e.id)
    return { value: { isPlaced: true as const, requestId: `row-${e.id}` } }
  })
  const audio = { block: false, played: [] as { base64: string | undefined; mime: string | undefined; gain: number | undefined }[], stopped: 0 }
  on("audio.play", async (_, e, next) => {
    audio.played.push({ base64: e.clip.base64, mime: e.clip.mime, gain: e.gain })
    if (audio.block) {
      await new Promise<void>(resolve => next.signal.addEventListener("abort", () => resolve()))
      audio.stopped += 1
    }
    return { value: undefined }
  })
  on("turn.start", (_, e) => ({ turnId: e.turnId }))
  on("turn.complete", (_, e) => ({ text: e.answer }))
  on("session.state", (_, e) => ({ status: e.status }))
  // A test may hold the engine check's answer and the removal of audio files, and make synthesis fail.
  // `isStreamRefused` has a stream play nothing, as an engine without streaming does; `streamExit` and
  // `streamStderr` are what a stream that plays ends with, the stderr written as it starts.
  const engine = {
    check: Promise.resolve(),
    cleanup: Promise.resolve(),
    synthesisExit: 0,
    queryExit: 0,
    isStreamRefused: false,
    streamExit: 0,
    streamStderr: "",
    /** What a removal through Claude Code rejects with; undefined removes. */
    removeError: undefined as Error | undefined,
  }
  on("process.run", async (_, e) => {
    commands.push([...e.argv])
    if (e.argv[3] === "probe") await engine.check
    let stdout = ""
    if (e.argv[0] === "mktemp") stdout = `/tmp/claude-tts-test${++directories}\n`
    else if (e.argv.at(-1)?.includes("CreateDirectory")) stdout = `C:\\Users\\日本語 Test\\Temp\\claude-tts-test${++directories}\r\n`
    else if (e.argv.at(-1)?.includes("Get-Command ffplay")) stdout = "powershell\r\n"
    return { value: { exitCode: 0, stdout, stderr: "", isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // Files removed through Claude Code, in the order asked; the audio files of clips are, with no command run.
  // The engine resolves each path by the rules of the machine running the test (`/tmp/x` is `D:\tmp\x` on
  // Windows), so they are kept with `/` for separators and compared by their ends.
  const removed: string[] = []
  on("fs.remove", async (_, e) => {
    removed.push(e.path.replaceAll("\\", "/"))
    await engine.cleanup
    if (engine.removeError !== undefined) throw engine.removeError
    return { value: undefined }
  })
  // The host's clock, which a test moves on by hand; what waits for a time is never called unless `isElapsing`.
  const clock = { now: 1_000_000, isElapsing: false }
  on("clock.after", () => (clock.isElapsing ? { value: undefined } : new Promise<{ value: undefined }>(() => {})))
  on("clock.now", () => ({ value: clock.now }))
  on("process.spawn", async function* (_, e, next) {
    processes.push(e)
    if (e.argv[0] === "synth" && engine.synthesisExit !== 0) return { value: { code: engine.synthesisExit, signal: null } }
    const isStream = e.argv.includes("tts-stream")
    if (isStream && !engine.isStreamRefused && engine.streamStderr !== "") yield { stream: "stderr" as const, text: engine.streamStderr }
    const kind = floorKind(e.argv)
    if (kind === "play" && floor.playError !== undefined) {
      const error = floor.playError
      floor.playError = undefined
      throw error
    }
    if (kind !== undefined) {
      const code = floor.exit(kind, e.argv)
      if (code === "block") {
        if (kind === "acquire") yield { stream: "stderr" as const, text: "tts-floor: taken\n" }
        const isReleased = await new Promise<boolean>(resolve => {
          next.signal.addEventListener("abort", () => resolve(false))
          unblocked.push(() => resolve(true))
        })
        return { value: isReleased ? { code: 0, signal: null } : { code: null, signal: "SIGTERM" } }
      }
      if (code !== 0 && kind === "play" && floor.isMarked) yield { stream: "stderr" as const, text: "tts-floor: yielded\n" }
      if (code !== 0) return { value: { code, signal: null } }
    }
    if (e.argv.includes("tts-base64")) yield { stream: "stdout" as const, text: "UklGRg==" }
    if (e.argv[0] === "curl" && e.argv.some(arg => arg.includes("/audio_query"))) {
      if (engine.queryExit !== 0) return { value: { code: engine.queryExit, signal: null } }
      yield { stream: "stdout" as const, text: '{"speedScale":1}' }
    }
    if (e.argv.includes("tts-stream") && engine.isStreamRefused) {
      yield { stream: "stderr" as const, text: "tts-stream: refused\n" }
      return { value: { code: 74, signal: null } }
    }
    if (isStream && engine.streamExit !== 0) return { value: { code: engine.streamExit, signal: null } }
    if (blockedInput !== undefined && e.input === blockedInput) {
      onStarted()
      await new Promise<void>(resolve => next.signal.addEventListener("abort", resolve))
      cancelled.push(e.input)
      return { value: { code: null, signal: "SIGTERM" } }
    }
    return { value: { code: 0, signal: null } }
  })
  return {
    commands, processes, started, cancelled, floor, clock, engine, statuses, toasts, placed, audio, removed, place, stored, menu,
    /** Waits until synthesis and playback stop asking the host for anything. */
    idle: async () => {
      for (let seen = -1; seen !== commands.length + processes.length + removed.length;) {
        seen = commands.length + processes.length + removed.length
        await settle()
      }
    },
    spoken: () => processes.filter(e => e.argv[0] === "synth").map(e => e.input),
    /** The priority and wait limit of each wait for the floor. */
    waits: () => processes.filter(e => floorKind(e.argv) === "acquire").map(e => e.argv.slice(5, 7)),
    /** The priority of each clip played on the floor. */
    plays: () => processes.filter(e => floorKind(e.argv) === "play").map(e => e.argv[5]),
  }
}

/** Which of the floor's commands a Unix spawn is: the wait for it, or a clip played holding it. */
export function floorKind(argv: readonly string[]): "acquire" | "play" | undefined {
  if (argv[0] !== "sh" || argv[3] !== "tts-floor") return undefined
  return argv[2]?.includes("trap ") ? "acquire" : "play"
}

// Drain promise continuations without real timers or audio.
export async function settle() {
  for (let i = 0; i < 200; i++) await Promise.resolve()
}

/** Responses with no text: a step only names the model in use. */
export function respondSilently(on: On) {
  on("turn.step", async function* (_, e) {
    yield { kind: "stop", ref: 1, stopReason: "end_turn", usage: null }
    return { ...stepResult, turnId: e.turnId, index: e.index }
  })
}
