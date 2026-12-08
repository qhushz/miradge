const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (file) => fs.readFileSync(path.join(__dirname, file), "utf8");

test("offline speech worker is connected to a packaged Windows runtime", () => {
  const main = read("main.cjs");
  const preload = read("preload.cjs");
  const pkg = JSON.parse(read("package.json"));
  const workflow = read("../.github/workflows/windows-desktop-release.yml");
  const worker = read("voice/worker.py");
  const build = read("voice/build.ps1");
  assert.match(main, /startVoiceWorker\(\)/);
  assert.match(main, /assistant:voice-transcript/);
  assert.match(preload, /voiceStartCapture/);
  assert.match(preload, /voiceStartWakeword/);
  assert.ok(pkg.build.extraResources.some(item => item.to === "voice" && item.filter.includes("miradge-voice.exe")));
  assert.match(workflow, /python -m unittest test_worker/);
  assert.match(workflow, /miradge-voice\.exe --model-dir/);
  assert.match(worker, /from faster_whisper import WhisperModel/);
  assert.match(worker, /keyboard\.hook\(self\.on_key_event/);
  assert.match(build, /--onefile/);
  assert.match(build, /--collect-all faster_whisper/);
  assert.match(build, /--collect-all sounddevice/);
  assert.match(worker, /def auto_stop_capture/);
  assert.match(worker, /def start_teleprompter/);
  assert.match(worker, /find_script_progress/);
  assert.match(worker, /deque\(maxlen=8\)/);
  assert.match(worker, /while len\(pre_roll\) < 48/);
  assert.match(worker, /strip_wake_prefix\(text\)/);
  assert.match(worker, /def pause_wakeword_for_capture/);
  assert.match(worker, /def resume_wakeword/);
  assert.match(preload, /voiceStartTeleprompter/);
});

test("voice input is offline and has opt-in global shortcuts and wake listening", () => {
  const html = read("notch.html");
  assert.doesNotMatch(html, /SpeechRecognition|webkitSpeechRecognition/);
  assert.match(html, /Hold Right Ctrl/);
  assert.match(html, /Right Alt/);
  assert.match(html, /voiceEnableHotkeys/);
  assert.match(html, /voiceStartWakeword/);
  assert.match(html, /voiceCapturing/);
  assert.match(html, /teleprompterStart/);
  assert.match(html, /teleprompter-progress/);
  assert.match(html, /onboardingSteps=\[/);
  assert.match(html, /onboardingSkip/);
  assert.match(html, /maybeStartOnboarding/);
  assert.match(html, /onboardingSteps\.length/);
  assert.match(html, /Ctrl \+ Shift \+ Space/);
});

test("wake command popup collapses immediately after transcript while task submission continues", () => {
  const html = read("notch.html");
  const handler = html.slice(html.indexOf("api.onVoiceTranscript(event=>"), html.indexOf("api.onVoiceDictated(event=>"));
  assert.match(handler, /setExpanded\(false\)/);
  assert.match(handler, /status\.textContent="WORKING"/);
  assert.match(handler, /void submitMessage\(text\)/);
  assert.ok(handler.indexOf("setExpanded(false)") < handler.indexOf("void submitMessage(text)"));
});
