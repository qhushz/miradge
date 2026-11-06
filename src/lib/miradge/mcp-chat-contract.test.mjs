import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("authenticated chat can invoke only owner-enabled MCP tools declared read-only by the server", async () => {
  const chat = await read("../../routes/api/chat.ts");
  const pure = await read("./mcp-chat.ts");
  const server = await read("./mcp-chat.server.ts");
  const mcp = await read("./mcp.server.ts");
  const api = await read("../../routes/api/mcp.ts");
  const ui = await read("../../routes/connectors.tsx");
  const migration = await read("../../../supabase/migrations/20261105100000_mcp_chat_access_opt_in.sql");

  assert.ok(chat.includes("authenticatedUserId = authData.user.id"));
  assert.ok(chat.includes("loadUserMcpReadOnlyTools(authenticatedUserId)"));
  assert.ok(chat.includes("if (shouldUseMcpTools(query, mcpTools ?? []))"));
  assert.ok(chat.includes("query,\n              messages: full"), "the user's query must be passed to the MCP planner");
  assert.ok(chat.includes("execute: executeUserMcpReadOnlyTool"));
  assert.ok(chat.includes('code: "MCP_PLANNING_FAILED"'), "invalid planner output must fail closed instead of falling back to a hallucinated normal answer");
  assert.ok(chat.includes("streamMiradgeWithUserKeys(byoAccess.credentials, messages, effort)"), "BYO tool planning must use only the user's saved BYO credentials");
  assert.ok(chat.includes("streamMiradge(messages, effort, { maxTokens: 2048 })"), "Normal tool planning must use the Normal provider driver");
  assert.ok(server.includes("readOnly: annotations.readOnlyHint === true && annotations.destructiveHint !== true"));
  assert.ok(server.includes('chatEnabled: connector.status === "connected" && connector.chat_read_only_enabled === true'));
  assert.ok(pure.includes("tool.chatEnabled && tool.readOnly"), "both owner opt-in and the server's current read-only hint are required");
  assert.ok(api.includes('action === "set_chat_access"'));
  assert.ok(api.includes("chat_read_only_enabled: enabled"));
  assert.ok(ui.includes("Enable read-only Chat"));
  assert.ok(ui.includes("untrusted hint, not a guarantee"));
  assert.ok(migration.includes("chat_read_only_enabled boolean NOT NULL DEFAULT false"), "Chat access must default off for existing and new connectors");
  assert.ok(mcp.includes("registered?.annotations?.destructiveHint === true"), "the live MCP server must still mark the tool read-only at execution time");
  assert.ok(!api.includes("console.error(\"[MIRADGE MCP"), "remote MCP errors must not be logged with untrusted server messages");
  assert.ok(mcp.includes("JSON.stringify(registered?.inputSchema) !== JSON.stringify(options.expectedInputSchema)"), "the live tool schema must still match the version the user enabled");
});

test("MCP connector secrets and endpoint URLs are never added to the model tool catalog", async () => {
  const pure = await read("./mcp-chat.ts");
  const server = await read("./mcp-chat.server.ts");
  assert.ok(pure.includes("connectorId: tool.connectorId"));
  assert.ok(pure.includes("inputSchema: tool.inputSchema"));
  assert.ok(server.includes("encryptedSecret: typeof connector.auth_secret_encrypted"));
  assert.ok(!pure.includes("endpointUrl: tool.endpointUrl"));
  assert.ok(!pure.includes("encryptedSecret: tool.encryptedSecret"));
});
