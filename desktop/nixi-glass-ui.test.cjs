const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const html = fs.readFileSync(path.join(__dirname, "notch.html"), "utf8");
const main = fs.readFileSync(path.join(__dirname, "main.cjs"), "utf8");

test("collapsed assistant is a compact animated two-eye pill", () => {
  assert.match(html, /class="assistant-eyes"/);
  assert.match(html, /class="assistant-eye"/);
  assert.match(html, /\.shell:not\(\.expanded\).*?border-radius:999px/s);
  assert.match(html, /@keyframes eyeBlink/);
  assert.match(main, /placeNotch\(assistantExpanded \? 440 : 220, assistantExpanded \? 560 : 58\)/);
});

test("expanded assistant keeps the glass chat workspace and three interaction modes", () => {
  assert.match(html, /backdrop-filter:blur\(38px\)/);
  assert.match(html, /data-mode="command"/);
  assert.match(html, /data-mode="dictate"/);
  assert.match(html, /data-mode="write"/);
});


test("assistant pupils follow the OS cursor anywhere on the desktop", () => {
  const preload = fs.readFileSync(path.join(__dirname, "preload.cjs"), "utf8");
  assert.match(html, /class="assistant-pupil"/);
  assert.match(html, /api\.onAssistantCursor\(followDesktopCursor\)/);
  assert.match(html, /const cursorX=\(point\.x-point\.bounds\.x\)\*sx/);
  assert.match(html, /pupil\.style\.transform/);
  assert.match(main, /desktopScreen\.getCursorScreenPoint\(\)/);
  assert.match(main, /assistant:cursor-position/);
  assert.match(preload, /onAssistantCursor/);
  assert.doesNotMatch(main, /assistantExpanded\) return/);
  assert.match(html, /\.assistant-eye\{position:relative/);
});

test("MIRADGE eye color communicates listening, thinking, working and speaking states", () => {
  assert.match(html, /data-state="idle"/);
  assert.match(html, /data-state="listening"/);
  assert.match(html, /data-state="thinking"/);
  assert.match(html, /data-state="working"/);
  assert.match(html, /data-state="speaking"/);
  assert.match(html, /setAssistantState\("listening"\)/);
  assert.match(html, /setAssistantState\("thinking"\)/);
  assert.match(html, /setAssistantState\("speaking"\)/);
});

test("first-run MIRADGE onboarding introduces nine usable desktop capabilities", () => {
  assert.match(html, /id="onboardingOverlay"/);
  assert.match(html, /const onboardingSteps=\[/);
  assert.match(html, /Meet MIRADGE/);
  assert.doesNotMatch(html, /Hey Nixi|Meet Nixi/);
  assert.match(html, /Say “Hey MIRADGE”/);
  assert.match(html, /Dictate into anything/);
  assert.match(html, /Ask it to write/);
  assert.match(html, /Capture what you see/);
  assert.match(html, /Automatic visual question-answering is not enabled yet/);
  assert.match(html, /Your day handled/);
  assert.match(html, /A teleprompter that listens/);
  assert.match(html, /Your quick controls/);
  assert.match(html, /You’re all set/);
  assert.match(html, /miradge-nixi-onboarding/);
});

test("local screenshot results are displayed as safe image previews", () => {
  assert.match(html, /function attachScreenshot\(card,source\)/);
  assert.match(html, /source\.startsWith\("data:image\/"\)/);
  assert.match(html, /image\.alt="Locally captured desktop screenshot"/);
  assert.match(html, /attachScreenshot\(card,done\.screenshot\)/);
});

test("first show preserves an expanded assistant state before renderer readiness", () => {
  assert.match(main, /ready-to-show",[\s\S]*?placeNotch\(assistantExpanded \? 440 : 220, assistantExpanded \? 560 : 58\)/);
  assert.match(main, /ready-to-show",[\s\S]*?webContents\.send\("assistant:expanded", assistantExpanded\)/);
});

test("Escape closes the teleprompter and stops its microphone tracker", () => {
  assert.match(html, /async function closeTeleprompter\(\)/);
  assert.match(html, /event\.key!=="Escape"\|\|teleprompterOverlay\.hidden/);
  assert.match(html, /if\(teleprompterActive\)await stopTeleprompter\(\)/);
});
