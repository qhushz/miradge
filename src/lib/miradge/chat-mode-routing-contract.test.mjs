import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");


test("the chat API only creates agent tasks in explicit Cowork mode", async () => {
  const route = await read("../../routes/api/chat.ts");
  assert.ok(route.includes('const agentIntent = mode === "cowork" && !imageSearchQuery ? detectAgentIntent(convo) : null;'), "normal Chat must bypass browser/desktop task routing");
});
test("BYO saved credentials are decrypted concurrently rather than serially", async () => {
  const vault = await read("./vault.server.ts");
  assert.ok(vault.includes("await Promise.all(valid.map(async"), "BYO key resolution must not wait for each saved provider key in sequence");
});

test("normal chat is the default and Cowork mode is never hidden in existing conversations", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  assert.ok(chat.includes('useState<ChatMode>("chat")'), "every page load must start in normal Chat mode");
  assert.ok(!chat.includes('localStorage.getItem("miradge-mode")'), "a stale Cowork preference must not silently hijack later sessions");
  assert.ok(!chat.includes('localStorage.setItem("miradge-mode", chatMode)'), "Cowork mode must not persist invisibly across sessions");
  assert.ok(chat.includes('setChatMode("chat");\n  }, [threadId]);'), "switching conversations must reset to normal Chat mode");
  assert.ok(chat.includes('{!streaming && (\n            <div className="mb-2 flex items-center rounded-xl'), "the Chat/Cowork selector must remain visible in non-empty conversations");
  assert.ok(chat.includes('if (chatMode === "cowork" && imageUrls.length === 0)'), "the agent planner must only run after explicit Cowork selection");
});


test("BYO conversations stay out of cloud history and do not import saved MIRADGE context", async () => {
  const auth = await read("./auth.ts");
  const thread = await read("../../routes/$threadId.tsx");
  const sidebar = await read("../../components/miradge/Sidebar.tsx");
  const route = await read("../../routes/api/chat.ts");

  assert.match(auth, /\.select\("ai_mode"\)/);
  assert.match(thread, /aiMode === "normal"/);
  assert.match(sidebar, /aiMode !== "normal"/);
  assert.match(sidebar, /BYO conversations stay out of MIRADGE cloud history/);
  assert.match(route, /if \(threadId && bearer && byoAccess\.kind !== "active"\)/);
  assert.match(route, /if \(bearer && byoAccess\.kind !== "active"\)/);
  assert.match(route, /if \(aiMode !== "byo"\)[\s\S]*?userPreferences =/);
  assert.match(route, /streamMiradgeWithUserKeys\(\[selectedCredential\]/);
  assert.doesNotMatch(route, /streamMiradgeWithUserKeys\(byoAccess\.credentials,/);
});

test("Local Chat stores conversations in the desktop user-data directory and uses local inference", async () => {
  const local = await read("../../../desktop/local-ai.cjs");
  assert.match(local, /app\.getPath\("userData"\)/);
  assert.match(local, /local-chat-history\.json/);
  assert.match(local, /this\.session\.prompt\(prompt/);
  assert.doesNotMatch(local, /fetch\(.*chat|api\/chat/i);
});
