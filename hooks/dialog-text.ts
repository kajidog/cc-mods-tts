import type { ModelApiError } from "claude-code"

import type { Notices } from "./config"
import { type Reader, type Spoken, toSentences } from "./speech-text"

/** Tools whose call itself opens a dialog for the person; the rest open one only to ask permission. */
export const DIALOG_TOOLS: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode"])

/**
 * What is said as a dialog opens: `notice`, a short line from the settings
 * that is cached and plays at once (empty: none), then `detail`, synthesized
 * each time.
 */
export type DialogSpeech = { notice: string; detail: Spoken[] }

/**
 * The notice said as the session starts waiting on the person, by `waitingFor` as `session.state` names
 * it; empty where its setting is. Undefined where none is due here: a permission prompt is announced with
 * its tool by the hooks above, and a dialog open is often one the person opened (Claude Code notifies none).
 */
export function waitingNotice(waitingFor: string | undefined, notices: Notices): string | undefined {
  switch (waitingFor) {
    case "sandbox request":
      return notices.sandbox
    case "worker request":
      return notices.teammate
    case "goal proposal":
      return notices.goal
    case "input needed":
      return notices.input
    default:
      return undefined
  }
}

/**
 * The notice said as an API error ends a turn, by the kind StopFailure named just before it: the
 * rate limit, the server's side and the account each have their own; any other, or none heard, the error's.
 */
export function failureNotice(error: ModelApiError | undefined): keyof Notices {
  switch (error) {
    case "rate_limit":
      return "rateLimit"
    case "overloaded":
    case "server_error":
      return "server"
    case "authentication_failed":
    case "oauth_org_not_allowed":
    case "account_on_hold":
    case "verification_required":
    case "billing_error":
    case "cloud_credential_error":
      return "account"
    default:
      return "error"
  }
}

/** What is said as `tool` opens a dialog; `read` reads the dictionary's words in what it reads of the call. */
export function dialogSpeech(tool: string, input: unknown, notices: Notices, read?: Reader): DialogSpeech {
  const fields = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>
  switch (tool) {
    case "AskUserQuestion": {
      const questions = Array.isArray(fields.questions) ? (fields.questions as { question?: unknown }[]) : []
      // Several questions are counted, not read: the dialog shows them one at a time.
      if (questions.length > 1) return { notice: notices.questions.replaceAll("{n}", String(questions.length)), detail: [] }
      const question = questions[0]?.question
      return { notice: notices.question, detail: notices.question !== "" && typeof question === "string" ? toSentences(question, read) : [] }
    }
    case "ExitPlanMode":
      return { notice: notices.plan, detail: [] }
    case "Bash": {
      const { description } = fields
      return { notice: notices.command, detail: notices.command !== "" && typeof description === "string" ? toSentences(description, read) : [] }
    }
    default:
      return { notice: notices.tool, detail: [] }
  }
}
