import { command } from "./command"
import type { Engine } from "./engine"
import { irodori } from "./irodori"
import { voicevox } from "./voicevox"

export { NotSetUp } from "./engine"
export type { Engine, LoadedEngine, Step, Trouble } from "./engine"

/** Every engine by the name `/tts engine` and the `engine` setting take. */
export const ENGINES = { voicevox, irodori, command } satisfies Record<string, Engine>

export type EngineName = keyof typeof ENGINES
