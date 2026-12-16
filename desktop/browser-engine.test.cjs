"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createBrowserRouter } = require("./browser-engine.cjs");
const { pageSnapshot, pageAction } = require("./page-scripts.cjs");

test("router uses the built-in browser unless the optional extension is connected", async () => {
  const calls = [];
  const inApp = { call: async (c) => { calls.push("inApp:" + c); return {}; }, status: () => ({ ready: true }), closeAll() {} };
  let connected = false;
  const extension = { isConnected: () => connected, call: async (c) => { calls.push("ext:" + c); return {}; }, status: () => ({ running: true }) };
  const router = createBrowserRouter({ extension, inApp });
  await router.call("tabs", {});
  connected = true;
  await router.call("tabs", {});
  assert.deepEqual(calls, ["inApp:tabs", "ext:tabs"]);
  assert.equal(router.isConnected(), true);
  assert.equal(createBrowserRouter({ extension: null, inApp }).status().extensionConnected, false);
});

test("page scripts stay identical to the Chrome extension copy", () => {
  const ext = fs.readFileSync(path.join(__dirname, "..", "chrome-extension", "desktop-bridge.js"), "utf8");
  const norm = (s) => s.replace(/\s+/g, "");
  assert.ok(norm(ext).includes(norm(pageSnapshot.toString())), "pageSnapshot drifted from the extension copy");
  assert.ok(norm(ext).includes(norm(pageAction.toString())), "pageAction drifted from the extension copy");
});
