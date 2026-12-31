import test from "node:test";
import assert from "node:assert/strict";
import { qFromDevice, qToMat, lookFromMatrix, anglesFromQuaternion, rayFromScreen, cssViewMatrix, IDENT } from "./orientation.ts";

const look = (a, b, g, o) => lookFromMatrix(qToMat(qFromDevice(a, b, g, o)));
const near = (x, y, eps = 0.01) => assert.ok(Math.abs(x - y) < eps, `${x} vs ${y}`);

test("phone upright in portrait looks at the horizon", () => {
  const l = look(0, 90, 0, 0);
  near(l.yaw, 0); near(l.pitch, 0);
});
test("tilting the top of the phone back looks up", () => {
  near(look(0, 110, 0, 0).pitch, 20);
});
test("turning the phone left decreases yaw (right is positive)", () => {
  near(look(30, 90, 0, 0).yaw, -30);
});
test("landscape orientation angles give a level view", () => {
  near(look(90, 0, -90, 90).pitch, 0);
  near(look(270, 0, 90, 270).pitch, 0);
});
test("identity sensor quaternion maps to zero angles", () => {
  const a = anglesFromQuaternion([0, 0, 0, 1]);
  near(a.alpha, 0); near(a.beta, 0); near(a.gamma, 0);
});
test("screen centre points straight ahead, right edge points right", () => {
  const c = rayFromScreen(IDENT, 0.5, 0.5, 800, 400, 1, 1000);
  near(c.az, 0); near(c.el, 0);
  const r = rayFromScreen(IDENT, 1, 0.5, 800, 400, 1, 1000);
  assert.ok(r.az > 15 && r.az < 30);
  const up = rayFromScreen(IDENT, 0.5, 0, 800, 400, 1, 1000);
  assert.ok(up.el > 0);
});
test("identity view matrix is the CSS identity", () => {
  assert.equal(cssViewMatrix(IDENT), "matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)");
});
