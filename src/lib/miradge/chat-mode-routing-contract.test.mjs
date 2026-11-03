import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("normal chat is the default and Cowork mode is never hidden in existing conversations", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  assert.ok(chat.includes('useState<ChatMode>("chat")'), "every page load must start in normal Chat mode");
  assert.ok(!chat.includes('localStorage.getItem("miradge-mode")'), "a stale Cowork preference must not silently hijack later sessions");
  assert.ok(!chat.includes('localStorage.setItem("miradge-mode", chatMode)'), "Cowork mode must not persist invisibly across sessions");
  assert.ok(chat.includes('setChatMode("chat");\n  }, [threadId]);'), "switching conversations must reset to normal Chat mode");
  assert.ok(chat.includes('{!streaming && (\n            <div className="mb-2 flex items-center rounded-xl'), "the Chat/Cowork selector must remain visible in non-empty conversations");
  assert.ok(chat.includes('if (chatMode === "cowork" && imageUrls.length === 0)'), "the agent planner must only run after explicit Cowork selection");
});
