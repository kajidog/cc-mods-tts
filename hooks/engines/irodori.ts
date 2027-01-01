import { formatModelVoices, parseModelVoices } from "../model-voices"
import { TITLES } from "../titles"
import { curlPost, curlProbe, type Engine, type LoadedEngine, NotSetUp, trimSlash } from "./engine"

/** Irodori-TTS: an OpenAI-style /v1/audio/speech with reference voices. */
export const irodori: Engine = {
  load: options => {
    const url = trimSlash(String(options.irodoriUrl))
    const voice = String(options.irodoriVoice)
    const trouble: LoadedEngine["trouble"] = {
      unset: ["声が決まっていません", "/tts voice で選ぶ"],
      down: [`応答しません（${url}）`, "起動するか、/tts config で URL を直す"],
    }
    return {
      voice: voice || "voice unset: /tts voice",
      location: url,
      trouble,
      note: "最初の1回は、モデルの読み込みで時間がかかることがあります",
      probe: curlProbe(`${url}/health`),
      sound: modelVoice => JSON.stringify(["irodori", url, modelVoice ?? voice, Number(options.speed)]),
      synthesis: (text, out, modelVoice) => {
        const used = modelVoice ?? voice
        if (used === "") throw new NotSetUp(trouble.unset)
        const body = JSON.stringify({
          model: "irodori-tts",
          input: text,
          voice: used,
          response_format: "wav",
          speed: Number(options.speed),
        })
        return [{ argv: curlPost(`${url}/v1/audio/speech`, out), stdin: body }]
      },
      voices: {
        url: `${url}/v1/audio/voices`,
        parse: body => (JSON.parse(body) as { data: { id: string }[] }).data.map(listed => ({ value: listed.id })),
        title: TITLES.irodoriVoice,
        current: voice,
        nameless: id => id,
        isId: () => true,
        select: id => ({ key: "tts.irodoriVoice", value: id }),
        byModel: parseModelVoices(String(options.irodoriModelVoices ?? "")),
        selectByModel: voices => ({ key: "tts.irodoriModelVoices", value: formatModelVoices(voices) }),
      },
    }
  },
}
