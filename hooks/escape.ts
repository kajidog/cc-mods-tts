import type { ClientKeyEvent, SessionState as SessionActivity } from "claude-code"

/** A key pressed at the prompt, with what the key alone is bound to there (`ui.key`). */
export type PromptKey = ClientKeyEvent & { action?: string }

/** What decides whether Esc stops the reading. */
export type EscapeState = {
  /** tts on and the setting on. */
  isOn: boolean
  /** Something is being said, prepared, or waiting for another session to finish. */
  isSpeaking: boolean
  /** What the session is doing, as `session.state` last said. */
  activity: SessionActivity
}

/**
 * Whether Esc pressed at the prompt stops the reading instead of doing what it does there. Only while the
 * session is idle: while Claude works, Esc interrupts it, and the aborted turn stops the reading too. And
 * only where Esc would cancel at the prompt (`chat:cancel`), not close suggestions or leave attachments.
 */
export function isEscapeForSpeech(key: PromptKey, state: EscapeState): boolean {
  if (!state.isOn || !state.isSpeaking || state.activity.status !== "idle") return false
  if (key.key !== "escape" || key.ctrl === true || key.shift === true || key.meta === true) return false
  return key.action === undefined || key.action === "chat:cancel"
}
