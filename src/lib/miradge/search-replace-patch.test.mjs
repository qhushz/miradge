import assert from "node:assert/strict";
import test from "node:test";

import { applySearchReplacePatches, parseSearchReplacePatches } from "./search-replace-patch.ts";

test("applies a focused change while preserving the rest of the file", () => {
  const source = 'const title = "Old";\nfunction render() { return title; }\n';
  const output = [
    "<<<<<<< SEARCH",
    'const title = "Old";',
    "=======",
    'const title = "New";',
    ">>>>>>> REPLACE",
  ].join("\n");

  assert.equal(
    applySearchReplacePatches(source, output),
    'const title = "New";\nfunction render() { return title; }\n',
  );
});

test("applies multiple SEARCH/REPLACE blocks in order", () => {
  const source = "const a = 1;\nconst b = 2;\n";
  const output = [
    "<<<<<<< SEARCH",
    "const a = 1;",
    "=======",
    "const a = 10;",
    ">>>>>>> REPLACE",
    "",
    "<<<<<<< SEARCH",
    "const b = 2;",
    "=======",
    "const b = 20;",
    ">>>>>>> REPLACE",
  ].join("\n");

  assert.equal(applySearchReplacePatches(source, output), "const a = 10;\nconst b = 20;\n");
});

test("preserves CRLF source line endings", () => {
  const source = "const a = 1;\r\nconst b = 2;\r\n";
  const output = "<<<<<<< SEARCH\nconst b = 2;\n=======\nconst b = 3;\n>>>>>>> REPLACE";
  assert.equal(applySearchReplacePatches(source, output), "const a = 1;\r\nconst b = 3;\r\n");
});

test("rejects a patch when a later hunk fails to match", () => {
  const source = "const a = 1;\nconst b = 2;\n";
  const output = [
    "<<<<<<< SEARCH", "const a = 1;", "=======", "const a = 9;", ">>>>>>> REPLACE", "",
    "<<<<<<< SEARCH", "const missing = true;", "=======", "const other = true;", ">>>>>>> REPLACE",
  ].join("\n");

  assert.throws(() => applySearchReplacePatches(source, output), /did not match/);
  assert.equal(source, "const a = 1;\nconst b = 2;\n");
});

test("rejects ambiguous and malformed patches", () => {
  const ambiguous = "<<<<<<< SEARCH\nconst x = 1;\n=======\nconst x = 2;\n>>>>>>> REPLACE";
  assert.throws(() => applySearchReplacePatches("const x = 1;\nconst x = 1;", ambiguous), /ambiguous/);
  assert.throws(() => parseSearchReplacePatches("Here is the complete new file"), /No valid|Unexpected text/);
  assert.throws(() => parseSearchReplacePatches("<<<<<<< SEARCH\nconst x = 1;\nconst x = 2;"), /separator/);
});
