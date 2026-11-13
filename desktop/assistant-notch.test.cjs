const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");

test("desktop starts a persistent topmost assistant and registers global shortcuts", () => {
  const main = read("main.cjs");
  assert.match(main, /alwaysOnTop:\s*true/);
  assert.match(main, /skipTaskbar:\s*true/);
  assert.match(main, /globalShortcut\.register\("Alt\+Space"/);
  assert.match(main, /app\.setLoginItemSettings\(\{\s*openAtLogin:\s*true\s*\}\)/);
  assert.match(main, /new Tray\(icon\)/);
  assert.match(main, /windowRef\.hide\(\)/);
});

test("assistant renderer uses a narrow preload bridge and explicit confirmation for input actions", () => {
  const preload = read("preload.cjs");
  const html = read("notch.html");
  assert.match(preload, /assistantSubmit/);
  assert.match(preload, /assistantConfirm/);
  assert.match(html, /preview\.requiresConfirmation/);
  assert.match(html, /Confirm action/);
  assert.match(html, /Nothing has happened yet/);
});

test("voice UI selects a mature installed male voice and clearly discloses speech-service limits", () => {
  const html = read("notch.html");
  assert.match(html, /david\|mark\|guy\|george\|roger\|daniel\|james\|male/i);
  assert.match(html, /u\.pitch=\.82/);
  assert.match(html, /may require internet/);
  assert.match(html, /offline dictation are not enabled/);
});

test("offline model persona uses a composed mature operator tone", () => {
  const local = read("local-ai.cjs");
  assert.match(local, /calm, mature, articulate desktop operator/);
  assert.match(local, /quiet authority/);
});

test("notch UI is included in the Windows installer and test chain", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.ok(pkg.build.files.includes("notch.html"));
  assert.match(pkg.scripts.test, /test:assistant-notch/);
  assert.match(pkg.scripts.dist, /test:assistant-notch/);
});

test("desktop main, preload, local model and embedded notch script parse cleanly", () => {
  new vm.Script(read("main.cjs"), { filename: "main.cjs" });
  new vm.Script(read("preload.cjs"), { filename: "preload.cjs" });
  new vm.Script(read("local-ai.cjs"), { filename: "local-ai.cjs" });
  const html = read("notch.html");
  const match = html.match(/<script>([\\s\\S]*?)<\\/script>/);
  assert.ok(match, "notch renderer script must exist");
  new vm.Script(match[1], { filename: "notch.html inline script" });
});
