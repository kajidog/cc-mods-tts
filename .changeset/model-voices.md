---
"cc-mods-tts": minor
---

モデルごとに声を変えられるようにしました。`/tts model opus 3` のように決めておくと、Opus の返答はその声で読むので、画面を見なくてもどのモデルが話しているか分かります。`/tts model` でモデルを選ぶペインを開き、選ぶとそのモデルの声を選べます。`/tts model opus off` でやめます。

名前はモデルの id の一部で（`opus` は `claude-opus-5-5` に合う）、合う名前が複数あれば長い方を使います。返答はそれを書いたモデルの声で、通知・`/tts test`・`/tts replay` は今使っているモデルの声で読みます。声はエンジンごとに `/config` の `TTS: VOICEVOX speaker per model`（`voicevoxModelSpeakers`）と `TTS: Irodori voice per model`（`irodoriModelVoices`）に入ります。
