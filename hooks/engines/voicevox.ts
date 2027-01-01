import { formatModelVoices, parseModelVoices } from "../model-voices"
import { TITLES } from "../titles"
import { curlPost, curlProbe, type Engine, type Step, trimSlash } from "./engine"

/** VOICEVOX and engines with its API (AivisSpeech, COEIROINK v1). */
export const voicevox: Engine = {
  load: options => {
    const url = trimSlash(String(options.voicevoxUrl))
    const speaker = Number(options.voicevoxSpeaker)
    const speakerOf = (voice: string | undefined) => (voice === undefined ? speaker : Number(voice))
    const queryUrl = (text: string, speaker: number) => `${url}/audio_query?speaker=${speaker}&text=${encodeURIComponent(text)}`
    const query = (text: string, speaker: number): Step => ({ argv: curlPost(queryUrl(text, speaker)) })
    const withSpeed = (queried: string) => JSON.stringify({ ...JSON.parse(queried), speedScale: Number(options.speed) })
    return {
      voice: `speaker ${speaker}`,
      location: url,
      trouble: {
        unset: ["声が決まっていません", "/tts voice で選ぶ"],
        down: [`応答しません（${url}）`, "起動するか、/tts config で URL を直す"],
      },
      probe: curlProbe(`${url}/version`),
      sound: voice => JSON.stringify(["voicevox", url, speakerOf(voice), Number(options.speed)]),
      synthesis: (text, out, voice) => {
        const style = speakerOf(voice)
        return [query(text, style), { argv: curlPost(`${url}/synthesis?speaker=${style}`, out), stdin: withSpeed }]
      },
      // VOICEVOX 0.26 and later; shorter segments start no sooner and finish later.
      stream: (text, voice) => {
        const style = speakerOf(voice)
        return [
          query(text, style),
          { argv: curlPost(`${url}/streaming_synthesis?speaker=${style}&segment_length=1`, "-"), stdin: withSpeed },
        ]
      },
      reading: { url: (text, voice) => queryUrl(text, speakerOf(voice)), parse: readingOfQuery },
      voices: {
        url: `${url}/speakers`,
        parse: body =>
          (JSON.parse(body) as { name: string; styles: { id: number; name: string }[] }[]).flatMap(listed =>
            listed.styles.map(style => ({ value: String(style.id), label: `${listed.name} ${style.name}`, group: listed.name })),
          ),
        title: TITLES.voicevoxSpeaker,
        current: String(speaker),
        nameless: id => `${id} 番`,
        isId: text => /^\d+$/.test(text),
        select: id => ({ key: "tts.voicevoxSpeaker", value: Number(id) }),
        byModel: parseModelVoices(String(options.voicevoxModelSpeakers ?? "")),
        selectByModel: voices => ({ key: "tts.voicevoxModelSpeakers", value: formatModelVoices(voices) }),
      },
    }
  },
}

/** An audio query's accent phrase: its morae in katakana, and the pause after it. */
type AccentPhrase = { moras?: { text?: unknown }[]; pause_mora?: unknown; is_interrogative?: unknown }

/** The reading an audio query gives, in katakana: a pause read as 、 and a question as ？. */
export function readingOfQuery(body: string): string | undefined {
  const phrases = (JSON.parse(body) as { accent_phrases?: AccentPhrase[] }).accent_phrases
  if (!Array.isArray(phrases)) return undefined
  return phrases
    .map(phrase =>
      (phrase.moras ?? []).map(mora => (typeof mora.text === "string" ? mora.text : "")).join("") +
      (phrase.is_interrogative === true ? "？" : "") +
      (phrase.pause_mora ? "、" : ""),
    )
    .join("")
}
