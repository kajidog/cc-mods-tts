---
"cc-mods-tts": minor
---

読み上げ中にプロンプトで Esc を押すと、読み上げを止めるようにしました。止めるのは Claude が何もしていないときだけで、Claude が動いている間の Esc はこれまで通り Claude を止めます。入力補完の候補が出ているときの Esc は候補を閉じるだけです。`/config` の `TTS: Stop on Esc`（`stopOnEscape`）でオフにできます。

セッションが操作待ちになったとき、待っている理由に合わせて読み上げを止めて通知するようにしました。サンドボックス内のコマンドのネットワーク許可（「ネットワークの許可をお願いします。」）、チームのエージェントからの許可の依頼、Claude からのセッションのゴールの提案、MCP サーバーなどからの入力の依頼が対象です。文は `/config` の `TTS notice: sandbox` / `teammate` / `goal` / `input` で変えられ、空にすると何も言わずに読み続けます。

再生し終えた音声ファイルを、`rm` や PowerShell を起動せず、Claude Code のファイル操作で消すようにしました。Windows で文ごとに PowerShell が起動しなくなります。

Claude Code 2.1.333 以降が必要になりました。2.1.323 以降の古い Claude Code では Mod ごと無効になります。
