# cc-mods-tts

[![Latest Claude Code](https://github.com/kajidog/cc-mods-tts/actions/workflows/latest-claude-code.yml/badge.svg)](https://github.com/kajidog/cc-mods-tts/actions/workflows/latest-claude-code.yml)

Claude Code の mod（関数フックのプラグイン）。Claude の返答をストリーミング中に一文ずつ読み上げます。

- 対応プラットフォーム: macOS / Linux / Windows（ネイティブ・WSL）
- `turn.step` の text チャンクを文に分割し、合成と再生をパイプラインで流す（コードブロック・表・URL は読み上げから除外してます）
- エンジン: [VOICEVOX](https://voicevox.hiroshiba.jp/) 互換 / [Irodori-TTS](https://github.com/Aratako/Irodori-TTS-Server) / 任意コマンド

コードブロック・表・URL は読まず、パスや識別子は聞き取りやすい形に直して読みます。

<details>
<summary>読み方の一覧</summary>

| 書かれ方 | 読み方 |
|---|---|
| コードブロック・表 | 飛ばして「コードは省略します。」「表は省略します。」と言う |
| 引用 | 最初の文に「引用、」を付けて読む。中のコードや表は飛ばす |
| URL・リンク | URL は読まない。リンクは表示される文字だけ読む |
| 箇条書きの印・括弧 | 印は読まない。括弧は外して中身を読む |
| ファイルパス | ファイル名と行番号だけ読む |
| `maxCharsPerTurn` などの識別子 | 単語に分けて読む（`SQLite`・`iPhone` などの名前は分けない） |
| 12文字以上のハッシュ・UUID | 先頭7文字・8文字だけ読む |
| `<kbd>` `<br>` などの HTML タグ・コメント | タグは読まず、中の文字だけ読む |
| 負数・小数・`C++`・`--help` | 記号を残して読む |
| 絵文字 | エンジンに任せる（VOICEVOX は読み飛ばす） |

言葉ごとの読み方は、辞書で直せます（[読み方を辞書で直す](#読み方を辞書で直す)）。読み方をさらに変えたい場合は、`engine=command` でスクリプトを挟めます。

</details>

## セットアップ

Claude Code 2.1.333 以降（Esc のキー入力 `ui.key`、操作待ちの状態 `session.state`、ファイルの削除 `$.fs.remove` が入ったバージョン）。それより古い Claude Code では、2.1.323 以降なら Mod ごと無効になります（`plugin.json` の `engines`）。どちらか一方で使えるようにできます。

### A. GitHub からインストール（使うだけなら）

ターミナルの Claude Code のプロンプトで:

```
/plugin install tts --marketplace kajidog/cc-mods-tts
```

「Add marketplace?」に `y`、スコープは user（既定）のまま Enter。そのセッションからすぐ有効になり、以降のセッションでも読み込まれます。更新は `claude plugin update tts` のあと `/reload-plugins`。

デスクトップアプリの Code タブではこのコマンドは使えません。  
設定→プラグインからマーケットプレイスの追加で`kajidog/cc-mods-tts`のリポジトリを追加してこのプラグイン（tts）をインストールしてください

### B. クローンして読み込む（手元で改造するなら）

```sh
git clone https://github.com/kajidog/cc-mods-tts.git ~/cc-mods-tts
claude --plugin-dir ~/cc-mods-tts
```

常に読み込むなら `~/.claude/settings.json` の `env` に `"CLAUDE_CODE_PLUGIN_DIRS": "~/cc-mods-tts"`。この方法ではクローンしたフォルダのコードがそのまま動き、編集するとセッション中に読み込み直されます。

### 読み込んだら

1. [VOICEVOX](https://voicevox.hiroshiba.jp/) を起動しておく（インストール時の既定エンジン）
2. `/tts` で「エンジン」が ● になっているか確認（○ なら、理由と直し方がその下に出ます）
3. 声を変えたい場合は `/tts voice` で選ぶ（既定は「ずんだもん ノーマル」）
4. `/tts test` で鳴るか確認

### Irodori-TTS を使う場合

<details>
<summary>Irodori-TTS への切り替えと声の追加の手順</summary>

1. [Irodori-TTS-Server](https://github.com/Aratako/Irodori-TTS-Server) を起動する
2. 参照音声（例: `sample.wav`）をサーバー側の `voices/` に置く。拡張子を除いたファイル名（この例では `sample`）が声の ID になります
3. `/tts engine irodori` で切り替え、`/tts voice` で追加した声を選ぶ（`/tts voice sample` で直接指定もできます）
4. `/tts test` で鳴るか確認

`voices/` は Irodori-TTS-Server 側のフォルダです。`IRODORI_VOICES_DIR` を設定している場合は、そのフォルダに置いてください。Irodori は声を選ぶまで読み上げができません。

対応する音声形式やアップロード API など、詳しくは[公式の音声追加・管理手順（Voice Management）](https://github.com/Aratako/Irodori-TTS-Server#voice-management)を参照してください。

</details>

### OS 標準の音声を使う場合（engine=command）

VOICEVOX などを入れなくても、OS に入っている音声で読めます。

- **OS の音声だけで読む:** `/tts engine command` で切り替え、`/tts config` で開く設定の「読み上げコマンド」に、下のコマンドを入れます。
- **VOICEVOX の予備にする:** 設定の「予備のエンジン」を `command` にすると、「読み上げコマンド」の項目が出るので、下のコマンドを入れます。VOICEVOX が起動していないときや落ちたときだけ、その文を OS の音声で読みます。VOICEVOX が戻れば、次の文からまた VOICEVOX で読みます。

エンジンが使えない間は、ステータス行に `⚠ tts: voicevox 応答なし（/tts で確認）` と出ます。エンジンは動いているのに読めなかったとき（プレイヤーが起動できないなど）は `⚠ tts: 失敗（/tts で確認）` と出ます。どちらも次に読めれば消え、トーストは出しません。理由と直し方は `/tts` で分かります。

<details>
<summary>macOS・Windows・Linux のコマンド例</summary>

コマンドは空白で区切って引数にするので、引数（パスを含む）に空白は入れられません。`{out}` は書き出す wav のパスに置き換わり、読む文は標準入力で渡ります。

**macOS**（`say`。日本語の声 Kyoko がない場合は、システム設定 → アクセシビリティ → 読み上げコンテンツ で追加）

```
say -v Kyoko -f - --file-format=WAVE --data-format=LEI16@22050 -o {out}
```

**Windows**（標準の音声合成。日本語の声 Haruka は日本語版 Windows に入っています）

次の内容を `C:\tts\speak.ps1` などに保存します（空白を含まないパスに置いてください）。

```powershell
param([string]$Out)
Add-Type -AssemblyName System.Speech
[Console]::InputEncoding = [Text.Encoding]::UTF8
$text = [Console]::In.ReadToEnd()
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.SetOutputToWaveFile($Out)
$synth.Speak($text)
$synth.Dispose()
```

```
powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\tts\speak.ps1 {out}
```

WSL から使う場合は、`{out}` が Linux のパスのまま渡るので、このままでは使えません。

**Linux**（[eSpeak NG](https://github.com/espeak-ng/espeak-ng)。日本語はかなり機械的な読み方です）

```
espeak-ng -v ja --stdin -w {out}
```

どれも「速さ」の設定は効きません。速さは各コマンドのオプション（`say -r`、`espeak-ng -s` など）で変えてください。

</details>

### アンインストール

A で入れた場合:

```sh
claude plugin uninstall tts@cc-mods-tts
claude plugin marketplace remove cc-mods-tts   # マーケットプレイスも消すなら
```

起動中のセッションには `/reload-plugins` で反映されます。

B の場合は `--plugin-dir` を付けずに起動するか、`CLAUDE_CODE_PLUGIN_DIRS` を settings.json から消して、クローンしたフォルダを削除します。

どちらの場合も、`/config` で変えた設定は `~/.claude/settings.json` の `pluginConfigs` に残ります（A は `tts@cc-mods-tts`、B は `tts@inline` のキー）。不要なら手で消してください。

## 使い方

まず `/tts` と打つと、いまの状態（エンジンが使えるか、どの声で読むか、フォルダに固定しているか）と、主な設定を表示します。読めない理由があれば、直し方も出ます。

```
❯ /tts
  ⎿  tts: オン（いまは何も読んでいません）

     ~/my-app での読み上げ
       エンジン        ● voicevox（http://localhost:50021）
       声              春日部つむぎ ノーマル（いまのモデル opus 専用の声）
                       ほかのモデル: ずんだもん ノーマル
       再生プレイヤー  ffplay（自動で選んだもの）
       フォルダの固定  なし（/tts pin で、ここだけのエンジンと声にできます）
       読みの辞書      12語（全フォルダ共通 10、このリポジトリ 2。/tts dict で直す）

     主な設定（全フォルダ共通。変えるときは /tts config）
       読むもの                    stream: 返答を一文ずつ、流れてくるそばから
       速さ                        1.1 倍
       音量                        1 倍
       予備のエンジン              なし（voicevox が読めない文は飛ばす）
       読む文字数の上限            1回の返答で 600 文字（残りは最後の一文だけ）
       送信したら読み上げを止める  オン
       Esc で読み上げを止める      オン
       他のセッションと順番に読む  オン（途中経過は 60 秒待ったら飛ばす）
       Claude への指示             「応答は音声で読み上げられています。説明…」

     コマンドの一覧は /tts help
```

よく使うものは、そのままコマンドで変えられます。`[ ]` は省けます。声や速さは、省くと選ぶ画面が開きます（↑↓で選び、Enter で決定、Esc で閉じる）。ターミナルでは、`/tts ` に続けて打つと候補が出ます（Tab で補完）。

| コマンド | 内容 |
|---|---|
| `/tts` | いまの状態と、主な設定 |
| `/tts on` / `/tts off` | 読み上げる・読み上げない |
| `/tts stop` | 合成・再生中の処理とキューを止め、そのターンの残りの返答も読まない。次のターンから再開 |
| `/tts replay` | 直前の最終回答を、文字数の上限なしで最初から読み直す |
| `/tts replay select` | 最近の発言ブロック（ツール呼び出しやユーザーの発言で区切ったもの）を新しい順に一覧し、冒頭の文で選んで最初から読み直す |
| `/tts voice [声]` | 声を変える。番号でも名前でも指定できる（`/tts voice ずんだもん あまあま`）。名前の一部でもよく、いくつも合えばその中から選ぶ |
| `/tts voice [モデル] [声]` | そのモデル専用の声を決める（下記）。声を `off` にするとやめる |
| `/tts speed [倍率]` / `/tts volume [倍率]` | 読む速さ・音量（1 が等倍） |
| `/tts mode [stream\|final\|notify]` | 読むものを変える（下記） |
| `/tts summary [on\|off]` | 長い回答は要約だけ読む（下記） |
| `/tts engine [名前]` | 音声を作るエンジンを変える。省くと、それぞれが使えるか（● / ○）と、使えない理由も分かる |
| `/tts pin` / `/tts unpin` | いまのエンジンと声を、このフォルダに固定する・固定をやめる（下記） |
| `/tts test [文]` | 返答と同じ整形を通して読んでみる。VOICEVOX なら、どう読んだか（カタカナ）も出る |
| `/tts dict [言葉] [読み]` | 読み方の辞書に登録する。言葉だけなら、いまの読みを見る。省くと、最近読んだ文の言葉から選ぶ（下記） |
| `/tts fix` | この会話の返答から、読み間違えていそうな言葉を AI に探させる（下記） |
| `/tts cache [clear]` | 保存している定型文の音声の数を見る。`clear` で消して、次に言うときに作り直す（下記） |
| `/tts config` | すべての設定を開く（下記） |
| `/tts help` | コマンドの一覧 |

`/tts` の返事は画面に出るだけで、Claude には渡りません。

VOICEVOX のように声が多いときは、先に話者を選び、次にスタイル（ノーマル、あまあまなど）を選びます。

回答が終わるたびに、その下に「▶ 読み上げ」ボタンの行を置きます。押すと、その回答を文字数の上限なしで最初から読み直します。その回答を読んでいる間は「■ 止める」に変わり、押すと止まります。ほかのセッションが読み終わるのを待っている間は、横に「ほかのセッションの順番待ち」と出ます。行は画面だけのもので、Claude には渡りません。`--resume` で再開した会話には出ず、ボタンが使えるのは最新の50件までです。いらなければ、設定の「回答の下に読み上げボタン」をオフにしてください。

読み上げ中にプロンプトで Esc を押すと、読み上げを止めます。止めるのは Claude が何もしていないときだけで、Claude が動いている間の Esc はこれまで通り Claude を止めます（そのときも読み上げは止まります）。入力補完の候補が出ているときの Esc は、候補を閉じるだけです。ターミナルでだけ働きます。いらなければ、設定の「Esc で読み上げを止める」をオフにしてください。

### フォルダごとにエンジンと声を固定する

プロジェクトごとに声を変えておくと、どのプロジェクトの返答か声で分かります。変えたいフォルダで Claude Code を開いて:

```
/tts pin           # いまのエンジンと声を、このフォルダに固定する
/tts voice つむぎ  # ここだけの声になる（ほかのフォルダは変わらない）
/tts unpin         # やめて、ほかのフォルダと同じエンジンと声に戻す
```

- 固定するのはエンジンと声だけです。速さや読むものなど、ほかの設定はどこでも共通です。
- 固定は Claude Code を開いたフォルダに付きます。セッションの中で `cd` しても外れません。
- Git リポジトリのルートで固定すると、その中のフォルダや worktree で開いたセッションにも効きます（そのフォルダ自身の固定があれば、そちらが優先）。
- 固定しているかどうかは、`/tts` の「フォルダの固定」で分かります。

### モデルごとに声を変える

モデルごとに声を決めておくと、画面を見なくても、どのモデルが話しているか声で分かります。

```
/tts voice opus 3                  # Opus は ずんだもん ノーマル（番号で）
/tts voice sonnet めたん ノーマル  # Sonnet は 四国めたん ノーマル（名前で）
/tts voice haiku                   # Haiku の声を一覧から選ぶ
/tts voice opus off                # Opus 専用の声をやめる
```

声の番号と名前は `/tts voice` の一覧と同じです（上は VOICEVOX の例）。`/tts voice` の一覧の最後にある「モデルごとに声を変える」からは、モデル（fable / opus / sonnet / haiku と、声を決めた名前）と今の声を見ながら選べます。

- 名前はモデルの id の一部です。`opus` は `claude-opus-5-5` にも `claude-opus-5-6[1m]` にも合います。合う名前が複数あれば長い方を使うので、`opus=3, opus-5-6=9` なら Opus 5.6 だけ別の声にできます。大文字・小文字は区別しません。
- どの名前にも合わないモデルは、`/tts voice` で選んだ声（共通の声）で読みます。
- 返答は、その返答を書いたモデルの声で読みます（フォールバックで別のモデルが答えた返答も、そのモデルの声）。通知・`/tts test`・`/tts replay`・別の Mod からの `$.tts.speak` は、今使っているモデルの声で読みます。`/model` で切り替えたら、次の通知から新しいモデルの声になります。回答の下の読み直しボタンは、その回答を書いたモデルの声で読みます。
- 声はエンジンごとに別で、設定の「VOICEVOX のモデル別の声」と「Irodori のモデル別の声」に `opus=3, sonnet=2` の形で入ります。フォールバックのエンジンで読むときは、そのエンジンのモデルごとの声を使います。engine=command には声がないので使えません。
- `/tts voice` のすぐ後ろでモデルの名前として扱うのは、fable / opus / sonnet / haiku（`opus-5-5` のように番号を付けてもよい）、いまのモデルの ID、声を決めたことのある名前です。ほかの名前に決めるときは、上の設定に直接書きます。
- `/tts pin` でフォルダに声を固定していても、モデルの声が優先です。

### 読み方を辞書で直す

エンジンが読み間違える言葉は、辞書に登録すると、その読みで読みます。どのエンジンでも効きます（エンジンに送る前に、mod が文字を置き換えます）。

```
/tts dict Claude クロード             # 登録する（もうあれば、読みを変える）
/tts dict Claude Code=クロードコード  # 空白を含む言葉（や読み）は = でつなぐ
/tts dict Claude                      # いまの読みを見る（読み上げもする）
/tts dict Claude off                  # 消す（= のあとを空にしても消える）
```

`/tts dict` だけだと、最近読んだ文の言葉の一覧が開きます。言葉を選ぶとその言葉を読み、下の欄に読みを書いて Enter で保存すると、元の文を新しい読みで読み直します。VOICEVOX では、直前の文と言葉ごとに、エンジンがどう読んだか（カタカナ）も並びます。Irodori と command は読みを教えないので、耳で確かめてください。

辞書はテキストファイルで、1行に `言葉=読み` と書きます。行頭に `#` がある行はコメントです（`C#=シーシャープ` のように、行の途中の `#` はそのまま言葉になります）。

| ファイル | 効く範囲 |
|---|---|
| `~/.claude/tts-dictionary.txt` | すべてのフォルダ（`CLAUDE_CONFIG_DIR` を設定していれば、そのフォルダの中） |
| `<リポジトリ>/.claude/tts-dictionary.txt` | そのリポジトリだけ（worktree では、その worktree にあるもの）。コミットすれば、チームで同じ読みを使える |

- 両方にある言葉は、リポジトリのほうで読みます。Git リポジトリの外では、Claude Code を開いたフォルダの `.claude/tts-dictionary.txt` です。
- コマンドで登録すると、その言葉がリポジトリのファイルにあればそちらを、なければすべてのフォルダ用を書き換えます。一覧では「保存先」の行で切り替えられます。
- ファイルを直接書き換えてもかまいません。次のプロンプトから効きます（Claude が動いている間なら、ツールを呼んだあとの返答から）。
- ファイルを初めて作るときは、書き方と見本を先頭に入れます。見本は `#` でコメントにしてあるので、使うときは `#` を消してください:

  ```
  # tts の読み方の辞書。1行に1語、「言葉=読み」で書きます。
  # 行頭に # がある行は使いません。見本を使うときは # を消してください。
  # 小文字だけで書くと大文字・小文字を問わずに当て、大文字を含めるとその綴りだけに当てます。
  # Claude=クロード
  # Anthropic=アンソロピック
  # GitHub=ギットハブ
  # README=リードミー
  # npm=エヌピーエム
  # C#=シーシャープ
  ```

言葉の当て方:

- 英字の言葉は、単語として出てきたところだけ置き換えます。識別子の単語の切れ目も切れ目として扱うので、`Claude` は `ClaudeCode` や `MyClaude` の `Claude` には当たり、`Claudette` には当たりません。
- 小文字だけで書いた言葉は、大文字・小文字を問わず当たります（`github=ギットハブ` は `GitHub` にも当たる）。大文字を含む言葉は、その綴りにだけ当たります。全角と半角は区別しません。
- 日本語の言葉は、文のどこにあっても置き換えます。
- 重なるときは長い言葉が先です。置き換えた読みを、さらに置き換えることはありません。
- 返答・読み直し・通知・`/tts test`・別の mod からの `$.tts.speak` に効きます。コードブロックや URL は、これまで通り読みません。アクセントは変えられません。

#### AI に読み間違いを探させる

`/tts fix`（`/tts dict` の一覧の先頭の行からも）で、この会話の返答に出てきた英単語と漢字の言葉を、AI に確かめさせます。

1. 辞書にない言葉を、新しいものから最大60語集め、エンジンがどう読むかを聞きます（VOICEVOX のみ）。
2. 言葉とエンジンの読み、出てきた文を、まとめて1回だけモデルに渡します。会話そのものは渡しません。
3. 読み間違えていそうな言葉と、正しい読みの案が一覧で出ます。Enter で ☑ / ☐ を切り替え、読みを変えるなら下の欄に `言葉=読み` と書きます。「☑ の n語を保存する」で、☑ の言葉を辞書に保存し、新しい読みで読みます。

- ☐ にした言葉は、次からは聞きません（セッションをまたいでも）。AI が直さなくてよいとした言葉も、そのセッションの間は聞きません（エンジンを替えると、また聞きます）。
- 使うモデルは、設定の「読みを直すモデル」で選べます（既定は haiku）。使った分は `/cost` に入り、会話の文脈には入りません。
- モデルに聞けなかったとき（API のエラーや時間切れ）は、その理由を出します。辞書は変えません。

### 読み上げモード

| モード | 読むもの |
|---|---|
| `stream`（既定） | 返答をストリーミング中に一文ずつ。最終回答が届いた時点でツール前の文をまだ読んでいたら、それを止めて最終回答を頭から読む |
| `final` | ターン終了時に最終的な返答だけ（途中のツール前の文は読まない） |
| `notify` | 短い通知だけ：「完了しました」「エラーで止まりました」など |

どのモードでも、API のエラーで止まったときとモデルが応答を断ったときは、その理由を言います（stream と final では、読んだところまでの後に）。「完了しました。」は notify のときだけです。

| 止まった理由 | 読む文（既定。設定の「通知の文」で変えられる） |
|---|---|
| レート制限・利用上限 | レート制限で止まりました。 |
| API の混雑・サーバー側のエラー | サーバー側の問題で止まりました。 |
| ログイン切れ・支払いなどアカウントの問題 | アカウントの問題で止まりました。 |
| そのほかの API のエラー | エラーで止まりました。 |
| モデルが応答を断った | 応答できませんでした。 |

理由は Claude Code の `classic.StopFailure` が分けたもので拾います。止まるまでの再試行の間は、何も言いません。

### 要約だけ読む

`/tts summary on`（設定の「長い回答は要約だけ読む」）にすると、Claude に「長い回答は1行目に `**要約**: …` で要約を書く」よう頼みます（stream / final モードのときだけシステムプロンプトに足します）。既定はオフです。最終回答が要約の行で始まっていれば、その1行だけ読み、残りは読みません。要約がなければ、これまで通り回答を読みます。

- 要約は画面にもそのまま出ます。読み上げ専用の隠しテキストではないので、表示が崩れたり余計なトークンを使ったりしません。
- 判定するのは回答の1行目だけです。`**要約**:`・`**要約:**`・`Summary:`・`TL;DR:` を目印にします。
- stream モードでは、ツール前の発言はこれまで通り読み、最終回答だけ要約の行で止めます。
- `/tts replay` は要約ではなく回答全体を読み直します。
- `/tts summary off` で、頼むのも要約だけ読むのもやめます。

どのモードでも、以下の操作待ちのダイアログが出たら読み上げを止めて通知します:

| ダイアログ | 読む文（既定。設定の「通知の文」で変えられる） |
|---|---|
| 質問（AskUserQuestion） | 1件: 質問があります。＋質問文 / 複数: 質問が3件あります。 |
| プランの承認（ExitPlanMode） | プランの確認をお願いします。 |
| Bash の許可 | コマンドの確認をお願いします。＋コマンドの説明（description） |
| その他のツールの許可 | ツールの許可をお願いします。 |
| サンドボックス内のコマンドのネットワーク許可 | ネットワークの許可をお願いします。 |
| チームのエージェントからの許可の依頼 | チームのエージェントが許可を待っています。 |
| Claude からのセッションのゴールの提案 | ゴールの確認をお願いします。 |
| MCP サーバーなどからの入力の依頼 | 入力をお願いします。 |

許可は `classic.PermissionRequest`（ダイアログを出すときに発火）で拾うので、ルールや auto モードで自動判定された呼び出しでは鳴らない。下の4つは `session.state`（セッションが操作待ちになったときに発火）の待っている理由で拾い、同じ操作待ちが続く間は1回だけ通知する。自分で開いた `/config` などの画面では鳴らない。

### 定型文の音声の保存

通知の文（上の表の文と「完了しました。」「エラーで止まりました。」「コードは省略します。」「途中を省略します。」など）は、初回だけ合成し、以降は保存した音声をすぐ鳴らします。音声は Mod のデータフォルダ（Claude Code の `CLAUDE_PLUGIN_DATA`）に保存するので、新しいセッションでも、設定を変えて Mod が読み直されたあとでも、合成を待たずに鳴ります。Irodori のように合成に時間がかかるエンジンで効きます。

- 音声は、文・エンジン・URL・声（モデル別の声も）・速さ・再生プレイヤーの組み合わせごとに保存します。どれかを変えると、次に言うときに作り直します。音量は再生するときに変えるので、変えても作り直しません。
- 予備のエンジンが読んだ音声は保存しません（次は、本来のエンジンが戻っているかもしれないため）。
- 保存するのは最大200件で、超えたら古いものからセッションの開始時に消します。
- Irodori の声を同じ ID で登録し直したときや、`engine=command` のスクリプトを書き換えたときなど、設定を変えずに声が変わったときは、`/tts cache clear` で消してください。次に言うときに作り直します。
- 引用の中の文（「引用、」につなげて読む文）、質問文、コマンドの説明は、その都度合成します。

### 複数のセッション

同じマシンで複数のセッションが読み上げても、音声は重ならず順番に再生します。設定はいりません。設定の「他のセッションと順番に読む」をオフにすると、待たずにすぐ再生します。

<details>
<summary>順番の決まり方</summary>

- 優先度は 通知・ダイアログ・`/tts` コマンド ＞ 最終回答 ＞ ツール前の発言 の順です。読んでいるセッションは、文の切れ目でより優先度の高い待ち手に譲ります（読みかけの文は最後まで読みます）。
- 待ち時間の上限（`maxWaitSeconds`）を超えたら捨てるのは、ツール前の発言だけです。通知と最終回答は必ず読みます。
- ダイアログや `/tts stop` で止まるのは、そのセッションの読み上げだけです。
- WSL 内と Windows ネイティブのセッションは別々に順番を取ります（同時に動かすと重なることがあります）。

</details>

### 再生の補足

<details>
<summary>停止のタイミング・語尾の途切れ・WSL のノイズ</summary>

- **停止:** 合成のリクエストも中断します。ただし TTS サーバーが切断後も計算を続ける場合は、終わるまで次の合成が待たされることがあります。
- **語尾の途切れ:** `ffplay` / `powershell` では、無音を除いた WAV の後ろに0.2秒の無音を足します。`ffmpeg` が必要で、ない場合は元の音声をそのまま再生します。
- **ストリーミング再生:** VOICEVOX 0.26 以降では、何も再生していないときの文を、合成しながら再生します（長い文ほど早く喋り始めます）。続く文はその間にファイルへ合成します。`ffplay` と `ffmpeg` がある Linux・macOS・WSL で使い、設定はいりません。ストリーミングに対応していないエンジン（0.25 以前など）では一度だけ試して、以降はファイルで合成します。ストリーミングでは文末の長い無音は削りません。
- **Claude Code に再生させる（`player: claude`）:** 再生コマンドを使わず、Claude Code の音声再生（`$.audio.play`）に WAV を渡します。音量は 0〜4 の範囲で効きます。Claude Code の説明では、macOS では afplay で再生し、Linux・Windows のターミナルでは再生手段がなく何も鳴りません。ストリーミング再生は使わず、毎回ファイルに合成します。`auto` では選ばれないので、使うときは、設定の「再生プレイヤー」を `claude` にしてください。
- **WSL のノイズ:** `ffplay` は WSLg を経由するため、「ジリジリ」とノイズが混じることがあります。設定の「再生プレイヤー」を `powershell` にすると改善します（文と文の間は少し空きます）。

</details>

## 設定

設定はすべて `/config` にあります。`/tts config` で開き、`tts` と打つと、読み上げの設定だけになります。

- 使っていないエンジンの設定は出ません。エンジンか予備のエンジンに選ぶと出ます。
- `/tts pin` で固定したフォルダでは、エンジンと声の項目が「他フォルダのエンジン」のような名前になります。出ているのは固定していないフォルダで使う値で、ここの分は `/tts engine` と `/tts voice` で変えます。
- 読めなくなる値（速さに -1、`{out}` のないコマンドなど）は、理由を出して保存しません。
- `/config tts.speed=1.2` のように、キーを指定して変えることもできます（一覧に出ていない設定も）。
- `claude -p` やアプリが動かすセッションからは変えられません（`/tts speed 1.2` などを打つと、そう知らせます）。そこでは Claude Code が Mod の設定を `/config` に出さず、保存も受け付けないためです。ターミナルの Claude Code で変えれば、開いているほかのセッションにもすぐ効きます。エンジンと声だけは、`/tts pin` でフォルダに固定すれば、どのセッションからでも変えられます。

<details>
<summary>設定一覧</summary>

| 項目（キー） | 内容 | 既定 |
|---|---|---|
| 返答を読み上げる（`enabled`） | 読み上げる / 読み上げない。`/tts on` / `off` と同じ | true |
| 読むもの（`mode`） | `stream` / `final` / `notify`（上記） | stream |
| 長い回答は要約だけ読む（`summary`） | 長い回答の1行目に要約を書くよう Claude に頼み、要約があればそれだけ読む（stream / final モード）。`/tts summary` と同じ | false |
| エンジン（`engine`） | `voicevox` / `irodori` / `command` | voicevox |
| VOICEVOX の声（番号）（`voicevoxSpeaker`） | VOICEVOX のスタイルの番号（`/tts voice` なら名前で選べる） | 3 |
| Irodori の声（`irodoriVoice`） | Irodori の声の ID（`/tts voice` で選べる） | （未設定） |
| 速さ（`speed`） | 読む速さ。エンジン側で合成時にかける（Irodori は 0.25〜4、VOICEVOX は speedScale）。command では無視 | 1.1 |
| 音量（`volume`） | 音量。再生時にかけるのでどのエンジンでも効く。ffplay / paplay / afplay は再生コマンドで、aplay / powershell は ffmpeg があれば再生前に変える | 1 |
| 予備のエンジン（`fallback`） | エンジンが読めなかった文（サーバー停止・未設定など）を代わりに読むエンジン。エンジンが使えない間は、ステータス行に `⚠ tts: voicevox 応答なし（/tts で確認）` のように出る | none |
| 読む文字数の上限（`maxCharsPerTurn`） | 1回の応答で読む最大文字数。超えたら「途中を省略します。」と言って残りを飛ばし、応答の最後の1文だけ読む。0 で無制限 | 600 |
| 送信したら読み上げを止める（`interruptOnPrompt`） | プロンプト送信で読み上げを止める | true |
| Esc で読み上げを止める（`stopOnEscape`） | Claude が何もしていないとき、プロンプトでの Esc で読み上げを止める（上記） | true |
| 回答の下に読み上げボタン（`replayButton`） | 回答の下に、読み直す・止めるボタンの行を置く | true |
| Claude への指示（`modelPrompt`） | 読み上げ中（stream / final モード）に Claude のシステムプロンプトへ足す文。説明・進捗報告は原則日本語にし、コード・引用・ユーザーの言語指定は保持する。空にすると何も足さない | 応答は音声で読み上げられています。説明やツール呼び出しの合間の進捗報告は原則として日本語で書いてください。ただし、コード・識別子・引用はそのまま保持し、ユーザーが指定した言語を優先してください。 |
| 読みを直すモデル（`fixModel`） | `/tts fix` で読み間違いを探すモデル。`haiku` / `sonnet` / `opus`、`session` は会話と同じモデル | haiku |
| 他のセッションと順番に読む（`sharePlayback`） | 複数のセッションが読み上げるとき、1つずつ順番に再生する。オフにすると各セッションがすぐに再生する（音声が重なることがある） | true |
| 順番を待つ上限（秒）（`maxWaitSeconds`） | ほかのセッションが読み上げている間、ツール前の発言を待たせる最大秒数。超えたら捨てる。通知と最終回答は常に待って読む。0 で無制限 | 60 |
| 再生プレイヤー（`player`） | 再生コマンド。`auto` は Windows ネイティブでは ffplay → powershell.exe、それ以外では ffplay → paplay → aplay → afplay → powershell.exe の順に最初に見つかったもの。`claude` は Claude Code に再生させる（上記） | auto |
| VOICEVOX の URL（`voicevoxUrl`） | VOICEVOX 互換エンジンの URL（AivisSpeech は `http://localhost:10101`） | `http://localhost:50021` |
| VOICEVOX のモデル別の声（`voicevoxModelSpeakers`） | モデルごとの VOICEVOX のスタイルの番号。`opus=3, sonnet=2` の形（`/tts voice opus` で選べる。上記） | （未設定） |
| Irodori の URL（`irodoriUrl`） | Irodori-TTS の URL | `http://localhost:8088` |
| Irodori のモデル別の声（`irodoriModelVoices`） | モデルごとの Irodori の声。`opus=a, sonnet=b` の形（`/tts voice opus` で選べる。上記） | （未設定） |
| 読み上げコマンド（`command`） | エンジンが command のときのコマンド。空白区切り、`{out}` が書き出す wav のパスに置き換わり、本文は標準入力で渡る | （未設定） |
| 通知の文: 完了（`noticeDone`） | notify モードで、回答が終わったときに言う文 | 完了しました。 |
| 通知の文: エラー（`noticeError`） | エラーで止まったときに言う文（どのモードでも）。下の3つの理由のときは、それぞれの文を言う | エラーで止まりました。 |
| 通知の文: レート制限（`noticeRateLimit`） | レート制限や利用上限で止まったときに言う文（どのモードでも） | レート制限で止まりました。 |
| 通知の文: サーバー側の問題（`noticeServer`） | API の混雑やサーバー側のエラーで止まったときに言う文（どのモードでも） | サーバー側の問題で止まりました。 |
| 通知の文: アカウントの問題（`noticeAccount`） | ログイン切れや支払いなど、アカウントの問題で止まったときに言う文（どのモードでも） | アカウントの問題で止まりました。 |
| 通知の文: 応答できない（`noticeRefusal`） | モデルが応答を断ったときに言う文（どのモードでも） | 応答できませんでした。 |
| 通知の文: 質問（`noticeQuestion`） | 質問が1件出たとき、質問文の前に言う文 | 質問があります。 |
| 通知の文: 複数の質問（`noticeQuestions`） | 質問が複数出たときに言う文。`{n}` が件数になる | 質問が{n}件あります。 |
| 通知の文: プランの承認（`noticePlan`） | プランの承認待ちで言う文 | プランの確認をお願いします。 |
| 通知の文: コマンドの許可（`noticeCommand`） | Bash の許可ダイアログで、コマンドの説明の前に言う文 | コマンドの確認をお願いします。 |
| 通知の文: ツールの許可（`noticeTool`） | その他のツールの許可ダイアログで言う文 | ツールの許可をお願いします。 |
| 通知の文: ネットワーク許可（`noticeSandbox`） | サンドボックス内のコマンドがネットワークの許可を待つときに言う文 | ネットワークの許可をお願いします。 |
| 通知の文: チームの許可待ち（`noticeTeammate`） | チームのエージェントが許可を待つときに言う文 | チームのエージェントが許可を待っています。 |
| 通知の文: ゴールの提案（`noticeGoal`） | Claude がセッションのゴールを提案したときに言う文 | ゴールの確認をお願いします。 |
| 通知の文: 入力の依頼（`noticeInput`） | MCP サーバーなどが入力を待つときに言う文 | 入力をお願いします。 |
| 通知の文: 上限で省略（`noticeCut`） | 文字数の上限で残りを飛ばすときに言う文。この後に応答の最後の1文を読む | 途中を省略します。 |
| 通知の文: コードの省略（`noticeCode`） | コードブロックを飛ばすところで言う文（stream / final モード） | コードは省略します。 |
| 通知の文: 表の省略（`noticeTable`） | 表を飛ばすところで言う文（stream / final モード） | 表は省略します。 |
| 通知の文: 引用の前（`noticeQuote`） | 引用の最初の文の前につなげて言う文（stream / final モード） | 引用、 |

</details>

通知の文はどれも空にするとその通知の読み上げをスキップできます（注：スキップしても既存の再生は止まります。sandbox / teammate / goal / input を空にした場合は、止めずに読み続けます）。  
質問やコマンドの通知を空にした場合は、質問文・コマンドの説明も読みません。

Irodori の速度の対応範囲は **0.25〜4** です。Mod ではこの下限による入力エラーは出しませんが、範囲外の値は Irodori サーバーが拒否する場合があります。文字数の上限に、省略やコードを知らせる通知文と、省略後に読む最後の1文は含みません。上限をまたぐ文は途中まで読まずに飛ばします。最後の1文が300文字を超える場合は読みません。

音声ファイルはセッション用の一時ディレクトリに保存し、再生後に削除します（Claude Code のファイル操作 `$.fs.remove` で消すので、`rm` や PowerShell は起動しません）。macOS / Linux / WSL では所有者のみアクセスできる権限で作成し、Windows ネイティブではユーザーの一時フォルダ（`%TEMP%`）のアクセス権を引き継ぎます。一時ディレクトリの音声は、セッション終了時・Mod の再読み込み時に削除します。プロセスの強制終了などで清掃が実行できなかった場合は、一時ディレクトリに残ることがあります。定型文の音声は、これとは別に Mod のデータフォルダに残します（[定型文の音声の保存](#定型文の音声の保存)）。

## 前提

- `curl`（Windows では `curl.exe`）
- `mktemp`（macOS / Linux / WSL の一時ディレクトリ作成に使用）
- Windows ネイティブ: Windows PowerShell（`powershell.exe`、一時ディレクトリの作成・削除と再生に使用）
- 再生: `ffplay` / `paplay` / `aplay` / `afplay` / `powershell.exe`（Windows・WSL）のいずれか（`player: auto` で自動選択）。`player: claude` では不要（macOS / Linux / WSL では `base64` を使う）

## 開発

<details>
<summary>開発者向け: エンジンの追加・lint・テスト・リリースの手順</summary>

```sh
npm install
CLAUDE_CODE_PLUGIN_DIR_WATCH=1 claude --init-only --plugin-dir .  # .claude-plugin/types/ を生成（型チェックに必要）
npm run check  # lint・validate・型チェック・test をまとめて実行
```

個別には `npm run lint` / `npm run validate` / `npm run typecheck` / `npm test` で実行できます。Biome と TypeScript は devDependencies で固定し、`claude` は PATH にあるものを使います。

CI（`.github/workflows/ci.yml`）は main への push と PR で lint を実行し、Linux・Windows で validate・型チェック・test を実行します。型チェックの前に、上記の初期化コマンドで `.claude-plugin/types/` を生成します。対話セッションや API キーは不要です。

API は early access のため、Claude Code の更新で変わることがある（CI で確認しているバージョン: 2.1.333）。


### エンジンを追加する

エンジンは `hooks/engines/` に1ファイルずつある（`irodori.ts` / `voicevox.ts` / `command.ts`）。追加するには:

1. `hooks/engines/<name>.ts` に `Engine`（`engine.ts` の型）を書く。`load(options, isWindows)` で自分の設定を読み、`synthesis(text, out)` で wav を `out` に書くコマンド列を返す。`trouble` には、設定が足りないとき（`unset`）と応答しないとき（`down`）に、何が起きていてどう直すかを書く（`/tts` などに出る）。声の一覧があれば `voices` も。合成しながら WAV を標準出力に書けるなら `stream(text)` も（WAV 以外を返すと、その文は `synthesis` で読み直す）
2. `hooks/engines/index.ts` の `ENGINES` に足す
3. `.claude-plugin/plugin.json` の `userConfig.engine.options` と `userConfig.fallback.options` に名前を足し、そのエンジンの設定項目を追加する
4. `hooks/config-rows.ts` の `ENGINE_ROWS` に、追加した項目を足す（そのエンジンを使っていないときは `/config` に出さず、声の項目は、固定したフォルダでの名前も決める）

設定の名前は `plugin.json` の `title` で決まります。コマンドの返事に出す分は `hooks/titles.ts` に、全部を上の「設定一覧」に書いていて、食い違うと `npm run lint` が失敗します。


### 状態を別の Mod で表示する

この Mod が画面に出すのは、回答の下の読み直しボタンと、エンジンが落ちたときのステータス行だけです。読んでいる文やエンジンの状態は `$.state` に公開しているので、表示は別の Mod で作れます。型は `types/index.d.ts` の `SpeechState` / `EngineState` です。

| キー | 中身 |
|---|---|
| `{ plugin: "tts", key: "speech" }` | `state`（`idle` / `preparing` / `waiting` / `playing`）と、待っている・読んでいる文の `text` |
| `{ plugin: "tts", key: "engine" }` | 使っているエンジンの `name`・`voice`（共通の声。モデルごとの声は含まない）と `status`（`checking` / `ok` / `down` / `unset` / `off`） |

`ui.render` の中で `$.state.get` すると、値が変わるたびに描き直されます。書けるのはこの Mod だけです。

### 別の Mod から読み上げる

`$.tts` を公開しているので、別の Mod からこのセッションに読み上げさせられます。型は `types/index.d.ts` の `Tts` です。呼ぶ側の `plugin.json` の `dependencies` に `"tts"` を足すと、`$.tts` に型が付きます。

```ts
const result = await $.tts.speak({ text: "ビルドが終わりました。" })
// { isQueued: true }、または { isQueued: false, reason: "off" | "empty" | "ended" }
await $.tts.stop()
```

| メソッド | 内容 |
|---|---|
| `speak({ text, interrupt? })` | `text` を `/tts test` と同じ整形で読む（コードブロック・表・URL は読まない）。キューに入った時点で返り、読み終わりは待たない（`speech` の状態で分かる）。`interrupt: true` で、読んでいるものとキューを止めてすぐ読む（`stop()` と同じく、ストリーミング中の返答の残りも読まない） |
| `stop()` | 読んでいるものとキューを止める。ストリーミング中の返答の残りも読まず、その返答がターンの回答なら、ターンの終わりにも読まない（final モードも同じ）。`/tts stop` と違い、次の応答からはまた読む |

`speak` は読み上げモードに関係なく読み、1回の応答の文字数の上限もかかりません。複数のセッションの間では通知と同じく最優先です。`/tts off` の間は読まずに `reason: "off"`、セッションが終わった後は `reason: "ended"` を返します。セッションが始まる前に呼んだ分は、始まってから読みます。

実装例: [gh-inbox-tts](https://github.com/kajidog/cc-mods-gh-inbox/tree/main/plugins/gh-inbox-tts)（GitHub の通知を `$.tts.speak` で読み上げる Mod）

### 変更履歴とリリース

変更履歴は [CHANGELOG.md](CHANGELOG.md) にまとめています。[Changesets](https://changesets.dev/) で変更メモを集め、GitHub Actions がリリース用 PR を作成・更新します。

開発時は Node.js 22.11 以降の 22 系、24 系、または 26 以降と、npm 10.9 以降を使います。

```sh
npm ci
npm run changeset
```

`patch`（修正）・`minor`（機能追加）・`major`（互換性のない変更）を選び、変更内容を日本語で入力します。生成された `.changeset/*.md` をコードと一緒にコミットしてください。ドキュメントや CI だけの変更ではメモは不要です。

1. 変更メモを含む PR を main にマージする。
2. Actions が `chore: release tts` という PR を作成・更新する。CHANGELOG への追記と、`package.json`・`package-lock.json`・`.claude-plugin/plugin.json` のバージョン更新がまとまります。
3. 内容を確認してリリース用 PR をマージする。利用者は `claude plugin update tts` と `/reload-plugins` で更新できます。

最初に GitHub リポジトリの **Settings → Actions → General → Workflow permissions** で **Allow GitHub Actions to create and approve pull requests** を有効にしてください（[Changesets の設定手順](https://github.com/changesets/action/tree/v2#requirements)）。標準の `GITHUB_TOKEN` を使うため、追加のトークンは不要です。自動作成された PR の CI が承認待ちになった場合は、PR 画面の **Approve workflows to run** で実行を承認してください（[GitHub の仕様](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow)）。

手元でリリース差分を生成する場合は `npm run release:version`、バージョンの整合性確認は `npm run check:version` を使います。履歴の生成時はプラグイン側も同期するため、`changeset version` 単体では実行しません。バージョン管理用の `package.json` は `private: true` で、npm 公開や GitHub Release の作成は行いません。

</details>

## ライセンス

[MIT License](LICENSE)
