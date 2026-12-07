const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("VS Code companion exposes expected MIRADGE commands", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
  const source = fs.readFileSync(path.join(__dirname, "..", "extension.js"), "utf8");
  for (const command of ["miradge.openDesktop", "miradge.runPython", "miradge.explainSelection", "miradge.copyWorkspaceContext"]) {
    assert.ok(pkg.contributes.commands.some(item => item.command === command), "missing command " + command);
    assert.ok(source.includes(command), "command not implemented " + command);
  }
  assert.match(source, /findFiles\("\*\*\/\*"/);
  assert.match(source, /writeText/);
});
