import { expect, test } from "claude-code/testing"

import { dialogSpeech as speechWith, failureNotice, waitingNotice } from "../hooks/dialog-text"

const notices = {
  done: "",
  error: "",
  rateLimit: "",
  server: "",
  account: "",
  refusal: "",
  question: "質問があります。",
  questions: "質問が{n}件あります。",
  plan: "",
  command: "コマンドの確認をお願いします。",
  tool: "ツールの許可をお願いします。",
  sandbox: "ネットワークの許可をお願いします。",
  teammate: "チームのエージェントが許可を待っています。",
  goal: "ゴールの確認をお願いします。",
  input: "入力をお願いします。",
  cut: "",
  code: "",
  table: "",
  quote: "",
}
const dialogSpeech = (tool: string, input: unknown) => speechWith(tool, input, notices)

test("reads a single question after its notice", async () => {
  expect(dialogSpeech("AskUserQuestion", { questions: [{ question: "**本当に**いいですか？" }] })).toEqual({
    notice: "質問があります。",
    detail: ["本当にいいですか？"],
  })
})

test("counts several questions instead of reading them", async () => {
  const questions = [{ question: "一つ目？" }, { question: "二つ目？" }, { question: "三つ目？" }]
  expect(dialogSpeech("AskUserQuestion", { questions })).toEqual({ notice: "質問が3件あります。", detail: [] })
})

test("reads a Bash call's description, not its command", async () => {
  expect(dialogSpeech("Bash", { command: "rm -rf build", description: "ビルド結果を消す" }).detail).toEqual(["ビルド結果を消す"])
  expect(dialogSpeech("Bash", { command: "ls" })).toEqual({ notice: "コマンドの確認をお願いします。", detail: [] })
})

test("says only the notice for other tools", async () => {
  expect(dialogSpeech("Write", { file_path: "/a", content: "x" })).toEqual({ notice: "ツールの許可をお願いします。", detail: [] })
})

test("empty notices also silence the question and command description", async () => {
  const muted = { ...notices, question: "", command: "" }
  expect(speechWith("AskUserQuestion", { questions: [{ question: "聞こえますか？" }] }, muted)).toEqual({ notice: "", detail: [] })
  expect(speechWith("Bash", { description: "説明です。" }, muted)).toEqual({ notice: "", detail: [] })
})

test("names each wait no dialog notice covers by its own notice", async () => {
  expect(waitingNotice("sandbox request", notices)).toBe("ネットワークの許可をお願いします。")
  expect(waitingNotice("worker request", notices)).toBe("チームのエージェントが許可を待っています。")
  expect(waitingNotice("goal proposal", notices)).toBe("ゴールの確認をお願いします。")
  expect(waitingNotice("input needed", notices)).toBe("入力をお願いします。")
})

test("leaves a permission prompt to its tool's notice, and a dialog or an unknown wait unannounced", async () => {
  expect(waitingNotice("permission prompt", notices)).toBeUndefined()
  expect(waitingNotice("dialog open", notices)).toBeUndefined()
  expect(waitingNotice("something new", notices)).toBeUndefined()
  expect(waitingNotice(undefined, notices)).toBeUndefined()
})

test("an API error is said by its kind: the rate limit, the server's side, the account, else as an error", () => {
  expect(failureNotice("rate_limit")).toBe("rateLimit")
  for (const error of ["overloaded", "server_error"] as const) expect(failureNotice(error)).toBe("server")
  for (const error of ["authentication_failed", "oauth_org_not_allowed", "account_on_hold", "verification_required", "billing_error", "cloud_credential_error"] as const) {
    expect(failureNotice(error)).toBe("account")
  }
  for (const error of ["invalid_request", "model_not_found", "max_output_tokens", "unknown", undefined] as const) expect(failureNotice(error)).toBe("error")
})
