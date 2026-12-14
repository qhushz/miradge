import test from "node:test";
import assert from "node:assert/strict";
import { parseSandboxPlan } from "./sandbox-agent.ts";

test("parses files, commands and note", () => {
  const p = parseSandboxPlan("=== FILE: app.py ===\nprint('hi')\n=== RUN ===\n$ python app.py\ncat app.py\n=== NOTE ===\nRan it.");
  assert.deepEqual(Object.keys(p.files), ["app.py"]);
  assert.deepEqual(p.commands, ["python app.py", "cat app.py"]);
  assert.equal(p.note, "Ran it.");
  assert.equal(p.done, false);
});
test("DONE ends the loop and bad paths are dropped", () => {
  const p = parseSandboxPlan("=== FILE: ../x.py ===\nbad\n=== DONE ===\nAll finished.");
  assert.deepEqual(p.files, {});
  assert.equal(p.done, true);
  assert.equal(p.note, "All finished.");
});
