"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createDesktopTools, createPowerShellRunner, buildScript } = require("./brain-desktop-tools.cjs");

const fake = (labels = {}) => { const calls = []; const run = async (kind, args) => { calls.push([kind, args]); return kind === "probe" ? (labels.probe || "Open") : "ok:" + kind; }; return { run, calls }; };

test("reading and plain clicks run directly; risky labels need the confirmed tool", async () => {
  const f = fake({ probe: "Send" }); const t = createDesktopTools({ run: f.run });
  assert.equal(t.desktop_controls.risk, "read"); assert.equal(t.desktop_click.risk, "read"); assert.equal(t.desktop_click_confirmed.risk, "write"); assert.equal(t.desktop_lock.risk, "write");
  await assert.rejects(() => t.desktop_click.execute({ name: "Send" }, {}), /desktop_click_confirmed/);
  assert.equal(f.calls.some(([k]) => k === "click"), false);
  assert.equal(await t.desktop_click_confirmed.execute({ name: "Send" }, {}), "ok:click");
  const g = fake({ probe: "Open" }); const t2 = createDesktopTools({ run: g.run });
  assert.equal(await t2.desktop_click.execute({ index: 3 }, {}), "ok:click");
});

test("typing refuses secrets and needs a target; system tool rejects lock_screen", () => {
  const t = createDesktopTools({ run: fake().run });
  assert.throws(() => t.desktop_type.validate({ name: "Search", value: "my password is 1234" }), /passwords/);
  assert.throws(() => t.desktop_type.validate({ value: "hi" }), /control/);
  assert.doesNotThrow(() => t.desktop_type.validate({ name: "Search", value: "hello" }));
  assert.throws(() => t.desktop_system.validate({ action: "lock_screen" }), /Unsupported/);
  assert.doesNotThrow(() => t.desktop_system.validate({ action: "mute" }));
  assert.throws(() => t.desktop_focus.validate({ match: " " }));
});

test("user text never enters the PowerShell source and runs only on Windows", async () => {
  let seen;
  const run = createPowerShellRunner({ platform: "win32", spawnProcess: (_c, args, opts) => { seen = { script: Buffer.from(args[3], "base64").toString("utf16le"), env: opts.env }; const { EventEmitter } = require("node:events"); const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}; setImmediate(() => { c.stdout.emit("data", "Clicked: x"); c.emit("close", 0); }); return c; } });
  const evil = "'; Remove-Item -Recurse C:\\ #";
  assert.equal(await run("click", { name: evil }), "Clicked: x");
  assert.doesNotMatch(seen.script, /Remove-Item/);
  assert.equal(JSON.parse(Buffer.from(seen.env.MIRADGE_ARGS, "base64").toString()).name, evil);
  await assert.rejects(() => createPowerShellRunner({ platform: "linux" })("list"), /Windows only/);
  assert.throws(() => buildScript("nope"), /Unknown/);
});

test("the PowerShell does not reuse a variable name case-insensitively", () => {
  const s = buildScript("click");
  assert.match(s, /\$UIA=/); assert.doesNotMatch(s, /\$A=\[/);
  assert.match(s, /IsPassword/);
});

const { keyToSendKeys } = require("./brain-desktop-tools.cjs");

test("keys: safe shortcuts map to SendKeys; closing/quitting is refused", () => {
  assert.equal(keyToSendKeys("Enter"), "{ENTER}");
  assert.equal(keyToSendKeys("ctrl+t"), "^t");
  assert.equal(keyToSendKeys("alt+left"), "%{LEFT}");
  assert.equal(keyToSendKeys("ctrl+tab"), "^{TAB}");
  for (const bad of ["ctrl+w", "alt+f4", "delete", "win+r", "ctrl+alt+delete", "ctrl+shift+esc"]) assert.throws(() => keyToSendKeys(bad), /not allowed/);
});

test("desktop_do chains steps live and stops at the first problem; risky clicks stay refused", async () => {
  const calls = [];
  const run = async (kind, args) => { calls.push(kind); if (kind === "probe") return args.name === "Send" ? "Send" : "Open"; return "ok:" + kind; };
  const t = createDesktopTools({ run });
  assert.doesNotThrow(() => t.desktop_do.validate({ steps: [{ action: "focus", match: "edge" }, { action: "keys", key: "ctrl+t" }, { action: "type", name: "Search", value: "hi" }] }));
  assert.throws(() => t.desktop_do.validate({ steps: [{ action: "keys", key: "alt+f4" }] }), /not allowed/);
  assert.throws(() => t.desktop_do.validate({ steps: [] }), /1 to 8/);
  assert.throws(() => t.desktop_do.validate({ steps: [{ action: "type", name: "x", value: "my password 1" }] }), /passwords/);
  const out = await t.desktop_do.execute({ steps: [{ action: "tab", name: "YouTube" }, { action: "click", name: "Send" }, { action: "keys", key: "enter" }] }, {});
  assert.match(out, /1\. ok:selecttab/); assert.match(out, /2\. STOPPED: .*desktop_click_confirmed/); assert.doesNotMatch(out, /3\./);
  assert.equal(calls.includes("keys"), false);
});

test("tab and wait scripts exist and tools are read-risk (they only act when asked)", () => {
  const t = createDesktopTools({ run: fake().run });
  for (const n of ["desktop_tabs", "desktop_switch_tab", "desktop_keys", "desktop_wait", "desktop_do"]) assert.equal(t[n].risk, "read");
  for (const k of ["tabs", "selecttab", "keys", "waitfor"]) assert.ok(buildScript(k).length > 200);
});
