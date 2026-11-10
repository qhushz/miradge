import assert from "node:assert/strict";
import test from "node:test";
import { providerStartupPriority } from "./provider-routing.ts";

test("OpenRouter is attempted before providers currently returning billing and model errors", () => {
  assert.ok(providerStartupPriority("openrouter") < providerStartupPriority("cerebras"));
  assert.ok(providerStartupPriority("openrouter-2") < providerStartupPriority("groq"));
  assert.ok(providerStartupPriority("openrouter") < providerStartupPriority("gemini"));
});

test("the Lovable gateway remains an early fallback without removing other providers", () => {
  assert.ok(providerStartupPriority("fallback") < providerStartupPriority("cerebras"));
  assert.ok(providerStartupPriority("fallback") < providerStartupPriority("mistral"));
});

test("smart effort retains reasoning-provider priority after the OpenRouter fast path", () => {
  assert.ok(providerStartupPriority("openrouter", "smart") < providerStartupPriority("deepseek", "smart"));
  assert.ok(providerStartupPriority("deepseek", "smart") < providerStartupPriority("groq", "smart"));
});
