import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../../routes/api/agent/tasks.ts", import.meta.url), "utf8");

test("non-claim task transitions compare-and-set the previously observed status", () => {
  assert.match(
    source,
    /else\s*\{\s*\/\/ Guard every remaining transition with the state observed above\.[\s\S]*?query\s*=\s*query\.eq\("status",\s*currentStatus\);/,
  );
});
