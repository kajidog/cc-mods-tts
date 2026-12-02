import { expect, test } from "claude-code/testing"

import { type EscapeState, isEscapeForSpeech } from "../hooks/escape"

const speaking: EscapeState = { isOn: true, isSpeaking: true, activity: { status: "idle" } }
const esc = { key: "escape", action: "chat:cancel" }

test("Esc at an idle prompt stops the reading while something is said", async () => {
  expect(isEscapeForSpeech(esc, speaking)).toBe(true)
  expect(isEscapeForSpeech({ key: "escape" }, speaking)).toBe(true)
})

test("Esc goes on as ever with nothing said, or with tts or the setting off", async () => {
  expect(isEscapeForSpeech(esc, { ...speaking, isSpeaking: false })).toBe(false)
  expect(isEscapeForSpeech(esc, { ...speaking, isOn: false })).toBe(false)
})

test("Esc goes on while Claude works or waits on the person, for it to interrupt or answer", async () => {
  expect(isEscapeForSpeech(esc, { ...speaking, activity: { status: "busy" } })).toBe(false)
  expect(isEscapeForSpeech(esc, { ...speaking, activity: { status: "waiting", waitingFor: "sandbox request" } })).toBe(false)
})

test("Esc that closes suggestions or leaves attachments, or is held with a modifier, goes on", async () => {
  expect(isEscapeForSpeech({ key: "escape", action: "autocomplete:dismiss" }, speaking)).toBe(false)
  expect(isEscapeForSpeech({ key: "escape", action: "attachments:exit" }, speaking)).toBe(false)
  expect(isEscapeForSpeech({ key: "escape", action: "chat:cancel", shift: true }, speaking)).toBe(false)
  expect(isEscapeForSpeech({ key: "escape", action: "chat:cancel", meta: true }, speaking)).toBe(false)
  expect(isEscapeForSpeech({ key: "x" }, speaking)).toBe(false)
})
