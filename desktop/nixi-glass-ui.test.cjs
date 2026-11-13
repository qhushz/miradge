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


test("assistant pupils follow pointer direction inside the floating pill", () => {
  assert.match(html, /class="assistant-pupil"/);
  assert.match(html, /window\.addEventListener\("pointermove"/);
  assert.match(html, /pupil\.style\.transform/);
});
