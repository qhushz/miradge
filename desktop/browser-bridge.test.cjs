"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createBrowserBridge } = require("./browser-bridge.cjs");
const { createBrowserTools, cleanUrl, searchUrl, RISKY_LABEL, BROWSER_GUIDANCE } = require("./brain-browser-tools.cjs");

const EXT = "chrome-extension://" + "a".repeat(32);
function req(port, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path, headers: { host: "127.0.0.1:" + port, ...headers } }, res => {
      let data = ""; res.on("data", c => { data += c; }); res.on("end", () => resolve({ status: res.statusCode, body: data }));
    });
    r.on("error", reject); if (body) r.write(body); r.end();
  });
}
const extGet = { "x-miradge-ext": "1", "sec-fetch-site": "none" };

test("bridge only serves the extension, never a web page", async () => {
  const bridge = createBrowserBridge({ pollMs: 100 });
  const port = await bridge.start(11450);
  try {
    assert.equal((await req(port, "GET", "/ext/ping", { headers: { "x-miradge-ext": "1", "sec-fetch-site": "cross-site" } })).status, 403);
    assert.equal((await req(port, "GET", "/ext/ping", { headers: { origin: "https://evil.example", "x-miradge-ext": "1" } })).status, 403);
    assert.equal((await req(port, "GET", "/ext/ping", { headers: { "sec-fetch-site": "none" } })).status, 403, "marker header is required");
    assert.equal((await req(port, "OPTIONS", "/ext/poll", { headers: { origin: "https://evil.example" } })).status, 403);
    const ok = await req(port, "GET", "/ext/ping", { headers: extGet });
    assert.equal(ok.status, 200);
    assert.deepEqual(JSON.parse(ok.body), { app: "miradge", v: 1 });
    assert.equal(bridge.isConnected(), true);
  } finally { await bridge.stop(); }
});

test("a command reaches the extension and its result comes back", async () => {
  const bridge = createBrowserBridge({ pollMs: 200 });
  const port = await bridge.start(11460);
  try {
    await req(port, "GET", "/ext/ping", { headers: extGet });
    const pending = bridge.call("tabs", { x: 1 }, { timeoutMs: 3000 });
    const polled = JSON.parse((await req(port, "GET", "/ext/poll", { headers: extGet })).body);
    assert.equal(polled.cmd, "tabs");
    assert.deepEqual(polled.args, { x: 1 });
    await req(port, "POST", "/ext/result", { headers: { ...extGet, origin: EXT, "content-type": "application/json" }, body: JSON.stringify({ id: polled.id, ok: true, data: { tabs: [] } }) });
    assert.deepEqual(await pending, { tabs: [] });
    // an error result rejects
    const failing = bridge.call("click", {}, { timeoutMs: 3000 });
    const rejected = assert.rejects(failing, /nope/);
    const next = JSON.parse((await req(port, "GET", "/ext/poll", { headers: extGet })).body);
    await req(port, "POST", "/ext/result", { headers: { ...extGet, origin: EXT }, body: JSON.stringify({ id: next.id, ok: false, error: "nope" }) });
    await rejected;
    // an idle poll returns 204
    assert.equal((await req(port, "GET", "/ext/poll", { headers: extGet })).status, 204);
  } finally { await bridge.stop(); }
});

test("calls fail clearly when Chrome is not connected", async () => {
  const bridge = createBrowserBridge();
  await bridge.start(11470);
  try { await assert.rejects(bridge.call("tabs"), /extension is not connected/i); } finally { await bridge.stop(); }
});

test("url and search helpers are safe", () => {
  assert.equal(cleanUrl("youtube.com"), "https://youtube.com/");
  assert.throws(() => cleanUrl("javascript:alert(1)"), /http/i);
  assert.throws(() => cleanUrl("file:///etc/passwd"), /http/i);
  assert.equal(searchUrl("prem dhillon", "youtube"), "https://www.youtube.com/results?search_query=prem%20dhillon");
  assert.match(searchUrl("pizza", "maps"), /google\.com\/maps\/search\/pizza/);
  assert.throws(() => searchUrl("  "), /query/);
  assert.ok(RISKY_LABEL.test("Send") && RISKY_LABEL.test("Place order") && !RISKY_LABEL.test("Prem Dhillon - Excuse"));
});

function fakeBridge(handlers) {
  const calls = [];
  return { calls, call: async (cmd, args) => { calls.push({ cmd, args }); return handlers[cmd] ? handlers[cmd](args) : {}; } };
}

test("plain click/type never send or post; confirmed tools ask the user", async () => {
  const bridge = fakeBridge({
    click: (a) => (a.dryRun ? { label: a.text === "Send" ? "Send" : "Featured video" } : { title: "T", url: "https://x", items: [] }),
    type: (a) => (a.dryRun ? { searchLike: a.text === "Search" } : { title: "T", url: "https://x", items: [] })
  });
  const tools = createBrowserTools({ bridge });
  assert.equal(tools.browser_click.risk, "read");
  assert.equal(tools.browser_click_confirmed.risk, "write");
  assert.equal(tools.browser_type_confirmed.risk, "write");
  assert.equal(tools.browser_close_tab.risk, "write");
  await assert.rejects(tools.browser_click.execute({ text: "Send" }, {}), /browser_click_confirmed/);
  assert.match(await tools.browser_click.execute({ text: "Featured" }, {}), /Page: T/);
  assert.match(await tools.browser_click_confirmed.execute({ text: "Send" }, {}), /Page: T/);
  await assert.rejects(tools.browser_type.execute({ text: "Message", text_to_type: "hi", submit: true }, {}), /browser_type_confirmed/);
  assert.match(await tools.browser_type.execute({ text: "Search", text_to_type: "hi", submit: true }, {}), /Page: T/);
  assert.match(await tools.browser_type.execute({ text: "Message", text_to_type: "hi" }, {}), /Page: T/);
});

test("open and search build safe addresses and report tabs", async () => {
  const bridge = fakeBridge({ open_url: (a) => ({ title: "Maps", url: a.url, items: [{ i: 0, tag: "button", text: "Directions" }] }), tabs: () => ({ tabs: [{ id: 5, title: "Gmail", url: "https://mail.google.com", active: true }] }) });
  const tools = createBrowserTools({ bridge });
  assert.match(await tools.browser_open.execute({ url: "google.com/maps" }, {}), /Page: Maps \| https:\/\/google\.com\/maps/);
  assert.equal(bridge.calls[0].args.newTab, true);
  assert.match(await tools.browser_search.execute({ query: "best breakfast", engine: "google" }, {}), /0\. button Directions/);
  assert.match(await tools.browser_tabs.execute({}, {}), /tab 5\* \[Gmail\]/);
  assert.throws(() => tools.browser_open.validate({ url: "javascript:1" }), /http/i);
  assert.throws(() => tools.browser_switch_tab.validate({}), /tab_id or match/);
  assert.match(BROWSER_GUIDANCE, /new tab/i);
});
