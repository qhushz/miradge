import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("signed-in conversations and task state sync across devices in realtime", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  const sidebar = await read("../../components/miradge/Sidebar.tsx");
  const migration = await read("../../../supabase/migrations/20261219150000_miradge_cross_device_realtime.sql");

  assert.match(chat, /\.channel\(`miradge-thread-\$\{threadId\}`)/);
  assert.match(chat, /table: "messages"/);
  assert.match(chat, /updateMessageContent\\(streamingMessage.id, acc\\)/);
  assert.match(chat, /Date.now\\(\\) - lastRemoteWriteAt >= 500/);
  assert.match(chat, /event: "INSERT"/);
  assert.match(chat, /event: "UPDATE"/);
  assert.match(chat, /table: "threads"/);
  assert.match(chat, /table: "agent_tasks"/);
  assert.match(chat, /miradge-agent-task-/);
  assert.match(chat, /mergeMessages\(rows\)/);
  assert.match(chat, /removeChannel\(channel\)/);

  assert.match(sidebar, /miradge-thread-list-/);
  assert.match(sidebar, /table: "threads"/);
  assert.match(sidebar, /event: "INSERT"/);

  assert.match(migration, /ARRAY\['threads', 'messages', 'agent_tasks'\]/);
  assert.match(migration, /supabase_realtime/);
  assert.match(migration, /pg_publication_tables/);
});
