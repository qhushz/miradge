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
