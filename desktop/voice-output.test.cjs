const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createVoiceOutput, encodePowerShell, MAX_SPEECH_CHARS } = require("./voice-output.cjs");

test("speaks bounded text through encoded PowerShell without shell execution", () => {
  let called;
  const fake = new EventEmitter();
  const voice = createVoiceOutput({ platform: "win32", spawnProcess: (...args) => { called = args; return fake; } });
  const result = voice.speak("Hello MIRADGE; $env:PATH");
  assert.equal(result.started, true);
  assert.equal(called[0], "powershell.exe");
  assert.equal(called[1][0], "-NoProfile");
  assert.equal(called[1][1], "-NonInteractive");
  assert.equal(called[1][2], "-EncodedCommand");
  assert.equal(called[2].shell, false);
  const script = Buffer.from(called[1][3], "base64").toString("utf16le");
  assert.match(script, /FromBase64String/);
  assert.doesNotMatch(script, /Hello MIRADGE/);
  assert.equal(voice.status().speaking, true);
  fake.emit("close", 0);
  assert.equal(voice.status().speaking, false);
});

test("rejects empty speech and unsupported platform", () => {
  const voice = createVoiceOutput({ platform: "linux", spawnProcess: () => new EventEmitter() });
  assert.throws(() => voice.speak(""), /Enter text/);
  assert.throws(() => voice.speak("Hello"), /only on Windows/);
});

test("stop kills the active speech process and truncates text", () => {
  let calledText;
  const fake = new EventEmitter();
  fake.kill = () => { calledText = "killed"; };
  const voice = createVoiceOutput({ platform: "win32", spawnProcess: () => fake });
  const result = voice.speak("a".repeat(MAX_SPEECH_CHARS + 100));
  assert.equal(result.chars, MAX_SPEECH_CHARS);
  assert.deepEqual(voice.stop(), { stopped: true });
  assert.equal(calledText, "killed");
  assert.deepEqual(voice.stop(), { stopped: false });
});
