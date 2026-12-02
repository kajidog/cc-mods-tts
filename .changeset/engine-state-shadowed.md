---
"cc-mods-tts": patch
---

Claude Code 2.1.333 以降で `claude plugin validate` が型エラーで落ちるのを直した。Claude Code が自分の `EngineState` 型を足したため、`$.state` の `tts.engine` の型がそちらに取り違えられていた。公開している `EngineState` はそのままで、同じ型を `TtsEngineState` としても出すようにした。
