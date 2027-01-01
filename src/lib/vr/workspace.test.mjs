import test from "node:test";
import assert from "node:assert/strict";
import { stepOrientation, angleBetween, sameHemisphere, slerpQ } from "./smooth.ts";
import { placeNew, arrangeAll, anyOverlap, spanOf, wrap, nearest } from "./layout.ts";
import { qFromDevice } from "./orientation.ts";

// ---- gyro smoothing ----
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const around = (alpha, beta, gamma) => qFromDevice(alpha, beta, gamma, 0);

test("sensor noise while holding still is mostly swallowed", () => {
  const r = rng(7);
  const truth = around(10, 90, 0);
  let cur = truth, rawSum = 0, outSum = 0, n = 0;
  for (let i = 0; i < 600; i++) {
    const noisy = around(10 + (r() - 0.5) * 0.4, 90 + (r() - 0.5) * 0.4, (r() - 0.5) * 0.4); // +-0.2 degrees
    cur = stepOrientation(cur, noisy, 1 / 60);
    if (i > 60) { rawSum += angleBetween(noisy, truth); outSum += angleBetween(cur, truth); n++; }
  }
  assert.ok(outSum / n < (rawSum / n) * 0.45, `raw ${(rawSum / n).toFixed(3)} deg vs smoothed ${(outSum / n).toFixed(3)} deg`);
});

test("a real turn is followed quickly (30 degrees in a quarter of a second)", () => {
  let cur = around(0, 90, 0);
  const target = around(30, 90, 0);
  for (let i = 0; i < 15; i++) cur = stepOrientation(cur, target, 1 / 60);
  assert.ok(angleBetween(cur, target) < 1.5, `still ${angleBetween(cur, target).toFixed(2)} deg away`);
});

test("steady turning at 90 degrees per second lags by only a few degrees", () => {
  let cur = around(0, 90, 0);
  let lag = 0;
  for (let i = 1; i <= 180; i++) {
    const t = i / 60, target = around(90 * t, 90, 0);
    cur = stepOrientation(cur, target, 1 / 60);
    if (i > 90) lag = Math.max(lag, angleBetween(cur, target));
  }
  assert.ok(lag < 4, `lag ${lag.toFixed(2)} deg`);
});

test("opposite-sign quaternions are the same rotation", () => {
  const q = around(40, 80, 10), neg = q.map((v) => -v);
  assert.ok(angleBetween(q, neg) < 1e-6);
  const fixed = sameHemisphere(q, neg);
  assert.ok(fixed[3] * q[3] + fixed[0] * q[0] + fixed[1] * q[1] + fixed[2] * q[2] > 0);
  assert.ok(angleBetween(slerpQ(q, neg, 0.5), q) < 1e-3);
});

// ---- window layout ----
const win = (id, az, el, w, kind) => ({ id, kind, az, el, w });

test("a new window opens in front of you and pushes a window that was there aside", () => {
  const home = win("home", 0, 0, 460);
  const out = placeNew([home], win("video", 0, 0, 480));
  assert.equal(out.length, 2);
  assert.ok(!anyOverlap(out));
  assert.equal(out.find((w) => w.id === "video").az, 0, "the new window stays exactly where you are looking");
});

test("opening many windows in a row never overlaps any two", () => {
  let list = [];
  const widths = [460, 480, 440, 520, 300, 320, 340, 420, 360];
  widths.forEach((w, i) => { list = placeNew(list, win(`w${i}`, (i % 3) * 4 - 4, 0, w)); });
  assert.equal(list.length, widths.length);
  assert.ok(!anyOverlap(list));
});

test("windows that already have room are left alone", () => {
  const far = win("far", 90, 0, 400);
  const out = placeNew([far], win("new", 0, 0, 400));
  assert.equal(out.find((w) => w.id === "far").az, 90);
});

test("the keyboard row (lower) does not push the main row", () => {
  const home = win("home", 0, 2, 460);
  const out = placeNew([home], win("kb", 0, -26, 560, "keyboard"));
  assert.equal(out.find((w) => w.id === "home").az, 0);
});

test("layout works across the back of the ring (+-180 degrees)", () => {
  const a = win("a", 175, 0, 460), b = win("b", -175, 0, 460);
  const out = placeNew([a], b);
  assert.ok(!anyOverlap(out));
});

test("Arrange lines everything up with no overlap, centred on where you look", () => {
  const messy = [win("a", 5, 0, 460), win("b", 8, 3, 480), win("c", 2, -2, 520), win("d", -4, 0, 300), win("kb", 0, 0, 560, "keyboard")];
  const out = arrangeAll(messy, 20, 0);
  assert.ok(!anyOverlap(out));
  const row = out.filter((w) => w.kind !== "keyboard");
  const mid = row.reduce((s, w) => s + w.az, 0) / row.length;
  assert.ok(Math.abs(mid - 20) < 12, `row centre ${mid.toFixed(1)}`);
  const kb = out.find((w) => w.id === "kb");
  assert.ok(kb.el < -20 && kb.az === 20);
});

test("Arrange uses a second row when a full turn is not enough", () => {
  const many = Array.from({ length: 14 }, (_, i) => win(`w${i}`, i * 10, 0, 480));
  const out = arrangeAll(many, 0, 0);
  assert.ok(!anyOverlap(out));
  assert.ok(new Set(out.map((w) => Math.round(w.el))).size >= 2);
});

test("helpers", () => {
  assert.equal(wrap(190), -170);
  assert.equal(wrap(-190), 170);
  assert.ok(spanOf(480) > 30 && spanOf(480) < 45);
  const list = [win("a", 0, 0, 400), win("b", 60, 0, 400)];
  assert.equal(nearest(list, 50, 0).id, "b");
});
