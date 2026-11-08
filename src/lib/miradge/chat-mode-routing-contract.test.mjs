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
  assert.ok(chat.includes('!modeChoiceSeen && !streaming'), "the Chat/Cowork selector must disappear after first-time selection");
  assert.ok(chat.includes('miradge-mode-choice-seen'), "the first-time mode choice must persist across reloads");
  assert.ok(chat.includes('chooseInitialMode("chat")') && chat.includes('chooseInitialMode("cowork")'), "both initial choices must be explicit user actions");
  assert.ok(chat.includes('if (chatMode === "cowork" && imageUrls.length === 0)'), "the agent planner must only run after explicit Cowork selection");
});
