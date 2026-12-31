import type { PluginOptions } from "claude-code"
import { describe, expect, test } from "claude-code/testing"

import { ENGINES, UnsetError } from "../hooks/engines"

const options = (values: Record<string, unknown>) => ({ speed: 1, ...values }) as PluginOptions

describe("engines", () => {
  test("command fills {out} and sends the text on stdin", async () => {
    const steps = ENGINES.command.load(options({ command: "say -o {out}" })).synthesis("こんにちは", "/tmp/a.wav")
    expect(steps).toEqual([{ argv: ["say", "-o", "/tmp/a.wav"], stdin: "こんにちは" }])
  })

  test("irodori refuses to synthesize without a voice", async () => {
    const engine = ENGINES.irodori.load(options({ irodoriUrl: "http://x/", irodoriVoice: "" }))
    expect(() => engine.synthesis("a", "/tmp/a.wav")).toThrow(UnsetError)
  })

  test("voicevox queries, then synthesizes with the speed", async () => {
    const engine = ENGINES.voicevox.load(options({ voicevoxUrl: "http://x/", voicevoxSpeaker: 3, speed: 1.2 }))
    const [query, synthesis] = engine.synthesis("あ", "/tmp/a.wav")
    expect(query?.argv).toContain("http://x/audio_query?speaker=3&text=%E3%81%82")
    const stdin = synthesis?.stdin as (previous: string) => string
    expect(JSON.parse(stdin('{"speedScale":1}'))).toEqual({ speedScale: 1.2 })
    expect(engine.voices?.select("8")).toEqual({ key: "tts.voicevoxSpeaker", value: 8 })
  })

  test("voicevox streams the same query with the speed, writing the WAV to stdout", async () => {
    const engine = ENGINES.voicevox.load(options({ voicevoxUrl: "http://x/", voicevoxSpeaker: 3, speed: 1.2 }))
    const [query, stream] = engine.stream?.("あ") ?? []
    expect(query?.argv).toContain("http://x/audio_query?speaker=3&text=%E3%81%82")
    expect(stream?.argv).toContain("http://x/streaming_synthesis?speaker=3&segment_length=1")
    expect(stream?.argv.slice(-2)).toEqual(["-o", "-"])
    const stdin = stream?.stdin as (previous: string) => string
    expect(JSON.parse(stdin('{"speedScale":1}'))).toEqual({ speedScale: 1.2 })
    expect(ENGINES.irodori.load(options({ irodoriUrl: "http://x" })).stream).toBeUndefined()
  })

  test("a model's voice reads in place of the one set, and voices by model save to the engine's own key", async () => {
    const engine = ENGINES.voicevox.load(options({ voicevoxUrl: "http://x", voicevoxSpeaker: 3, voicevoxModelSpeakers: "opus=8" }))
    const [query, synthesis] = engine.synthesis("あ", "/tmp/a.wav", "8")
    expect(query?.argv).toContain("http://x/audio_query?speaker=8&text=%E3%81%82")
    expect(synthesis?.argv).toContain("http://x/synthesis?speaker=8")
    expect(engine.stream?.("あ", "8")[1]?.argv).toContain("http://x/streaming_synthesis?speaker=8&segment_length=1")
    expect(engine.synthesis("あ", "/tmp/a.wav")[1]?.argv).toContain("http://x/synthesis?speaker=3")
    expect(engine.voices?.byModel).toEqual({ opus: "8" })
    expect(engine.voices?.selectByModel({ opus: "8", haiku: "2" })).toEqual({ key: "tts.voicevoxModelSpeakers", value: "opus=8, haiku=2" })

    // A model with a voice of its own reads with no voice set for the rest.
    const irodori = ENGINES.irodori.load(options({ irodoriUrl: "http://x", irodoriVoice: "", irodoriModelVoices: "sonnet=b" }))
    expect(JSON.parse(String(irodori.synthesis("a", "/tmp/a.wav", "b")[0]?.stdin)).voice).toBe("b")
    expect(() => irodori.synthesis("a", "/tmp/a.wav")).toThrow(UnsetError)
    expect(irodori.voices?.byModel).toEqual({ sonnet: "b" })
    expect(irodori.voices?.selectByModel({})).toEqual({ key: "tts.irodoriModelVoices", value: "" })
  })

  test("each engine says how to check that it answers", async () => {
    expect(ENGINES.irodori.load(options({ irodoriUrl: "http://x/" })).probe).toContain("http://x/health")
    expect(ENGINES.voicevox.load(options({ voicevoxUrl: "http://x" })).probe).toContain("http://x/version")
    expect(ENGINES.command.load(options({ command: "say -o {out}" })).probe?.at(-1)).toBe("say")
    expect(ENGINES.command.load(options({ command: "" })).probe).toBeUndefined()
  })

  test("voices parse into the options the picker offers", async () => {
    const irodori = ENGINES.irodori.load(options({ irodoriUrl: "http://x", irodoriVoice: "b" })).voices
    expect(irodori?.parse('{"data":[{"id":"a"},{"id":"b"}]}')).toEqual([{ value: "a" }, { value: "b" }])
    expect(irodori?.current).toBe("b")
    const voicevox = ENGINES.voicevox.load(options({ voicevoxUrl: "http://x", voicevoxSpeaker: 3 })).voices
    const listed = '[{"name":"ずんだもん","styles":[{"id":3,"name":"ノーマル"}]}]'
    expect(voicevox?.parse(listed)).toEqual([{ value: "3", label: "ずんだもん ノーマル" }])
    expect(voicevox?.current).toBe("3")
  })

  test("Windows probes use native commands and do not write to /dev/null", async () => {
    expect(ENGINES.command.load(options({ command: "synth {out}" }), true).probe).toEqual(["where.exe", "synth"])
    for (const name of ["voicevox", "irodori"] as const) {
      const engine = ENGINES[name].load(options({ voicevoxUrl: "http://x", irodoriUrl: "http://x" }), true)
      expect(engine.probe).not.toContain("/dev/null")
    }
  })
})
