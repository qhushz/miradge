import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyProviderAvailability,
  providerUnavailableCode,
  providerUnavailableMessage,
} from "./provider-status.ts";

test("distinguishes deployments with no provider keys", () => {
  assert.equal(classifyProviderAvailability(0, 0, false), "not-configured");
  assert.equal(providerUnavailableCode("not-configured"), "AI_REQUEST_TEMPORARILY_UNAVAILABLE");
  assert.equal(providerUnavailableMessage("not-configured"), "I couldn't generate a response just now. Your message is still here—please try again in a moment.");
});

test("distinguishes missing vision capability from missing all providers", () => {
  assert.equal(classifyProviderAvailability(3, 0, true), "vision-not-configured");
  assert.equal(providerUnavailableCode("vision-not-configured"), "IMAGE_REQUEST_TEMPORARILY_UNAVAILABLE");
  assert.equal(classifyProviderAvailability(3, 2, true), null);
});

test("distinguishes configured providers that all failed", () => {
  assert.equal(classifyProviderAvailability(2, 1, false, true), "provider-failed");
  assert.equal(providerUnavailableCode("provider-failed"), "AI_REQUEST_TEMPORARILY_UNAVAILABLE");
});


test("public provider failures never disclose vendors, keys, models, hosting, or logs", () => {
  for (const reason of ["not-configured", "vision-not-configured", "provider-failed"]) {
    const message = providerUnavailableMessage(reason);
    assert.doesNotMatch(message, /vercel|api.?key|environment|model.?id|server.?log|provider|cerebras|groq|gemini|deepseek|openai|openrouter/i);
    assert.doesNotMatch(providerUnavailableCode(reason), /provider|vercel|model|key|cerebras|groq|gemini|deepseek|openai|openrouter/i);
  }
});

test("server-side unavailable errors retain structured retry classification", async () => {
  const { providerUnavailableError } = await import("./provider-status.ts");
  const error = providerUnavailableError("not-configured");
  assert.equal(error.code, "MIRADGE_PROVIDER_UNAVAILABLE");
  assert.equal(error.providerUnavailableReason, "not-configured");
  assert.match(error.message, /couldn't generate a response/i);
  assert.doesNotMatch(error.message, /vercel|api.?key|environment|model.?id|server.?log/i);
});
