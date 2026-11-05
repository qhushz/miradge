import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("TTS provider failure is machine-readable and refunds both audio and request credits", async () => {
  const route = await read("../../routes/api/tts.ts");
  assert.ok(route.includes('code: "TTS_PROVIDER_UNAVAILABLE"'));
  assert.ok(route.includes('await refundCredit(request, "audio_minutes", audioUnits)'));
  assert.ok(route.includes('await refundCredit(request, "requests")'));
});

test("chat uses device speech only for an explicit TTS provider-unavailable response", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  const speakStart = chat.indexOf("const speak = useCallback");
  const speakEnd = chat.indexOf("const runAgentCommand", speakStart);
  const speak = chat.slice(speakStart, speakEnd > speakStart ? speakEnd : undefined);
  assert.ok(chat.includes("window.speechSynthesis"));
  assert.ok(chat.includes("new SpeechSynthesisUtterance"));
  assert.ok(chat.includes("speech.speak(utterance)"));
  assert.ok(speak.includes('data.code === "TTS_PROVIDER_UNAVAILABLE"'));
  assert.ok(speak.includes("startSystemVoiceFallback(text)"));
  assert.ok(speak.indexOf("readQuotaError(res)") < speak.indexOf("startSystemVoiceFallback(text)"), "quota blocks must never be bypassed by the free fallback");
  assert.ok(speak.includes('await appendAssistant("Online voice generation is unavailable'), "the user must be told that a system voice was used");
});
