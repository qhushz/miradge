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

test("cloud code agent does not accept or execute AI-provided shell command strings", () => {
  assert.doesNotMatch(agentSource, /action:\s*z\.literal\(["']shell["']\)/);
  assert.doesNotMatch(agentSource, /action\.command/);
  assert.doesNotMatch(agentSource, /spawn\(["'](?:bash|cmd\.exe)["']/);
  assert.match(agentSource, /action:\s*z\.literal\(["']run_tool["']\)/);
  assert.match(agentSource, /tool:\s*z\.enum\(\["git_status",\s*"git_diff",\s*"test_unit"\]\)/);
  assert.match(agentSource, /shell:\s*false/);
});

test("cloud agent exposes fixed git inspection tools and a configurable fixed test command that requires approval", () => {
  assert.match(agentSource, /git_status:.*status.*short.*branch/);\n  assert.match(intentSource, /if \(action === "run_tool"\) return String\(\(raw as \{ tool\?: unknown \}\)\.tool \?\? ""\) === "test_unit"/);
  assert.match(agentSource, /git_diff:.*diff.*stat/);
  assert.match(agentSource, /MIRADGE_AGENT_TEST_SCRIPT/);\n  assert.match(agentSource, /\["npm test", "node --test"\]/);\n  assert.match(agentSource, /args: process\.platform === "win32" \? \[npmCli, "test"\] : \["test"\]/);\n  assert.match(agentSource, /requires user approval/);
  assert.match(intentSource, /if \(action === "run_tool"\) return String\(\(raw as \{ tool\?: unknown \}\)\.tool \?\? ""\) === "test_unit"/);
  assert.match(agentSource, /core\.fsmonitor=false/);
  assert.match(agentSource, /core\.hooksPath=/);
  assert.match(agentSource, /--no-optional-locks/);
  assert.match(agentSource, /--no-ext-diff/);
  assert.match(agentSource, /--no-textconv/);
  assert.doesNotMatch(agentSource, /MIRADGE_AGENT_TEST_SCRIPT.*spawn/);\n  assert.doesNotMatch(agentSource, /action\.command/);\n  assert.doesNotMatch(agentSource, /(?:npm|pnpm|yarn)\s+(?:install|add|publish)/);
  assert.doesNotMatch(agentSource, /(?:curl|wget|Invoke-WebRequest)/);
});

test("Chrome extension does not request blanket HTTP or HTTPS host access", () => {
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, ["https://miradge.in/*", "https://www.miradge.in/*"]);
  assert.ok(manifest.permissions.includes("activeTab"));
  assert.match(permissionDocs, /does not request wildcard access to arbitrary sites/i);
});

test("Windows PR build is read-only and only trusted main publish job has contents write", () => {
  assert.match(releaseWorkflow, /permissions:\\s+contents: read/);
  assert.match(releaseWorkflow, /build-windows:[\\s\\S]*?permissions:\\n      contents: read/);
  assert.match(releaseWorkflow, /persist-credentials: false/);
  assert.match(releaseWorkflow, /publish-manifest:[\\s\\S]*?if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'[\\s\\S]*?permissions:\\n      contents: write/);
  assert.doesNotMatch(releaseWorkflow, /build-windows:[\\s\\S]*?permissions:\\n      contents: write/);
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

test("extension supports third-party sites only through activeTab after user invocation, not persistent site access", () => {
  assert.deepEqual(manifest.optional_host_permissions, ["https://miradge.in/*", "https://www.miradge.in/*"]);
  assert.deepEqual(manifest.content_scripts[0].matches, ["https://miradge.in/*", "https://www.miradge.in/*"]);
  assert.match(extensionWorker, /chrome\.scripting\.executeScript/);
  assert.match(extensionWorker, /target:\s*\{tabId\}/);
  assert.match(permissionDocs, /third-party sites.*toolbar.*activeTab/i);
  assert.match(permissionDocs, /no persistent background polling.*third-party/i);
});
