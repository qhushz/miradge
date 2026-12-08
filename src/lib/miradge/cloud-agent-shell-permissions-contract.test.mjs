import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const agentSource = await readFile(new URL("../../../agent/src/index.ts", import.meta.url), "utf8");
const serverStep = await readFile(new URL("../../routes/api/agent/step.ts", import.meta.url), "utf8");
const manifest = JSON.parse(await readFile(new URL("../../../chrome-extension/manifest.json", import.meta.url), "utf8"));
const permissionDocs = await readFile(new URL("../../../chrome-extension/PERMISSIONS.md", import.meta.url), "utf8");
const releaseWorkflow = await readFile(new URL("../../../.github/workflows/windows-desktop-release.yml", import.meta.url), "utf8");
const agentPage = await readFile(new URL("../../routes/agent.tsx", import.meta.url), "utf8");

test("cloud code agent does not accept or execute AI-provided shell command strings", () => {
  assert.doesNotMatch(agentSource, /action:\s*z\.literal\(["']shell["']\)/);
  assert.doesNotMatch(agentSource, /action\.command/);
  assert.doesNotMatch(agentSource, /spawn\(["'](?:bash|cmd\.exe)["']/);
  assert.match(agentSource, /action:\s*z\.literal\(["']run_tool["']\)/);
  assert.match(agentSource, /z\.enum\(\["git_status",\s*"git_diff",\s*"test_unit"\]\)/);
  assert.match(agentSource, /shell:\s*false/);
});

test("cloud agent exposes only fixed read-only git and unit-test tools, not network/install/write commands", () => {
  assert.match(agentSource, /git_status:.*status.*short.*branch/);
  assert.match(agentSource, /git_diff:.*diff.*stat/);
  assert.match(agentSource, /test_unit:.*agent-runtime\.test\.cjs/);
  assert.doesNotMatch(agentSource, /(?:npm|pnpm|yarn)\s+(?:install|add|publish)/);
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
