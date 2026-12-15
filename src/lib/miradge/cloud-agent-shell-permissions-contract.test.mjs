import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const agentSource = await readFile(new URL("../../../agent/src/index.ts", import.meta.url), "utf8");
const serverStep = await readFile(new URL("../../routes/api/agent/step.ts", import.meta.url), "utf8");
const tasksRoute = await readFile(new URL("../../routes/api/agent/tasks.ts", import.meta.url), "utf8");
const intentSource = await readFile(new URL("./agent-intent.ts", import.meta.url), "utf8");
const extensionWorker = await readFile(new URL("../../../chrome-extension/service-worker.js", import.meta.url), "utf8");
const manifest = JSON.parse(await readFile(new URL("../../../chrome-extension/manifest.json", import.meta.url), "utf8"));
const permissionDocs = await readFile(new URL("../../../chrome-extension/PERMISSIONS.md", import.meta.url), "utf8");
const releaseWorkflow = await readFile(new URL("../../../.github/workflows/windows-desktop-release.yml", import.meta.url), "utf8");
const agentPage = await readFile(new URL("../../routes/agent.tsx", import.meta.url), "utf8");

test("cloud code agent has no arbitrary shell action", () => {
  assert.doesNotMatch(agentSource, /action:\s*z\.literal\(["']shell["']\)/);
  assert.doesNotMatch(agentSource, /action\.command/);
  assert.doesNotMatch(agentSource, /spawn\(["'](?:bash|cmd\.exe)["']/);
  assert.match(agentSource, /action:\s*z\.literal\(["']run_tool["']\)/);
  assert.match(agentSource, /tool:\s*z\.enum\(\["git_status",\s*"git_diff",\s*"test_unit"\]\)/);
  assert.match(agentSource, /shell:\s*false/);
});

test("git inspection disables hostile local git config execution hooks", () => {
  assert.match(agentSource, /core\.fsmonitor=false/);
  assert.match(agentSource, /core\.hooksPath=/);
  assert.match(agentSource, /--no-optional-locks/);
  assert.match(agentSource, /--no-ext-diff/);
  assert.match(agentSource, /--no-textconv/);
  assert.match(agentSource, /git_status:.*status.*short.*branch/);
  assert.match(agentSource, /git_diff:.*diff.*stat/);
});

test("test_unit uses a fixed configurable script and requires user approval", () => {
  assert.match(agentSource, /MIRADGE_AGENT_TEST_SCRIPT/);
  assert.match(agentSource, /\["npm test", "node --test"\]/);
  assert.match(agentSource, /args: process\.platform === "win32" \? \[npmCli, "test"\] : \["test"\]/);
  assert.match(agentSource, /requires user approval/);
  assert.match(intentSource, /if \(action === "run_tool"\) return String\(\(raw as \{ tool\?: unknown \}\)\.tool \?\? ""\) === "test_unit"/);
  assert.match(serverStep, /test_unit runs only the operator-configured fixed script/);
  assert.match(serverStep, /always requires explicit user approval/);
  assert.doesNotMatch(agentSource, /action\.command/);
  assert.doesNotMatch(agentSource, /(?:npm|pnpm|yarn)\s+(?:install|add|publish)/);
  assert.doesNotMatch(agentSource, /(?:curl|wget|Invoke-WebRequest)/);
});

test("workspace_write is persisted for approval and cannot execute before the user approves", () => {
  const approvalCheck = agentSource.indexOf("if (step.requiresApproval)");
  const actionParse = agentSource.indexOf("const parsed = actions.map");
  const writeExecution = agentSource.indexOf('if (action.action === "workspace_write")');
  assert.ok(approvalCheck >= 0 && actionParse > approvalCheck && writeExecution > actionParse);
  assert.match(agentSource.slice(approvalCheck, actionParse), /return;/);
  assert.match(serverStep, /const requiresApproval = requiresAgentApproval\(\{ actions: step.actions \}\)/);
  assert.match(serverStep, /pendingActions: requiresApproval \? step.actions : \[\]/);
  assert.match(serverStep, /const nextStatus = requiresApproval \? "awaiting_user_approval"/);
  assert.match(serverStep, /if \(task.status !== "executing" && !canExecuteApproved\)/);
  assert.match(serverStep, /task.status === "awaiting_user_approval"/);
  assert.match(serverStep, /Atomically claim the approval/);
  assert.match(tasksRoute, /Only the user can approve a task/);
  assert.match(tasksRoute, /query = query\.eq\("status", "awaiting_user_approval"\)/);
  assert.match(intentSource, /if \(action === "workspace_write"\) return true/);
});

test("Chrome extension avoids blanket website host permissions", () => {
  assert.equal(manifest.host_permissions, undefined);
  // <all_urls> is optional and only requested from the popup button (see PERMISSIONS.md, "Desktop control").
  assert.deepEqual(manifest.optional_host_permissions, ["https://miradge.in/*", "https://www.miradge.in/*", "<all_urls>"]);
  assert.ok(manifest.permissions.includes("activeTab"));
  assert.match(permissionDocs, /does not request wildcard access to arbitrary sites/i);
});

test("extension supports third-party sites only through activeTab after user invocation", () => {
  assert.deepEqual(manifest.content_scripts[0].matches, ["https://miradge.in/*", "https://www.miradge.in/*"]);
  assert.match(extensionWorker, /chrome\.scripting\.executeScript/);
  assert.match(extensionWorker, /target:\s*\{tabId\}/);
  assert.match(permissionDocs, /non-MIRADGE sites/);
  assert.match(permissionDocs, /temporary active-tab access/);
  assert.match(permissionDocs, /does not.*persistent background polling there/);
});

// Returns one job's YAML block (2-space-indented key under `jobs:`) so assertions
// cannot accidentally span into a neighbouring job.
function workflowJobNames(workflow) {
  const jobs = workflow.split(/^jobs:\s*$/m)[1] ?? "";
  return [...jobs.matchAll(/^  ([A-Za-z0-9_-]+):\s*$/gm)].map(match => match[1]);
}
function workflowJob(workflow, name) {
  const jobs = workflow.split(/^jobs:\s*$/m)[1] ?? "";
  const start = jobs.search(new RegExp("^  " + name + ":\\s*$", "m"));
  assert.notEqual(start, -1, "workflow job not found: " + name);
  const rest = jobs.slice(start + 1);
  const next = rest.search(/^  [A-Za-z0-9_-]+:\s*$/m);
  return next === -1 ? rest : rest.slice(0, next);
}

test("Windows PR build is read-only and only trusted main publish job has contents write", () => {
  assert.match(releaseWorkflow, /permissions:\s+contents: read/);
  assert.match(workflowJob(releaseWorkflow, "build-windows"), /permissions:\s+contents: read/);
  assert.match(releaseWorkflow, /persist-credentials: false/);
  assert.match(releaseWorkflow, /publish-manifest:[\s\S]*?if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'[\s\S]*?permissions:\s+contents: write/);
  assert.doesNotMatch(workflowJob(releaseWorkflow, "build-windows"), /contents: write/);
  const writers = workflowJobNames(releaseWorkflow).filter(name => /contents: write/.test(workflowJob(releaseWorkflow, name)));
  assert.deepEqual(writers, ["publish-manifest"]);
  assert.match(releaseWorkflow, /Code-sign installer for trusted main-branch publication/);
  assert.match(releaseWorkflow, /Refusing to publish an unsigned installer/);
  assert.match(releaseWorkflow, /signtool verify \/pa \/v/);
  assert.match(releaseWorkflow, /sha256sum "\$INSTALLER" > "\$CHECKSUM"/);
  assert.match(releaseWorkflow, /gh release upload "\$TAG" "\$INSTALLER" "\$CHECKSUM"/);
});

test("agent connect page discloses actual executor scope and safety limits", () => {
  assert.match(agentPage, /not universal automation for every installed app/i);
  assert.match(agentPage, /arbitrary shell commands are disabled/i);
  assert.match(agentPage, /require explicit approval/i);
  assert.match(agentPage, /untrusted input and cannot authorize actions/i);
});
