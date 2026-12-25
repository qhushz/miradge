import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { extractPhoneStep, sanitizePhoneActions, requiresPhoneApproval } from "./phone-agent.ts";

test("planner output is parsed from prose and fences, and malformed output is rejected", () => {
  const s = extractPhoneStep('Sure!\n```json\n{"done":false,"summary":"open it","actions":[{"action":"open_app","name":"WhatsApp"}]}\n```');
  assert.equal(s.done, false); assert.equal(s.actions[0].name, "WhatsApp");
  assert.equal(extractPhoneStep("no json here"), null);
  assert.equal(extractPhoneStep('{"done":"yes"}'), null);
});

test("only one known, well-formed action survives", () => {
  assert.deepEqual(sanitizePhoneActions([{ action: "rm_rf" }, { action: "click", i: 3, label: "Search", extra: 1 }, { action: "back" }]), [{ action: "click", i: 3, label: "Search" }]);
  assert.deepEqual(sanitizePhoneActions([{ action: "click", i: -1 }]), []);
  assert.deepEqual(sanitizePhoneActions([{ action: "scroll", dir: "sideways" }]), []);
  assert.deepEqual(sanitizePhoneActions([{ action: "wait", ms: 999999 }]), [{ action: "wait", ms: 5000 }]);
  assert.deepEqual(sanitizePhoneActions("x"), []);
});

test("risky taps, secrets and password fields need the user's approval", () => {
  const screen = JSON.stringify({ elements: [{ i: 1, t: "edit", n: "Password", pwd: true }, { i: 2, t: "edit", n: "Name" }] });
  assert.equal(requiresPhoneApproval([{ action: "click", i: 5, label: "Send" }], screen), true);
  assert.equal(requiresPhoneApproval([{ action: "click", i: 5, label: "Search" }], screen), false);
  assert.equal(requiresPhoneApproval([{ action: "type", i: 1, text: "abc" }], screen), true);
  assert.equal(requiresPhoneApproval([{ action: "type", i: 2, text: "Rahul" }], screen), false);
  assert.equal(requiresPhoneApproval([{ action: "type", i: 2, text: "my otp is 123456", label: "OTP" }], screen), true);
});

test("the phone step route is metered per task, bound to a server task, and capped", async () => {
  const src = await readFile(new URL("../../routes/api/agent/phone-step.ts", import.meta.url), "utf8");
  assert.match(src, /consumeAgentCredit\(request, "cowork"\)/);
  assert.match(src, /quotaResponse\(quota\)/);
  assert.match(src, /phone-native/);
  assert.match(src, /MAX_STEPS = 25/);
  assert.match(src, /resolveByoAccess\(request\)/);
  assert.doesNotMatch(src, /service[_-]?role/i);
});

test("phone task terminal outcomes require a successful conditional state transition", async () => {
  const src = await readFile(new URL("../../routes/api/agent/phone-step.ts", import.meta.url), "utf8");
  assert.match(src, /\.eq\("status", "executing"\)\s*\.select\("id"\)\.maybeSingle\(\)/);
  assert.match(src, /if \(finishError\)[\s\S]*status: 500/);
  assert.match(src, /if \(!finishedTask\)[\s\S]*status: 409/);
});

test("a failed or step-limited phone task refunds its credit exactly once", async () => {
  const src = await readFile(new URL("../../routes/api/agent/phone-step.ts", import.meta.url), "utf8");
  assert.match(src, /billing: \{ coworkCharged: true/);
  assert.match(src, /if \(!ok\) await refundTaskCredit\(request, task\.result\)/);
  assert.match(src, /if \(stopped\) await refundTaskCredit/);
  assert.match(src, /coworkPlan !== "byo"\) await refundCredit/);
});
