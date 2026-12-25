"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createActionLog, safeArgs } = require("./action-log.cjs");
const { runHealthCheck } = require("./health-check.cjs");

test("action log records steps, hides typed text and secrets, and survives restart", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "alog-")), "log.jsonl");
  let t = 1000; const log = createActionLog({ file, now: () => (t += 10) });
  log.startRun("open youtube and play ac dc", "voice");
  log.event({ state: "thinking" });
  log.event({ state: "done", tool: "browser_search", say: "Searching", args: { query: "ac dc", text_to_type: "my secret message", apiKey: "sk-123" }, detail: "Page: YouTube" });
  log.event({ state: "error", tool: "browser_click", detail: "I couldn't find that item" });
  log.endRun({ ok: false, reply: "Couldn't click the video." });
  const [run] = log.recent(1);
  assert.equal(run.goal, "open youtube and play ac dc");
  assert.equal(run.source, "voice");
  assert.equal(run.ok, false);
  assert.equal(run.steps.length, 2, "thinking events are not logged");
  assert.equal(run.steps[0].args.text_to_type, "(hidden)");
  assert.equal(run.steps[0].args.apiKey, "(hidden)");
  assert.equal(run.steps[0].args.query, "ac dc");
  assert.match(run.steps[1].detail, /couldn't find/);
  assert.ok(!fs.readFileSync(file, "utf8").includes("my secret message"));
  const again = createActionLog({ file });
  assert.equal(again.recent(5)[0].goal, "open youtube and play ac dc");
  again.clear();
  assert.equal(createActionLog({ file }).recent(5).length, 0);
  assert.deepEqual(safeArgs(null), {});
});

test("action log keeps only the newest runs", () => {
  const log = createActionLog({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "alog-")), "l.jsonl"), maxRuns: 3 });
  for (let i = 0; i < 6; i += 1) { log.startRun("g" + i); log.endRun({ ok: true, reply: "r" }); }
  assert.deepEqual(log.recent(10).map((r) => r.goal), ["g5", "g4", "g3"]);
});

const svc = (over = {}) => ({ status: () => ({ hasKey: true, provider: "openai", localReady: true }), testKey: async () => ({ ok: true, message: "Key works." }), ...over });
const bridge = (over = {}) => ({ status: () => ({ running: true, connected: true }), call: async (cmd) => (cmd === "tabs" ? { tabs: [{ id: 1 }, { id: 2 }] } : { title: "x", items: [] }), ...over });

test("self-check passes when everything works and explains each failure otherwise", async () => {
  const good = await runHealthCheck({ brainService: svc(), browserBridge: bridge(), isOnline: () => true, voiceStatus: () => ({ ready: true, wakeEnabled: true, lastHeard: "hey miradge" }) });
  assert.equal(good.ok, true);
  assert.equal(good.failed, 0);
  assert.match(good.results.find((r) => r.id === "chrome").message, /own browser is ready/);
  assert.equal(good.results.find((r) => r.id === "wake").status, "pass");

  const bad = await runHealthCheck({
    brainService: svc({ status: () => ({ hasKey: true, provider: "anthropic", localReady: false }), testKey: async () => ({ ok: false, message: "AI provider returned 404" }) }),
    browserBridge: bridge({ status: () => ({ running: true, connected: false }) }),
    isOnline: () => true, voiceStatus: () => ({ ready: false, wakeEnabled: true, lastHeard: "" })
  });
  assert.equal(bad.ok, false);
  assert.match(bad.results.find((r) => r.id === "keytest").message, /404/);
  assert.match(bad.results.find((r) => r.id === "chrome").message, /extension is optional/);
  assert.equal(bad.results.find((r) => r.id === "wake").status, "warn");

  const noKey = await runHealthCheck({ brainService: svc({ status: () => ({ hasKey: false, provider: null, localReady: true }) }), browserBridge: null, isOnline: () => false });
  assert.equal(noKey.results.find((r) => r.id === "internet").status, "fail");
  assert.equal(noKey.results.find((r) => r.id === "keytest").status, "skip");
  assert.equal(noKey.results.find((r) => r.id === "chrome").status, "fail");
});

test("a hung check cannot block the self-check", async () => {
  const hung = await runHealthCheck({ brainService: svc({ testKey: () => new Promise(() => {}) }), browserBridge: bridge(), isOnline: () => true, timeoutMs: 50 });
  assert.equal(hung.results.find((r) => r.id === "keytest").status, "fail");
  assert.match(hung.results.find((r) => r.id === "keytest").message, /Timed out/);
});


test("action history redacts credentials included in the original request", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "alog-")), "l.jsonl");
  const log = createActionLog({ file });
  log.startRun("Sign in using password=supersecret123");
  log.endRun({ ok: false, reply: "Stopped." });
  const raw = fs.readFileSync(file, "utf8");
  assert.ok(!raw.includes("supersecret123"));
  assert.ok(raw.includes("[redacted]"));
});
