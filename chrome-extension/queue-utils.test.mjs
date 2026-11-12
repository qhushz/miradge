import assert from "node:assert/strict";
import test from "node:test";
import { normalizeAgentBase, selectFreshBrowserTasks, youtubeShortcutCompletion } from "./queue-utils.js";

test("canonicalizes the MIRADGE apex host to the authentication-safe www host", () => {
  assert.equal(normalizeAgentBase("https://miradge.in"), "https://www.miradge.in");
  assert.equal(normalizeAgentBase("miradge.in/"), "https://www.miradge.in");
  assert.equal(normalizeAgentBase("https://www.miradge.in"), "https://www.miradge.in");
});

test("allows only production, MIRADGE-owned Vercel previews, and localhost", () => {
  assert.equal(normalizeAgentBase("http://127.0.0.1:3000/path"), "http://127.0.0.1:3000");
  assert.equal(normalizeAgentBase("http://localhost:3000"), "http://localhost:3000");
  assert.equal(normalizeAgentBase("https://miradge-n2zt-abc123-khushverse.vercel.app"), "https://miradge-n2zt-abc123-khushverse.vercel.app");
  assert.equal(normalizeAgentBase("http://www.miradge.in"), "https://www.miradge.in");
  assert.throws(() => normalizeAgentBase("https://preview.example.test"), /trusted MIRADGE domain/);
  assert.throws(() => normalizeAgentBase("https://miradge.in.attacker.example"), /trusted MIRADGE domain/);
  assert.throws(() => normalizeAgentBase("https://www.miradge.in.evil.test"), /trusted MIRADGE domain/);
  assert.throws(() => normalizeAgentBase("https://miradge-n2zt-abc123-khushverse.vercel.app.attacker.test"), /trusted MIRADGE domain/);
  assert.throws(() => normalizeAgentBase("https://user@www.miradge.in"), /credentials/);
  assert.throws(() => normalizeAgentBase("https://www.miradge.in:8443"), /custom port/);
  assert.throws(() => normalizeAgentBase("javascript:alert(1)"), /HTTP or HTTPS/);
});

test("re-queued old tasks use updated_at rather than their original created_at", () => {
  const now = Date.now();
  const resumed = {
    id: "resumed",
    kind: "browser",
    status: "pending",
    created_at: new Date(now - 8 * 60 * 60 * 1000).toISOString(),
    updated_at: new Date(now - 30 * 1000).toISOString(),
  };
  assert.deepEqual(selectFreshBrowserTasks([resumed], { now }), [resumed]);
});

test("stale tasks, other executors, duplicate active tasks and excess work are excluded", () => {
  const now = Date.now();
  const task = (id, kind = "browser", age = 1000) => ({
    id, kind, status: "pending", created_at: new Date(now - age).toISOString(),
    updated_at: new Date(now - age).toISOString(),
  });
  const result = selectFreshBrowserTasks([
    task("one"),
    task("active"),
    task("desktop", "desktop"),
    task("stale", "browser", 16 * 60 * 1000),
    task("two"),
    task("three"),
  ], { now, activeIds: new Set(["active"]), slots: 2 });
  assert.deepEqual(result.map((item) => item.id), ["one", "two"]);
});


test("YouTube shortcut only completes after every requested follow-up is satisfied", () => {
  const completion = (options) => youtubeShortcutCompletion(options);
  assert.equal(completion({ searchVerified: true, remainingGoal: "" }), "search");
  assert.equal(completion({ searchVerified: true, wantsFirstResult: true, firstResultVerified: true, remainingGoal: "open first result" }), "first-result");
  assert.equal(completion({ searchVerified: true, wantsFirstResult: true, firstResultVerified: true, remainingGoal: "open first result and like this video" }), null);
  assert.equal(completion({ searchVerified: true, wantsFirstResult: false, remainingGoal: "and subscribe to the channel" }), null);
  assert.equal(completion({ searchVerified: true, wantsFirstResult: true, firstResultVerified: false, remainingGoal: "open first result" }), null);
});
