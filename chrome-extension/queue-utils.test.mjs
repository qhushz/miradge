import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { normalizeAgentBase, resolveFastBrowserSearchGoal, resolveSimpleNavigationGoal, selectFreshBrowserTasks, youtubeShortcutCompletion } from "./queue-utils.js";

test("canonicalizes the MIRADGE apex host to the authentication-safe www host", () => {
  assert.equal(normalizeAgentBase("https://miradge.in"), "https://www.miradge.in");
  assert.equal(normalizeAgentBase("miradge.in/"), "https://www.miradge.in");
  assert.equal(normalizeAgentBase("https://www.miradge.in"), "https://www.miradge.in");
});

test("allows only production, MIRADGE-owned Vercel previews, and localhost", () => {
  assert.equal(normalizeAgentBase("http://127.0.0.1:3000/path"), "http://127.0.0.1:3000");
  assert.equal(normalizeAgentBase("http://localhost:3000"), "http://localhost:3000");
  assert.equal(normalizeAgentBase("https://miradge-n2zt-abc123-khushverse.vercel.app"), "https://miradge-n2zt-abc123-khushverse.vercel.app");
  assert.equal(normalizeAgentBase("https://miradge-n2zt.vercel.app"), "https://miradge-n2zt.vercel.app");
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


test("popup and side panel share the trusted pairing URL validator", async () => {
  const popup = await readFile(new URL("./popup.js", import.meta.url), "utf8");
  const sidepanel = await readFile(new URL("./sidepanel.js", import.meta.url), "utf8");
  const popupHtml = await readFile(new URL("./popup.html", import.meta.url), "utf8");
  const sidepanelHtml = await readFile(new URL("./sidepanel.html", import.meta.url), "utf8");
  assert.match(popup, /import \{ normalizeAgentBase \} from "\.\/queue-utils\.js"/);
  assert.match(sidepanel, /import \{ normalizeAgentBase \} from "\.\/queue-utils\.js"/);
  assert.match(popupHtml, /script type="module" src="popup\.js"/);
  assert.match(sidepanelHtml, /script type="module" src="sidepanel\.js"/);
  assert.doesNotMatch(sidepanel, /function normalizeAgentBase/);
});

  
test("resolves exact simple navigation requests without planner interpretation", () => {
  assert.equal(resolveSimpleNavigationGoal("open youtube"), "https://www.youtube.com/");
  assert.equal(resolveSimpleNavigationGoal("Please go to Gmail"), "https://mail.google.com/");
  assert.equal(resolveSimpleNavigationGoal("visit example.com"), "https://example.com/");
  assert.equal(resolveSimpleNavigationGoal("open youtube and search cats"), null);
  assert.equal(resolveSimpleNavigationGoal("open my bank account"), null);
  assert.equal(resolveSimpleNavigationGoal("open javascript:alert(1)"), null);
});


test("resolves exact single-step web and YouTube searches locally", () => {
  assert.deepEqual(resolveFastBrowserSearchGoal("search Google for MIRADGE AI agent"), {
    provider: "google", query: "MIRADGE AI agent", url: "https://www.google.com/search?q=MIRADGE%20AI%20agent"
  });
  assert.deepEqual(resolveFastBrowserSearchGoal("search the web for weather tomorrow"), {
    provider: "google", query: "weather tomorrow", url: "https://www.google.com/search?q=weather%20tomorrow"
  });
  assert.deepEqual(resolveFastBrowserSearchGoal("find on YouTube Jarvis AI"), {
    provider: "youtube", query: "Jarvis AI", url: "https://www.youtube.com/results?search_query=Jarvis%20AI"
  });
  assert.equal(resolveFastBrowserSearchGoal("search Google for cats then open first result"), null);
  assert.equal(resolveFastBrowserSearchGoal("search Google for "), null);
  assert.equal(resolveFastBrowserSearchGoal("search Google for " + "x".repeat(301)), null);
});

test("agent distinguishes an unchanged browser page from a verified action outcome", async () => {
  const worker = await readFile(new URL("./service-worker.js", import.meta.url), "utf8");
  const observer = await readFile(new URL("./page-observer.js", import.meta.url), "utf8");
  assert.match(observer, /export function pageSignature/);
  assert.match(worker, /pageSignature\(beforeObservation\) !== pageSignature\(postObservation\)/);
  assert.match(worker, /OUTCOME WARNING: Action returned but no detectable page-state change/);
  assert.match(worker, /this alone does not prove the user's goal was achieved/);
});
