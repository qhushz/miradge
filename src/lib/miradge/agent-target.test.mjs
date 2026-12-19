import assert from "node:assert/strict";
import test from "node:test";
import { parseTarget, pollTargetFor, deviceMayCreate } from "./agent-target.ts";

test("tasks default to the PC and reject unknown targets", () => {
  assert.equal(parseTarget(undefined), "pc");
  assert.equal(parseTarget("phone"), "phone");
  assert.equal(parseTarget("tv"), null);
});
test("phones only poll phone tasks; others never see them unless asking", () => {
  assert.equal(pollTargetFor("MIRADGE Phone", "pc"), "phone");
  assert.equal(pollTargetFor("MIRADGE Agent", null), "pc");
  assert.equal(pollTargetFor("MIRADGE Agent", "phone"), "phone");
});
test("device creation rights are directional", () => {
  assert.equal(deviceMayCreate("MIRADGE Phone", "desktop", "pc"), true);
  assert.equal(deviceMayCreate("MIRADGE Phone", "desktop", "phone"), false);
  assert.equal(deviceMayCreate("MIRADGE Phone", "browser", "pc"), false);
  assert.equal(deviceMayCreate("MIRADGE Agent", "desktop", "phone"), true);
  assert.equal(deviceMayCreate("MIRADGE Agent", "desktop", "pc"), false);
  assert.equal(deviceMayCreate("MIRADGE Agent", "browser", "pc"), true);
  assert.equal(deviceMayCreate("MIRADGE Cloud Code Worker", "code", "pc"), true);
  assert.equal(deviceMayCreate("MIRADGE Cloud Code Worker", "desktop", "pc"), false);
  assert.equal(deviceMayCreate("MIRADGE Cloud Code Worker", "browser", "pc"), false);
});
