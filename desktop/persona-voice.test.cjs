"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { normalizePersonaId, getPersona, listPersonas } = require("./personas.cjs");
const { scanPc, buildGreeting } = require("./pc-scan.cjs");
const { createVoiceOutput } = require("./voice-output.cjs");

test("three personas, unknown ids fall back to the Stark voice", () => {
  assert.equal(listPersonas().length, 3);
  assert.equal(normalizePersonaId("MIRA"), "mira");
  assert.equal(normalizePersonaId("nope"), "stark");
  assert.equal(getPersona("aarav").gender, "male");
  assert.equal(getPersona("mira").gender, "female");
  assert.match(getPersona("mira").text, /never jealous or controlling/);
});

test("voice output asks Windows for the persona's gender and pace", () => {
  let script = "";
  const out = createVoiceOutput({ platform: "win32", spawnProcess: (_c, args) => { script = Buffer.from(args[3], "base64").toString("utf16le"); return { once() {}, kill() {} }; } });
  out.speak("hello", { gender: "female", rate: -1 });
  assert.match(script, /SelectVoiceByHints\(\[System\.Speech\.Synthesis\.VoiceGender\]::Female/);
  assert.match(script, /\$speaker\.Rate=-1/);
  out.speak("hello", { gender: "bad'; calc", rate: 99 });
  assert.doesNotMatch(script, /calc/);
  assert.match(script, /\$speaker\.Rate=0/);
});

test("pc scan reads only names and counts, and greets in Hinglish", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mscan-"));
  const sm = path.join(home, "Microsoft", "Windows", "Start Menu", "Programs", "Sub");
  fs.mkdirSync(sm, { recursive: true });
  for (const f of ["Chrome.lnk", "Spotify.lnk", "Uninstall Foo.lnk"]) fs.writeFileSync(path.join(sm, f), "x");
  fs.mkdirSync(path.join(home, "Downloads"));
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(home, "Downloads", "f" + i + ".txt"), "secret");
  const scan = scanPc({ appData: home, programData: "", home });
  assert.deepEqual(scan.apps, ["Chrome", "Spotify"]);
  assert.equal(scan.downloads, 30);
  const g = buildGreeting(scan, { name: "Khush", persona: "mira" });
  assert.match(g, /Khush/); assert.match(g, /Mira/); assert.match(g, /30 files/); assert.match(g, /Aaj kya karna hai/);
  assert.doesNotMatch(buildGreeting(scan, { persona: "aarav" }), /Mira/);
});

test("Stark persona is sarcastic and warm but stays kind and honest", () => {
  const text = getPersona("stark").text;
  assert.match(text, /sarcastic/);
  assert.match(text, /never the user's worth/);
  assert.match(text, /Drop the jokes completely/);
  assert.match(text, /never guilt-trip/);
  assert.match(text, /reported honestly/);
});
