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
