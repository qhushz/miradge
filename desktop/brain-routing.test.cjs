"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createBrain, RISK } = require("./agent-brain.cjs");
const { createVoiceTaskRouter } = require("./voice-task-router.cjs");
const { createBrainService } = require("./brain-service.cjs");

test("voice router lets the AI brain plan everything when the user has a key", async () => {
  const seen = [];
  const router = createVoiceTaskRouter({
    preview: async () => { seen.push("preview"); return { summary: "x", requiresConfirmation: false }; },
    run: async () => { seen.push("run"); return { message: "ran" }; },
    chat: async (t) => { seen.push("chat:" + t); return "planned"; },
    useBrain: () => true
  });
  const out = await router.handle("search youtuybe in chroe and open prem dhillon in it");
  assert.equal(out.kind, "chat");
  assert.deepEqual(seen, ["chat:search youtuybe in chroe and open prem dhillon in it"]);
});

test("voice router keeps the phrase matcher as the offline fallback", async () => {
  const router = createVoiceTaskRouter({ preview: async () => ({ summary: "s", requiresConfirmation: false }), run: async () => ({ message: "opened" }), chat: async () => "chat", useBrain: () => false });
  assert.equal((await router.handle("open youtube")).kind, "executed");
});

test("main routes to the brain before the phrase matcher when online with a key", () => {
  const main = fs.readFileSync(path.join(__dirname, "main.cjs"), "utf8");
  const submit = main.slice(main.indexOf("async function ipcAssistantSubmit"), main.indexOf("function sendVoiceCommand"));
  assert.ok(submit.indexOf("hasOnlineBrain()") > -1 && submit.indexOf("hasOnlineBrain()") < submit.indexOf("localAgent.preview"), "brain must be tried before localAgent.preview");
});

test("hasOnlineBrain needs both a saved key and a connection", () => {
  const make = (key, online) => createBrainService({ localAgent: { run: async () => ({}), preview: () => ({}) }, keys: { load: () => key, save() {}, clear() {} }, isOnline: () => online });
  assert.equal(make({ provider: "openai", apiKey: "k", model: "m" }, true).hasOnlineBrain(), true);
  assert.equal(make({ provider: "openai", apiKey: "k", model: "m" }, false).hasOnlineBrain(), false);
  assert.equal(make(null, true).hasOnlineBrain(), false);
});

test("identical read calls are allowed again after a state-changing step", async () => {
  let n = 0;
  const llm = async () => { n += 1; return n < 6 ? { type: "tool_call", tool: n % 2 ? "read" : "go", args: {}, say: "" } : { type: "final", say: "done" }; };
  const tools = {
    read: { risk: RISK.READ, description: "r", execute: async () => "page" },
    go: { risk: RISK.READ, changesState: true, description: "g", execute: async () => "moved", verify: async () => ({ ok: true }) }
  };
  const out = await createBrain({ llm, tools }).run("browse");
  assert.equal(out.ok, true, out.reply);
});
