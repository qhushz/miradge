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

test("voice UI uses system speech output and private on-device speech input", () => {
  const html = read("notch.html");
  assert.match(html, /david\|mark\|guy\|george\|roger\|daniel\|james\|male/i);
  assert.match(html, /u\.pitch=\.82/);
  assert.match(html, /Install the private on-device speech and wake-word models once/);
  assert.match(html, /Microphone audio stays on this PC/);
  assert.match(html, /Dictate <span>OFFLINE/);
  assert.match(html, /Right Alt to dictate/);
  assert.doesNotMatch(html, /offline dictation are not enabled/i);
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
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, "notch renderer script must exist");
  new vm.Script(match[1], { filename: "notch.html inline script" });
  const workspace = read("index.html");
  const workspaceMatch = workspace.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(workspaceMatch, "desktop workspace renderer script must exist");
  new vm.Script(workspaceMatch[1], { filename: "index.html inline script" });
});

test("desktop replaces visible pairing-token entry with native account sign-in and callback handling", () => {
  const main = read("main.cjs");
  const html = read("index.html");
  const preload = read("preload.cjs");
  assert.match(main, /agent:signIn/);
  assert.match(main, /agent:signOut/);
  assert.match(main, /setAsDefaultProtocolClient/);
  assert.match(main, /desktop-activate/);
  assert.doesNotMatch(main, /agent:pair/);
  assert.match(html, /Sign in to MIRADGE/);
  assert.doesNotMatch(html, /id="token"|id="pair"/);
  assert.match(preload, /signIn/);
  assert.match(preload, /signOut/);
});

test("floating assistant exposes one-time offline model setup", () => {
  const preload = read("preload.cjs");
  const html = read("notch.html");
  assert.match(preload, /assistantDownloadModel/);
  assert.match(html, /Install MIRADGE Offline Brain/);
  assert.match(html, /assistantDownloadModel/);
  assert.match(html, /api\.onLocalEvent/);
});

test("Local Chat exposes the offline model download and progress instead of hiding setup", () => {
  const html = read("index.html");
  assert.match(html, /id="downloadModel"/);
  assert.match(html, /id="localStatus"/);
  assert.doesNotMatch(html, /#chatView #downloadModel[^}]*display:none/);
  assert.doesNotMatch(html, /#chatView #localStatus[^}]*display:none/);
});

test("desktop Agent workspace and floating assistant use the polished glass visual system", () => {
  const workspace = read("index.html");
  const notch = read("notch.html");
  assert.match(workspace, /MIRADGE glass workspace — desktop visual system/);
  assert.match(workspace, /#agentView #localAgentCard/);
  assert.match(workspace, /backdrop-filter:blur\(28px\)/);
  assert.match(workspace, /@media\(max-width:820px\)/);
  assert.match(notch, /MIRADGE floating assistant — soft glass finish/);
  assert.match(notch, /backdrop-filter:blur\(38px\)/);
  assert.match(notch, /prefers-reduced-motion/);
});

test("floating assistant exposes Command, Dictate and local Write modes with confirmation before typing", () => {
  const html = read("notch.html");
  assert.match(html, /data-mode="command"/);
  assert.match(html, /data-mode="dictate"/);
  assert.match(html, /data-mode="write"/);
  assert.match(html, /Dictate <span>OFFLINE/);
  assert.match(html, /Write <span>LOCAL/);
  assert.match(html, /Draft a polished, ready-to-use message/);
  assert.match(html, /confirmTyping\(text,"Offline dictation ready"\)/);
  assert.match(html, /api\.assistantConfirm\("type "\+finalText\)/);
  assert.match(html, /Nothing has been typed yet/);
});
