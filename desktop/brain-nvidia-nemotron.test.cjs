"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { PROVIDERS, detectProvider } = require("./brain-llm.cjs");

test("NVIDIA keys select the Nemotron NIM provider", () => {
  assert.equal(detectProvider("nvapi-test-key"), "nvidia");
  assert.equal(PROVIDERS.nvidia.baseUrl, "https://integrate.api.nvidia.com/v1");
  assert.equal(PROVIDERS.nvidia.model, "nvidia/nemotron-3.5-lightning-30b-a3b");
});
