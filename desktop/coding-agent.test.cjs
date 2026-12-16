"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDevTools } = require("./brain-pro-tools.cjs");

const setup = (installed = true) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dev-")); const launched = [];
  const dev = createDevTools({ root, platform: "win32", commandExists: () => installed, spawnImpl: (exe, args) => { launched.push([exe, args]); return { on() {}, unref() {} }; } });
  return { root, launched, dev };
};

test("starts Codex in a visible terminal, passing the task through a file and not the command line", async () => {
  const { root, launched, dev } = setup();
  const tool = dev.start_coding_agent;
  const evil = 'build a todo app"; Remove-Item C:\\ -Recurse #';
  const out = await tool.execute(tool.validate({ agent: "codex", task: evil }));
  assert.match(out, /Started Codex/);
  const cmd = launched[0][1].at(-1);
  assert.match(cmd, /codex "Read MIRADGE-TASK\.md in this folder and do what it says\."$/);
  assert.ok(!cmd.includes("Remove-Item"));
  assert.match(fs.readFileSync(path.join(root, "MIRADGE-TASK.md"), "utf8"), /Remove-Item/);
});

test("refuses unknown agents, folders outside the workspace, and agents that are not installed", async () => {
  const a = setup(); const b = setup(false);
  assert.throws(() => a.dev.start_coding_agent.validate({ agent: "bash" }), /codex or claude/);
  assert.throws(() => a.dev.start_coding_agent.validate({ agent: "codex", folder: "../x" }), /inside/);
  await assert.rejects(b.dev.start_coding_agent.execute({ agent: "claude" }), /not installed/);
  assert.equal(b.launched.length, 0);
  assert.equal(a.dev.start_coding_agent.risk, "write");
});
