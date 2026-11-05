import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("authenticated chat can invoke only explicitly read-only MCP tools", async () => {
  const chat = await read("../../routes/api/chat.ts");
  const server = await read("./mcp-chat.server.ts");
  const mcp = await read("./mcp.server.ts");

  assert.ok(chat.includes("authenticatedUserId = authData.user.id"));
  assert.ok(chat.includes("loadUserMcpReadOnlyTools(authenticatedUserId)"));
  assert.ok(chat.includes("if (shouldUseMcpTools(query, mcpTools ?? []))"));
  assert.ok(chat.includes("execute: executeUserMcpReadOnlyTool"));
  assert.ok(chat.includes('code: "MCP_PLANNING_FAILED"'), "invalid planner output must fail closed instead of falling back to a hallucinated normal answer");
  assert.ok(chat.includes("streamMiradgeWithUserKeys(byoAccess.credentials, messages, effort)"), "BYO tool planning must use only the user's saved BYO credentials");
  assert.ok(chat.includes("streamMiradge(messages, effort, { maxTokens: 2048 })"), "Normal tool planning must use the Normal provider driver");
  assert.ok(server.includes("annotations.readOnlyHint !== true"), "unannotated and write-capable tools must not enter the automatic catalog");
  assert.ok(mcp.includes("options.requireReadOnly && registered?.annotations?.readOnlyHint !== true"), "the live MCP server must still mark the tool read-only at execution time");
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
