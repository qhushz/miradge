import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("MCP routes and implementations are absent from the active product", async () => {
  for (const path of [
    "../../routes/api/mcp.ts",
    "../../routes/connectors.tsx",
    "./mcp.server.ts",
    "./mcp-chat.server.ts",
    "./mcp-chat.ts",
  ]) {
    await assert.rejects(read(path), { code: "ENOENT" }, path + " must be removed");
  }
  const chat = await read("../../routes/api/chat.ts");
  const sidebar = await read("../../components/miradge/Sidebar.tsx");
  const plan = await read("../../routes/api/agent/plan.ts");
  const desktop = await read("../../../agent/src/index.ts");
  const account = await read("../../routes/api/account.ts");
  const types = await read("../../integrations/supabase/types.ts");
  const intent = await read("./agent-intent.ts");
  const settings = await read("../../routes/settings.tsx");
  assert.doesNotMatch(chat, /mcp/i, "chat must not load or execute MCP tools");
  assert.doesNotMatch(sidebar, /connectors|connected tools|mcp/i, "MCP navigation must be absent");
  assert.doesNotMatch(plan, /mcp|connector/i, "agent planner must not fetch connector context or plan connector actions");
  assert.doesNotMatch(desktop, /mcp|connector/i, "desktop runtime must not call a connector API");
  assert.doesNotMatch(account, /mcp_connections/i, "account deletion must not reference retired connector storage");
  assert.doesNotMatch(types, /mcp_connections/i, "generated database types must not expose the retired table");
  assert.doesNotMatch(intent, /mcp_call/i, "retired connector actions must not remain in agent approval routing");
  assert.doesNotMatch(settings, /\/connectors|connected apps/i, "settings must not link to the removed connector page");
});

test("MCP storage retirement migration drops connector credentials and catalogs", async () => {
  const migration = await read("../../../supabase/migrations/20261106125644_remove_mcp_connectors.sql");
  assert.match(migration, /drop table if exists public\.mcp_connections cascade/i);
});
