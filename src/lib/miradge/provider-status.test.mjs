import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyProviderAvailability,
  providerUnavailableCode,
  providerUnavailableMessage,
} from "./provider-status.ts";

test("distinguishes deployments with no provider keys", () => {
  assert.equal(classifyProviderAvailability(0, 0, false), "not-configured");
  assert.equal(providerUnavailableCode("not-configured"), "AI_PROVIDER_NOT_CONFIGURED");
  assert.match(providerUnavailableMessage("not-configured"), /no AI provider keys configured/i);
});

test("distinguishes missing vision capability from missing all providers", () => {
  assert.equal(classifyProviderAvailability(3, 0, true), "vision-not-configured");
  assert.equal(providerUnavailableCode("vision-not-configured"), "VISION_PROVIDER_NOT_CONFIGURED");
  assert.equal(classifyProviderAvailability(3, 2, true), null);
});

test("distinguishes configured providers that all failed", () => {
  assert.equal(classifyProviderAvailability(2, 1, false, true), "provider-failed");
  assert.equal(providerUnavailableCode("provider-failed"), "AI_PROVIDERS_FAILED");
  assert.match(providerUnavailableMessage("provider-failed"), /all attempts failed/i);
});
