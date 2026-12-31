import { findProgramCommand } from "../platform"
import { type Engine, UnsetError } from "./engine"

/** Any command: argv split on spaces, `{out}` the wav to write, the text on stdin. */
export const command: Engine = {
  load: (options, isWindows = false) => {
    const template = String(options.command)
    const program = template.split(/\s+/).find(Boolean)
    return {
      voice: template || "(unset)",
      location: template || "（未設定）",
      probe: program === undefined ? undefined : findProgramCommand(program, isWindows),
      synthesis: (text, out) => {
        const argv = template.split(/\s+/).filter(Boolean).map(arg => arg.replaceAll("{out}", out))
        if (argv.length === 0) throw new UnsetError("コマンドが未設定です（/config の「TTS: コマンド」に書いてください）")
        return [{ argv, stdin: text }]
      },
    }
  },
}
