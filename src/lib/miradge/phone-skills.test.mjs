import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { matchPhoneSkill, STRUGGLE, PHONE_SKILLS } from "./phone-skills.ts";

test("common goals match a recipe", () => {
  const cases = [
    ["send a whatsapp message to mom saying hi", "whatsapp-message"],
    ["search lofi on youtube", "youtube-search"],
    ["turn off bluetooth", "settings-toggle"],
    ["set an alarm for 6 am", "alarm"],
    ["take a selfie", "camera"],
    ["go to storage settings", "open-settings-section"],
    ["navigate to the airport", "navigate"],
  ];
  for (const [goal, id] of cases) assert.equal(matchPhoneSkill(goal)?.id, id, goal);
  assert.equal(matchPhoneSkill("what is the weather like"), null);
});

test("recipes are hints only and never tell the agent to do secrets or skip approval", () => {
  for (const s of PHONE_SKILLS) {
    assert.doesNotMatch(s.recipe, /password|otp|\bpin\b|card number/i, s.id);
    assert.ok(s.recipe.length < 600, s.id);
  }
});

test("struggle detection sees failures and unchanged screens", () => {
  assert.ok(STRUGGLE.test("(screen did not change after the last step; try a different approach)"));
  assert.ok(STRUGGLE.test("tap -> no such element"));
  assert.ok(!STRUGGLE.test("tap -> tapped"));
});

test("the planner prompt gets the recipe, and the app verifies each step", async () => {
  const route = await readFile(new URL("../../routes/api/agent/phone-step.ts", import.meta.url), "utf8");
  assert.match(route, /KNOWN RECIPE/);
  const app = await readFile(new URL("../../../android/app/src/main/java/com/miradge/agent/PhoneAgent.kt", import.meta.url), "utf8");
  assert.match(app, /screen did not change after the last step/);
});

import { goalSimilarity, normalizeGoal, bestLearnedSkill, stepsFromEvents, formatLearnedSkill, NEVER_LEARN } from "./phone-skills.ts";

test("learned skills match similar goals and ignore different ones", () => {
  assert.ok(goalSimilarity("send hi to mom on whatsapp", "whatsapp send hi to mom") > 0.9);
  assert.ok(goalSimilarity("turn off bluetooth", "send hi to mom on whatsapp") < 0.2);
  assert.equal(normalizeGoal("Open the YouTube"), normalizeGoal("open youtube"));
  const skills = [{ goal_text: "play lofi on youtube", steps: ["open_app:x", "click:Search"], uses: 2 }];
  assert.ok(bestLearnedSkill("play lofi on youtube please", skills));
  assert.equal(bestLearnedSkill("book a cab", skills), null);
});

test("steps are built from actions only, with no typed text, waits or duplicates", () => {
  const events = [
    { kind: "goal", data: { goal: "x" } },
    { kind: "action", data: { actions: ["open_app", "wait"] } },
    { kind: "action", data: { actions: ["click:Search", "type", "wait"] } },
    { kind: "action", data: { actions: ["type"] } },
    { kind: "observation", data: { elements: 4 } },
  ];
  assert.deepEqual(stepsFromEvents(events), ["open_app", "click:Search", "type"]);
  assert.match(formatLearnedSkill({ goal_text: "play lofi", steps: ["open_app", "click:Search"] }), /open_app -> click:Search/);
});

test("secret and money goals are never learned, and the table is owner-scoped", async () => {
  for (const g of ["enter my otp", "pay rent", "transfer to bank", "show card number"]) assert.ok(NEVER_LEARN.test(g), g);
  assert.ok(!NEVER_LEARN.test("turn off bluetooth"));
  const sql = await readFile(new URL("../../../supabase/migrations/20261226150000_agent_user_skills.sql", import.meta.url), "utf8");
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.doesNotMatch(sql, /GRANT (INSERT|UPDATE)[^;]*TO authenticated/i);
  const route = await readFile(new URL("../../routes/api/agent/phone-step.ts", import.meta.url), "utf8");
  assert.match(route, /learnFromTask\(db, taskId, uid/);
  assert.match(route, /YOUR PAST|formatLearnedSkill/);
});

test("opening a chat is a chat recipe that warns about profile photos", () => {
  const s = matchPhoneSkill("open chat of rahul");
  assert.equal(s?.id, "open-chat");
  assert.match(s.recipe, /NEVER tap the round profile photo/);
  assert.equal(matchPhoneSkill("rahul ki chat kholo")?.id, "open-chat");
});
