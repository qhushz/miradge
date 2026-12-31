import test from "node:test";
import assert from "node:assert/strict";
import { fitQuad, acceptTip } from "./portal.ts";
import { project, makeStars } from "./space.ts";
import { IDENT } from "./orientation.ts";

test("a loop drawn around a rectangle becomes four corners", () => {
  const path = [];
  for (let i = 0; i <= 10; i++) path.push({ x: 0.2 + i * 0.05, y: 0.2 });
  for (let i = 0; i <= 10; i++) path.push({ x: 0.7, y: 0.2 + i * 0.06 });
  for (let i = 0; i <= 10; i++) path.push({ x: 0.7 - i * 0.05, y: 0.8 });
  for (let i = 0; i <= 10; i++) path.push({ x: 0.2, y: 0.8 - i * 0.06 });
  const q = fitQuad(path);
  assert.equal(q.length, 4);
  assert.deepEqual(q[0], { x: 0.2, y: 0.2 });
  assert.deepEqual(q[2], { x: 0.7, y: 0.8 });
});
test("a tiny scribble is rejected", () => {
  assert.equal(fitQuad(Array.from({ length: 20 }, (_, i) => ({ x: 0.5 + i * 0.001, y: 0.5 }))), null);
});
test("sudden fingertip jumps are ignored", () => {
  assert.equal(acceptTip({ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.8 }), false);
  assert.equal(acceptTip({ x: 0.1, y: 0.1 }, { x: 0.12, y: 0.1 }), true);
});
test("straight ahead projects to the screen centre; behind is hidden", () => {
  const p = project(IDENT, [0, 0, -1], 1000, 400, 200);
  assert.ok(p.visible); assert.equal(Math.round(p.x), 400); assert.equal(Math.round(p.y), 200);
  assert.equal(project(IDENT, [0, 0, 1], 1000, 400, 200).visible, false);
  assert.ok(project(IDENT, [0.2, 0, -1], 1000, 400, 200).x > 400);
});
test("star field is stable and on the unit sphere", () => {
  const a = makeStars(50), b = makeStars(50);
  assert.deepEqual(a, b);
  for (const s of a) assert.ok(Math.abs(Math.hypot(...s.d) - 1) < 1e-9);
});
