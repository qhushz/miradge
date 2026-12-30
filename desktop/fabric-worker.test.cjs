"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFabricWorker } = require("./fabric-worker.cjs");

function fakeServer(tasks) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push((opts.method || "GET") + " " + url.replace("https://x", "") + (opts.body ? " " + opts.body : ""));
    if ((opts.method || "GET") === "GET") return { ok: true, status: 200, json: async () => ({ tasks }) };
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  return { calls, fetchImpl };
}

test("checks in, claims a pending phone task, runs it and reports the result", async () => {
  const { calls, fetchImpl } = fakeServer([{ id: "t1", instructions: { goal: "open notepad" } }]);
  const ran = [];
  const w = createFabricWorker({ getToken: () => "tok", baseUrl: "https://x", fetchImpl, runGoal: async (g) => { ran.push(g); return "Opened Notepad."; } });
  await w.tick();
  assert.deepEqual(ran, ["open notepad"]);
  assert.ok(calls[0].startsWith("GET /api/agent/tasks?kind=desktop&status=pending"));
  assert.ok(calls.some((c) => c.includes("PATCH") && c.includes('"executing"')));
  assert.ok(calls.some((c) => c.includes('"completed"') && c.includes("Opened Notepad.")));
  assert.equal(w.state(), "online");
});

test("a failing task is reported as failed, and signed-out does nothing", async () => {
  const { calls, fetchImpl } = fakeServer([{ id: "t2", instructions: { goal: "do it" } }]);
  const w = createFabricWorker({ getToken: () => "tok", baseUrl: "https://x", fetchImpl, runGoal: async () => { throw new Error("boom"); } });
  await w.tick();
  assert.ok(calls.some((c) => c.includes('"failed"') && c.includes("boom")));
  const off = createFabricWorker({ getToken: () => null, baseUrl: "https://x", fetchImpl: async () => { throw new Error("no"); }, runGoal: async () => "x" });
  await off.tick();
  assert.equal(off.state(), "signed-out");
});
