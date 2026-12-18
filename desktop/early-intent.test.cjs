"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEarlyIntent } = require("./early-intent.cjs");
const { parseFastIntent } = require("./local-agent.cjs");

function harness() {
  let t = 0; const timers = []; const fired = [];
  const e = createEarlyIntent({ parse: parseFastIntent, fire: (c) => fired.push(c), stableMs: 550, now: () => t,
    setTimer: (fn, ms) => { const h = { fn, at: t + ms, live: true }; timers.push(h); return h; }, clearTimer: (h) => { h.live = false; } });
  const advance = (ms) => { t += ms; for (const h of timers) if (h.live && h.at <= t) { h.live = false; h.fn(); } };
  return { e, fired, advance };
}

test("fires an open-command once the words stop changing", () => {
  const { e, fired, advance } = harness();
  e.start();
  e.partial("open"); advance(200); e.partial("open you"); advance(200); e.partial("open youtube");
  advance(300); assert.deepEqual(fired, []);
  advance(300); assert.deepEqual(fired, ["open youtube"]);
});

test("starts the safe app prefix of a longer sentence and leaves the rest for the agent", () => {
  const { e, fired, advance } = harness();
  e.start();
  e.partial("open youtube"); advance(300); e.partial("open youtube and search lofi"); advance(2000);
  assert.deepEqual(fired, ["open youtube"]);
  assert.equal(e.handledByEarly("open youtube and search lofi"), false);
  e.partial("search lofi on youtube"); advance(2000); e.partial("what is the weather"); advance(2000);
  assert.deepEqual(fired, ["open youtube"]);
});

test("the full transcript of an already-started command is not run again", () => {
  const { e, advance } = harness();
  e.start(); e.partial("hey miradge open youtube"); advance(600);
  assert.equal(e.handledByEarly("Open YouTube."), true);
  assert.equal(e.handledByEarly("Open YouTube."), false);
  e.start(); e.partial("open notepad"); advance(600);
  assert.equal(e.handledByEarly("open notepad and type hello"), false);
});

test("compound speech starts a safe app prefix while preserving the rest of the utterance", () => {
  const fired = [];
  let timer;
  const e = createEarlyIntent({
    parse: parseFastIntent,
    fire: command => fired.push(command),
    stableMs: 180,
    setTimer: fn => { timer = fn; return 1; },
    clearTimer: () => { timer = null; },
  });
  e.start();
  e.partial("hey miradge open whatsapp and call Alex");
  assert.equal(typeof timer, "function");
  timer();
  assert.deepEqual(fired, ["open whatsapp"]);
  assert.equal(e.handledByEarly("open whatsapp and call Alex"), false);
});
