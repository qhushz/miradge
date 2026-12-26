import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { isHeavyGoal, extractPlan, formatPlan, PHONE_PLAN_PROMPT } from "./phone-plan.ts";

test("only multi-part or long goals get a plan", () => {
  assert.equal(isHeavyGoal("open youtube"), false);
  assert.equal(isHeavyGoal("turn off bluetooth"), false);
  assert.equal(isHeavyGoal("open whatsapp and message mom then share the photo and also call dad"), true);
  assert.equal(isHeavyGoal("x".repeat(95)), true);
});

test("plans are parsed defensively and capped", () => {
  assert.deepEqual(extractPlan('Sure {"plan":["Open Settings","Find Wi-Fi"," Turn it on "]} ok'), ["Open Settings", "Find Wi-Fi", "Turn it on"]);
  assert.equal(extractPlan("no json"), null);
  assert.equal(extractPlan('{"plan":["only one"]}'), null);
  assert.equal(extractPlan('{"plan":"nope"}'), null);
  const big = extractPlan(JSON.stringify({ plan: Array.from({ length: 20 }, (_, i) => "step " + i + " ".repeat(5) + "y".repeat(300)) }));
  assert.equal(big.length, 8);
  assert.ok(big.every((s) => s.length <= 140));
  assert.deepEqual(extractPlan('{"plan":[1,"a step","another step",{"x":1}]}'), ["a step", "another step"]);
});

test("the plan prompt is goal-only and the planner never sees screen text", async () => {
  assert.match(PHONE_PLAN_PROMPT, /approval/i);
  assert.match(PHONE_PLAN_PROMPT, /OTPs/);
  assert.match(formatPlan(["a", "b"]), /1\. a\n2\. b/);
  const route = await readFile(new URL("../../routes/api/agent/phone-step.ts", import.meta.url), "utf8");
  assert.match(route, /content: "GOAL: " \+ goal \}\], "medium"/);
  assert.doesNotMatch(route.slice(route.indexOf("PHONE_PLAN_PROMPT }"), route.indexOf("PHONE_PLAN_PROMPT }") + 200), /screen/);
  assert.match(route, /logEvent\(db, taskId, uid, "plan"/);
});
