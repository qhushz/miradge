import test from "node:test";
import assert from "node:assert/strict";
import { validateTeamPlan, runAgentTeam } from "../../../agent/src/team-orchestrator.ts";

test("team plan validates DAGs and rejects cycles and unknown dependencies", () => {
  assert.throws(() => validateTeamPlan([{ id: "a1", role: "research", goal: "x", dependsOn: ["missing"] }]), /missing task/);
  assert.throws(() => validateTeamPlan([
    { id: "a1", role: "research", goal: "x", dependsOn: ["b1"] },
    { id: "b1", role: "review", goal: "y", dependsOn: ["a1"] },
  ]), /cycle/);
  assert.throws(() => validateTeamPlan(Array.from({ length: 9 }, (_, i) => ({ id: "t" + i, role: "r", goal: "g" }))), /between 1 and 8/);
});

test("independent specialists run concurrently and dependencies receive prior outputs", async () => {
  const started = [];
  const plan = [
    { id: "research", role: "researcher", goal: "Find facts" },
    { id: "review", role: "reviewer", goal: "Review evidence" },
    { id: "synthesis", role: "synthesizer", goal: "Combine", dependsOn: ["research", "review"] },
  ];
  const result = await runAgentTeam(plan, async (task, deps) => {
    started.push(task.id);
    return task.id === "synthesis" ? deps.research + "+" + deps.review : task.id.toUpperCase();
  }, { maxConcurrency: 2 });
  assert.equal(result.status, "completed");
  assert.deepEqual(started.slice(0, 2).sort(), ["research", "review"]);
  assert.equal(result.results.find(item => item.id === "synthesis").output, "RESEARCH+REVIEW");
});

test("mutating specialist waits for explicit approval; rejection blocks downstream work", async () => {
  let invoked = false;
  const result = await runAgentTeam([
    { id: "draft", role: "writer", goal: "Draft changes" },
    { id: "publish", role: "publisher", goal: "Publish", dependsOn: ["draft"], requiresApproval: true },
  ], async task => { if (task.id === "publish") invoked = true; return "ok"; }, {
    approve: async () => false,
  });
  assert.equal(invoked, false);
  assert.equal(result.status, "awaiting_approval");
  assert.equal(result.results.find(item => item.id === "publish").status, "awaiting_approval");
});
