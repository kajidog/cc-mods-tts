/**
 * One choice of a picker: `value` is what the matching `/tts` command takes; `group`, what it is one
 * of (a voice, its character), by which many choices are picked in two steps.
 */
export type PickerOption = { value: string; label?: string; group?: string }

/** The settings a `/tts` command or the picker changes. */
export type Setting = "mode" | "summary" | "engine" | "voice" | "speed" | "volume"

/**
 * What a pick in the picker does: save a setting, replay a block of the conversation, or open the
 * voices for the model picked.
 */
export type PickerAction = Setting | "replay" | "model"

/** What the picker pane offers: what a pick does, its choices, the one in use. */
export type Picker = {
  action: PickerAction
  title: string
  /** The command that takes a choice, said where the choices can only be read. */
  usage: string
  options: PickerOption[]
  value: string
  /** Omitted when opened: start on the page containing the current value. */
  page?: number
  /** The group whose choices are listed; absent, many choices are listed by group. */
  group?: string
  /** A voice picked for this model alone (`/tts voice <model>`); absent for the voice the rest read with. */
  model?: string
}

/** Which dictionary file a word is kept in: the one every directory reads, or this repository's (this folder's outside one). */
export type DictionaryScope = "user" | "repo"

/**
 * A word the dictionary pane lists, from a sentence read lately: `reading` is how it is read now,
 * by the dictionary where `scope` names the file holding it, else as the engine says (absent where
 * the engine does not say).
 */
export type DictionaryRow = { word: string; reading?: string; scope?: DictionaryScope; sentence: string }

/** A reading the model proposes for a word read wrong: `heard`, how the engine read it; `isTaken`, whether it is saved. */
export type Proposal = { word: string; heard?: string; reading: string; isTaken: boolean }

/**
 * What the dictionary pane shows: the words of what was read lately (`words`), the model looking
 * for words read wrong (`fixing`), or what it proposes (`review`). `scope` is where a word is saved,
 * one of `scopes`, the files there are here; `isRepo`, whether this folder is in a repository;
 * `note`, what the last step said.
 */
export type DictionaryView = { scope: DictionaryScope; scopes: DictionaryScope[]; isRepo: boolean; note?: string } & (
  | {
      kind: "words"
      /** The last sentence read, and how the engine read it. */
      last?: { text: string; reading?: string }
      rows: DictionaryRow[]
      /** The row whose reading the field below the list takes; absent while none is picked. */
      editing?: number
    }
  | {
      kind: "fixing"
      /** The search going on, whose proposals take the pane while it still shows this; absent once one ended. */
      search?: number
    }
  | {
      kind: "review"
      proposals: Proposal[]
      /** Counts the readings written in the field below the list, which is drawn empty again after each. */
      edits: number
      /** The proposal last taken or left out, which the list stays on. */
      at?: number
    }
)

/**
 * What this session is saying, for another mod to show; tts itself draws only that it waits, under an answer.
 * idle: nothing left to say. preparing: the next sentence is being synthesized.
 * waiting: a clip waits for another session to finish. playing: a clip plays.
 */
export type SpeechState = {
  state: "idle" | "preparing" | "waiting" | "playing"
  /** The sentence waiting or playing, as sent to the engine; null otherwise. */
  text: string | null
}

/** The engine in use, for another mod to show; `status` is "off" while tts is off. */
export type EngineState = {
  name: string
  voice: string
  status: "checking" | "ok" | "down" | "unset" | "off"
}

/**
 * An answer a row under it reads again: `id` is the row's, as `$.ui.place` was given it; `model`,
 * the model that wrote it, whose voice reads it again.
 */
export type AnswerRow = { id: string; text: string; model?: string }

/** The rows placed under answers, newest last; `reading` is the row whose answer is being read. */
export type AnswerRows = {
  rows: AnswerRow[]
  /** How many rows were ever placed: numbers the next one's id, so a reload never reuses one. */
  count: number
  reading: string | null
}

/** What another mod asks this session to say through `$.tts.speak`. */
export type TtsSpeakRequest = {
  /** Markdown or plain text, formatted as `/tts test` formats it: code, tables and URLs are not read. */
  text: string
  /**
   * Stop what is being said and queued first, so this is heard at once, as `stop` does: the rest of
   * the response streaming now is not read either. Otherwise it is said after what is queued.
   */
  interrupt?: boolean
}

/**
 * Whether the text was queued; it resolves once queued, not once said (watch `speech` for that).
 * off: tts is off. empty: formatting left nothing to read. ended: the session has ended.
 */
export type TtsSpeakResult = { isQueued: true } | { isQueued: false; reason: "off" | "empty" | "ended" }

/**
 * `$.tts`, for another mod to have this session speak. Speech asked for here goes first among
 * sessions, as notices do, in any read mode, without the per-response character limit.
 */
export type Tts = {
  speak: (request: TtsSpeakRequest) => Promise<TtsSpeakResult>
  /**
   * Stops what is being said and drops what is queued, the response streaming now included: the turn's
   * end does not read it as the answer either, in any mode. The turn's later responses are read.
   */
  stop: () => Promise<void>
}

/** EngineState under another name: inside `declare module "claude-code"`, EngineState names the engine's own values. */
export type TtsEngineState = EngineState

declare module "claude-code" {
  interface EngineInterface {
    tts: Tts
  }

  interface PluginState {
    tts: {
      /** The picker a `/tts` command without a value opened last; null before any. */
      picker: Picker | null
      /** What the dictionary pane `/tts dict` and `/tts fix` open shows; null before it opens. */
      dictionary: DictionaryView | null
      /** Proposals found once the pane had closed or moved on: the next `/tts fix` opens them, not another search. */
      dictionaryFound: (DictionaryView & { kind: "review" }) | null
      /** Private audio directory owned by the current module, cleaned on reload or exit. */
      audioDirectory: string | null
      /** Names this session on the floor other sessions share, so a reload keeps holding it. */
      floorId: string | null
      /** The answers the rows under them read again, kept across a reload with the rows. */
      answers: AnswerRows
      /** Published for other mods: what this session is saying. */
      speech: SpeechState
      /** Published for other mods: the engine in use and whether it answers. */
      engine: TtsEngineState
    }
  }
}
