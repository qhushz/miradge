import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("MIRADGE CODE uses the account's verified AI mode and never bills platform keys in BYO", async () => {
  const route = await read("../../routes/api/code.ts");
  assert.ok(route.includes("createUserSupabaseClient(bearer)"));
  assert.ok(route.includes('.select("ai_mode")'));
  assert.ok(route.includes("consumeByoRateLimit(authData.user.id)"));
  assert.ok(route.includes("resolveByoAccess(request)"));
  assert.ok(route.includes("streamMiradgeWithUserKeys(byoAccess.credentials, messages, \"smart\")"));
  assert.ok(route.includes("streamMiradge(messages, \"smart\", { maxTokens: 8192 })"));
  assert.ok(route.indexOf('if (byoAccess.kind === "active")') < route.indexOf('streamMiradge(messages, "smart"'));
  assert.ok(route.includes("BYO_PROVIDER_FAILED"));
});

test("MIRADGE CODE prompt requires evidence-based, language-aware, focused output", async () => {
  const route = await read("../../routes/api/code.ts");
  assert.ok(route.includes("CORRECTNESS FIRST"));
  assert.doesNotMatch(route, /MIRADGE_SYSTEM_PROMPT|persona\.ts/, "coding requests must not inherit the unrelated chat roleplay prompt");
  assert.ok(route.includes("Never invent repository files, APIs, package versions"));
  assert.ok(route.includes("Requested language/framework: "));
  assert.ok(route.includes("Every SEARCH block must be unique"));
  assert.ok(route.includes("Correctness matters more than speed"));
});

test("MIRADGE CODE only previews exact unique patches and does not claim repository writes", async () => {
  const ui = await read("../../routes/code.tsx");
  const patch = await read("./search-replace-patch.ts");
  assert.ok(ui.includes("applySearchReplacePatches(sourceFile, accumulated)"));
  assert.ok(patch.includes("count > 1"));
  assert.ok(patch.includes("No changes were applied"));
  assert.ok(ui.includes("No repository files were edited and no tests were executed."));
});
