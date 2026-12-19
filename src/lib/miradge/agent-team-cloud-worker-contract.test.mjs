import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("always-on cloud worker is code-only and requires isolated test execution", async () => {
  const worker = await read("../../../agent/src/index.ts");
  const sandbox = await read("../../../agent/src/sandbox.ts");
  const service = await read("../../../agent/miradge-cloud-code-worker.service");
  const guide = await read("../../../agent/CLOUD-CODE-WORKER.md");
  const eventRuntime = await read("../../../agent/src/event-triggers.ts");
  const taskRoute = await read("../../routes/api/agent/tasks.ts");
  assert.match(worker, /MIRADGE_AGENT_MODE === "cloud-code"/);
  assert.match(worker, /MIRADGE_AGENT_SANDBOX !== "docker"/);
  assert.match(worker, /CLOUD_CODE_ONLY \? "code" : "desktop,code"/);
  assert.match(worker, /CLOUD_CODE_ONLY \? task\.kind === "code"/);
  assert.match(sandbox, /--network", "none"/);
  assert.match(sandbox, /--cap-drop", "ALL"/);
  assert.match(sandbox, /--read-only"/);
  assert.match(service, /NoNewPrivileges=true/);
  assert.match(service, /ProtectSystem=strict/);
  assert.match(guide, /one worker instance and one workspace per user/i);
  assert.match(guide, /rootless Docker/i);
  assert.match(eventRuntime, /verifySignedEvent/);
  assert.match(eventRuntime, /approvalRequired: true/);
  assert.match(taskRoute, /auth\.deviceName !== "MIRADGE Cloud Code Worker"/);
  assert.match(taskRoute, /cloudCodeWorker && kinds\.some\(\(kind\) => kind !== "code"\)/);
  assert.match(taskRoute, /if \(cloudCodeWorker\) query = query\.eq\("kind", "code"\)/);
  assert.match(taskRoute, /Cloud code workers may create only approval-gated webhook tasks/);
  assert.match(taskRoute, /forceEventApproval \|\| requiresAgentApproval/);
  assert.match(taskRoute, /contains\("instructions", \{ eventTriggerId, eventId \}\)/);
});

test("specialist delegation is authenticated, owner-scoped, bounded, and analysis-only", async () => {
  const worker = await read("../../../agent/src/index.ts");
  const planner = await read("../../routes/api/agent/step.ts");
  const route = await read("../../routes/api/agent/team.ts");
  const orchestrator = await read("../../../agent/src/team-orchestrator.ts");
  assert.match(worker, /delegate_team/);
  assert.match(planner, /delegate_team/);
  assert.match(planner, /Specialists are analysis-only/);
  assert.match(route, /token_hash/);
  assert.match(route, /deviceOwnsTask/);
  assert.match(route, /parent\.status !== "executing"/);
  assert.match(route, /validateTeamPlan\(body\.tasks as TeamSubtask\[\], 4\)/);
  assert.match(route, /analysis only/);
  assert.match(orchestrator, /maxConcurrency/);
  assert.match(orchestrator, /dependency cycle/);
});

test("cloud worker pairing can be independently revoked", async () => {
  const pair = await read("../../routes/api/agent/pair.ts");
  assert.match(pair, /MIRADGE Cloud Code Worker/);
  assert.match(pair, /revoked_at/);
  assert.match(pair, /expires_at/);
});
