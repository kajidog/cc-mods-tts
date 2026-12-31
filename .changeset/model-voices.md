---
"cc-mods-tts": minor
---

モデルごとに声を変えられるようにしました。`/tts voice opus 3` のように決めておくと、Opus の返答はその声で読むので、画面を見なくてもどのモデルが話しているか分かります。`/tts voice` の一覧の最後にある「モデルごとに声を変える」からは、モデルを選んでから声を選べます。`/tts voice opus off` でやめます。

名前はモデルの id の一部で（`opus` は `claude-opus-5-5` に合う）、合う名前が複数あれば長い方を使います。返答はそれを書いたモデルの声で、通知・`/tts test`・`/tts replay` は今使っているモデルの声で読みます。声はエンジンごとに、`/config` の「VOICEVOX のモデル別の声」（`voicevoxModelSpeakers`）と「Irodori のモデル別の声」（`irodoriModelVoices`）に入ります。
