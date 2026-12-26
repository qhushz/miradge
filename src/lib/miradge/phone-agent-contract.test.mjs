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
  assert.deepEqual(sanitizePhoneActions([{ action: "rm_rf" }, { action: "click", i: 3, label: "Search", extra: 1 }, { action: "back" }]), [{ action: "click", i: 3, label: "Search" }, { action: "back" }]);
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

test("one planner step can chain index-free actions, but stale indexes never run", () => {
  assert.deepEqual(
    sanitizePhoneActions([{ action: "click", i: 2, label: "Search" }, { action: "type", text: "lofi" }, { action: "wait", ms: 600 }]),
    [{ action: "click", i: 2, label: "Search" }, { action: "type", i: undefined, text: "lofi", label: undefined }, { action: "wait", ms: 600 }],
  );
  assert.equal(sanitizePhoneActions([{ action: "click", i: 2 }, { action: "click", i: 5 }]).length, 1);
  assert.equal(sanitizePhoneActions([{ action: "click", i: 2 }, { action: "type", i: 4, text: "x" }]).length, 1);
  assert.equal(sanitizePhoneActions(Array.from({ length: 9 }, () => ({ action: "back" }))).length, 4);
  assert.equal(sanitizePhoneActions([{ action: "read" }, { action: "back" }]).length, 1);
});

test("the phone planner escalates to a reasoning model when struggling", async () => {
  const src = await readFile(new URL("../../routes/api/agent/phone-step.ts", import.meta.url), "utf8");
  assert.match(src, /const effort = struggling \|\| stepCount >= 6 \? "medium" : "low"/);
  assert.match(src, /streamMiradge\(messages, effort/);
  assert.match(src, /history\.slice\(-14\)/);
});

test("opening a Payments screen is navigation, but paying and confirming still need approval", () => {
  assert.equal(requiresPhoneApproval([{ action: "click", i: 1, label: "Payments" }], "{}"), false);
  assert.equal(requiresPhoneApproval([{ action: "click", i: 1, label: "Pay now" }], "{}"), true);
  assert.equal(requiresPhoneApproval([{ action: "click", i: 1, label: "Confirm payment" }], "{}"), true);
});

test("the phone route does not treat a bare Payments label as a payment", async () => {
  const src = await readFile(new URL("../../routes/api/agent/phone-step.ts", import.meta.url), "utf8");
  assert.match(src, /function navLabel/);
  assert.doesNotMatch(src, /targetDescription: String\(a\.label/);
});

test("tasks keep a shared event stream that only the owner can read", async () => {
  const route = await readFile(new URL("../../routes/api/agent/phone-step.ts", import.meta.url), "utf8");
  assert.match(route, /logEvent\(db, data\.id, uid, "goal"/);
  assert.match(route, /logEvent\(db, taskId, uid, "action"/);
  const sql = await readFile(new URL("../../../supabase/migrations/20261226130000_agent_task_events.sql", import.meta.url), "utf8");
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /user_id = \(SELECT auth\.uid\(\)\)/);
  assert.doesNotMatch(sql, /GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*TO authenticated/i);
  const api = await readFile(new URL("../../routes/api/agent/events.ts", import.meta.url), "utf8");
  assert.match(api, /\.eq\("user_id", uid\)/);
});
