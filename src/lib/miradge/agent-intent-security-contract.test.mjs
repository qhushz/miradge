import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("code-agent read-only shell allowlist cannot use find execution flags", async () => {
  const source = await read("./agent-intent.ts");
  const start = source.indexOf("function isReadOnlyShell");
  const end = source.indexOf("export function requiresAgentApproval", start);
  assert.ok(start >= 0 && end > start, "shell approval classifier must exist");
  const classifier = source.slice(start, end);
  assert.doesNotMatch(classifier, /\\bfind\\b/i,
    "find is not a safe automatic read-only command because -exec/-delete can mutate the workspace");
  assert.match(classifier, /pwd\|cd\|ls\|dir\|rg\|grep\|cat\|type\|git/);
  assert.match(source, /if \(action === "shell"\) return !isReadOnlyShell/);
});
