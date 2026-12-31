import { findProgramCommand } from "../platform"
import { TITLES } from "../titles"
import { type Engine, type LoadedEngine, NotSetUp } from "./engine"

/** Any command: argv split on spaces, `{out}` the wav to write, the text on stdin. */
export const command: Engine = {
  load: (options, isWindows = false) => {
    const template = String(options.command)
    const program = template.split(/\s+/).find(Boolean)
    const trouble: LoadedEngine["trouble"] = {
      unset: ["コマンドが決まっていません", `/config の「${TITLES.command}」に書く`],
      down: [`${program} が見つかりません`, `入れるか、/config の「${TITLES.command}」を直す`],
    }
    return {
      voice: template || "(unset)",
      location: template,
      trouble,
      isSpeedIgnored: true,
      probe: program === undefined ? undefined : findProgramCommand(program, isWindows),
      synthesis: (text, out) => {
        const argv = template.split(/\s+/).filter(Boolean).map(arg => arg.replaceAll("{out}", out))
        if (argv.length === 0) throw new NotSetUp(trouble.unset)
        return [{ argv, stdin: text }]
      },
    }
  },
}
