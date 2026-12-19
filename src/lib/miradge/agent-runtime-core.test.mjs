import test from "node:test";
import assert from "node:assert/strict";
import { createMiradgeAgentCore, extractSpeculativeOpen } from "./agent-runtime-core.ts";

test("extracts only an allowlisted reversible app launch from partial speech", () => {
  assert.equal(extractSpeculativeOpen("open WhatsApp and call"), "whatsapp");
  assert.equal(extractSpeculativeOpen("please launch Chrome now"), "chrome");
  assert.equal(extractSpeculativeOpen("Hey MIRADGE, open WhatsApp and call"), "whatsapp");
  assert.equal(extractSpeculativeOpen("open my bank and transfer money"), null);
});

test("opens WhatsApp on a partial transcript without waiting for the contact name", async () => {
  const launched = [];
  const core = createMiradgeAgentCore({ adapters: { android: { launchApp: async app => launched.push(app) } } });
  const result = await core.acceptSpeech({ platform: "android", sessionId: "s1", transcript: "open WhatsApp and call", isFinal: false });
  assert.equal(result.status, "speculated");
  assert.deepEqual(launched, ["whatsapp"]);
});

test("does not repeat a speculative launch for repeated partial transcripts", async () => {
  let count = 0;
  const core = createMiradgeAgentCore({ adapters: { android: { launchApp: async () => { count += 1; } } } });
  await core.acceptSpeech({ platform: "android", sessionId: "s1", transcript: "open WhatsApp", isFinal: false });
  await core.acceptSpeech({ platform: "android", sessionId: "s1", transcript: "open WhatsApp and call", isFinal: false });
  assert.equal(count, 1);
});

test("never calls from a partial transcript; calls only after final transcript and unique contact resolution", async () => {
  const calls = [];
  const core = createMiradgeAgentCore({ adapters: { android: {
    launchApp: async () => {},
    resolveContact: async name => [{ id: "c1", name }],
    callContact: async contact => { calls.push(contact.id); return { ok: true }; },
  } } });
  await core.acceptSpeech({ platform: "android", sessionId: "s1", transcript: "open WhatsApp and call", isFinal: false });
  assert.deepEqual(calls, []);
  const result = await core.acceptSpeech({ platform: "android", sessionId: "s1", transcript: "open WhatsApp and call Alex", isFinal: true });
  assert.equal(result.status, "action_dispatched");
  assert.deepEqual(calls, ["c1"]);
});

test("asks for clarification rather than guessing between duplicate contacts", async () => {
  let called = false;
  const core = createMiradgeAgentCore({ adapters: { android: {
    resolveContact: async name => [{ id: "1", name }, { id: "2", name: name + " Work" }],
    callContact: async () => { called = true; return { ok: true }; },
  } } });
  const result = await core.acceptSpeech({ platform: "android", sessionId: "s1", transcript: "call Alex", isFinal: true });
  assert.equal(result.status, "needs_clarification");
  assert.equal(called, false);
});

test("planner cannot claim success without independent goal verification", async () => {
  const core = createMiradgeAgentCore({
    adapters: { web: {
      observe: async () => ({ title: "done" }),
      perform: async () => ({ ok: true }),
      verifyGoal: async () => ({ verified: false, detail: "Expected result is missing." }),
    } },
    planner: async () => ({ done: true, summary: "Finished" }),
  });
  const result = await core.run({ platform: "web", goal: "submit the form" });
  assert.equal(result.status, "failed");
  assert.match(result.detail, /missing/i);
});

test("approval-gated actions stop as blocked when approval is denied", async () => {
  let performed = false;
  const core = createMiradgeAgentCore({
    adapters: { chrome: {
      observe: async () => ({}),
      perform: async () => { performed = true; },
      verifyGoal: async () => ({ verified: true }),
    } },
    planner: async () => ({ action: { type: "submit_form" } }),
  });
  const result = await core.run({ platform: "chrome", goal: "submit", approve: async () => false });
  assert.equal(result.status, "blocked");
  assert.equal(performed, false);
});

test("cancellation is checked before each action", async () => {
  const controller = new AbortController();
  controller.abort();
  let performed = false;
  const core = createMiradgeAgentCore({
    adapters: { desktop: {
      observe: async () => ({}),
      perform: async () => { performed = true; },
      verifyGoal: async () => ({ verified: true }),
    } },
    planner: async () => ({ action: { type: "click" } }),
  });
  const result = await core.run({ platform: "desktop", goal: "click", signal: controller.signal });
  assert.equal(result.status, "cancelled");
  assert.equal(performed, false);
});

test("verification exceptions are failures, never successful completion", async () => {
  const core = createMiradgeAgentCore({
    adapters: { web: {
      observe: async () => ({}),
      perform: async () => ({}),
      verifyGoal: async () => { throw new Error("verifier unavailable"); },
    } },
    planner: async () => ({ done: true }),
  });
  const result = await core.run({ platform: "web", goal: "finish task" });
  assert.equal(result.status, "failed");
  assert.match(result.detail, /verifier unavailable/i);
});

test("approval transport errors fail closed", async () => {
  let performed = false;
  const core = createMiradgeAgentCore({
    adapters: { chrome: {
      observe: async () => ({}),
      perform: async () => { performed = true; },
      verifyGoal: async () => ({ verified: true }),
    } },
    planner: async () => ({ action: { type: "call_contact" } }),
  });
  const result = await core.run({ platform: "chrome", goal: "call a contact", approve: async () => { throw new Error("approval UI offline"); } });
  assert.equal(result.status, "blocked");
  assert.equal(performed, false);
});
