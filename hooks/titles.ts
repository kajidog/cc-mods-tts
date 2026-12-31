/**
 * The titles `/config` gives the settings, for replies to name one as the person finds it there.
 * plugin.json holds the ones shown; `npm run lint` checks that the two agree (scripts/check-titles.mjs).
 */
export const TITLES = {
  mode: "読むもの",
  summary: "長い回答は要約だけ読む",
  engine: "エンジン",
  speed: "速さ",
  volume: "音量",
  fallback: "予備のエンジン",
  maxCharsPerTurn: "読む文字数の上限",
  interruptOnPrompt: "送信したら読み上げを止める",
  stopOnEscape: "Esc で読み上げを止める",
  modelPrompt: "Claude への指示",
  fixModel: "読みを直すモデル",
  sharePlayback: "他のセッションと順番に読む",
  player: "再生プレイヤー",
  voicevoxSpeaker: "VOICEVOX の声（番号）",
  irodoriVoice: "Irodori の声",
  command: "読み上げコマンド",
} as const
