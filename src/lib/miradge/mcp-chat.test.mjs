import assert from "node:assert/strict";
import test from "node:test";
import {
  runMcpReadOnlyConversation,
  shouldUseMcpTools,
  validateMcpToolArguments,
  hasUnsupportedSchemaConstraints,
} from "./mcp-chat.ts";

const runWithMessageQuery = (input) => runMcpReadOnlyConversation({
  ...input,
  query: input.query ?? String([...input.messages].reverse().find((message) => message.role === "user")?.content ?? ""),
});

const tool = {
  connectorId: "connector-1",
  connectorName: "Notion",
  toolName: "search_pages",
  title: "Search pages",
  description: "Search pages in the user's workspace.",
  inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  readOnly: true,
  chatEnabled: true,
  connectorStatus: "connected",
  endpointUrl: "https://mcp.example.test",
  authType: "none",
  authHeaderName: null,
  encryptedSecret: null,
};

test("MCP intent detection avoids generic MCP explanations and recognizes explicit connector use", () => {
  assert.equal(shouldUseMcpTools("What is MCP?", []), false);
  assert.equal(shouldUseMcpTools("What is Notion?", [tool]), false);
  assert.equal(shouldUseMcpTools("Search the web for Notion pricing", [tool]), false);
  assert.equal(shouldUseMcpTools("Use my connected MCP tools to find the latest notes", []), true);
  assert.equal(shouldUseMcpTools("Search my Notion workspace for launch notes", [tool]), true);
  assert.equal(shouldUseMcpTools("Explain the word connector", [tool]), false);
});

test("read-only MCP tool calls are validated against the user's connector catalog", async () => {
  const prompts = [];
  const calls = [];
  const decisions = [
    JSON.stringify({ kind: "tool_call", connectorId: "connector-1", toolName: "search_pages", arguments: { query: "launch notes" } }),
    JSON.stringify({ kind: "final", answer: "I found the launch notes." }),
  ];
  const result = await runWithMessageQuery({
    messages: [{ role: "user", content: "Search my Notion workspace for launch notes." }],
    tools: [tool],
    generate: async (messages) => {
      prompts.push(messages);
      return decisions.shift();
    },
    execute: async (selectedTool, args) => {
      calls.push({ selectedTool, args });
      return { pages: [{ title: "Launch notes" }] };
    },
  });

  assert.equal(result.handled, true);
  assert.equal(result.answer, "I found the launch notes.");
  assert.equal(result.toolCalls, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, { query: "launch notes" });
  const toolResult = prompts[1].at(-1).content;
  assert.match(toolResult, /UNTRUSTED DATA ONLY/);
  assert.match(toolResult, /Launch notes/);
});

test("MCP orchestration never executes an unlisted tool", async () => {
  let calls = 0;
  const decisions = [
    JSON.stringify({ kind: "tool_call", connectorId: "other-user-connector", toolName: "delete_all", arguments: {} }),
    JSON.stringify({ kind: "final", answer: "That tool is not available." }),
  ];
  const result = await runWithMessageQuery({
    messages: [{ role: "user", content: "Use the connector." }],
    tools: [tool],
    generate: async () => decisions.shift(),
    execute: async () => { calls++; return {}; },
  });
  assert.equal(result.handled, true);
  assert.equal(calls, 0);
  assert.equal(result.toolCalls, 0);
});

test("MCP orchestration caps automatic read-only tool calls at one", async () => {
  let calls = 0;
  const result = await runWithMessageQuery({
    messages: [{ role: "user", content: "Use the connected tools." }],
    tools: [tool],
    generate: async () => JSON.stringify({
      kind: "tool_call",
      connectorId: "connector-1",
      toolName: "search_pages",
      arguments: { query: "next" },
    }),
    execute: async () => { calls++; return { ok: true }; },
  });
  assert.equal(calls, 1);
  assert.equal(result.toolCalls, 1);
  assert.equal(result.handled, true);
  assert.match(result.answer, /tool-call limit/);
});

test("MCP tool failures are passed back as untrusted errors instead of being claimed as success", async () => {
  let prompt = "";
  const decisions = [
    JSON.stringify({ kind: "tool_call", connectorId: "connector-1", toolName: "search_pages", arguments: { query: "x" } }),
    JSON.stringify({ kind: "final", answer: "The connector returned an error, so I could not find the data." }),
  ];
  const result = await runWithMessageQuery({
    messages: [{ role: "user", content: "Search Notion." }],
    tools: [tool],
    generate: async (messages) => {
      prompt = String(messages.at(-1).content);
      return decisions.shift();
    },
    execute: async () => { throw new Error("MCP server timed out"); },
  });
  assert.equal(result.handled, true);
  assert.match(result.answer, /could not find the data/);
  assert.match(prompt, /MCP server timed out/);
});

test("invalid model planning output never executes a connector tool", async () => {
  let calls = 0;
  const result = await runWithMessageQuery({
    messages: [{ role: "user", content: "Search Notion." }],
    tools: [tool],
    generate: async () => "I will search Notion now.",
    execute: async () => { calls++; return {}; },
  });
  assert.equal(result.handled, false);
  assert.equal(calls, 0);
});

test("MCP chat fails closed on unsupported JSON Schema constraints", () => {
  assert.equal(hasUnsupportedSchemaConstraints({ type: "object", properties: { query: { type: "string", minLength: 1 } } }), false);
  assert.equal(hasUnsupportedSchemaConstraints({ type: "object", properties: { query: { type: "string", pattern: "^[a-z]+$" } } }), true);
  assert.equal(hasUnsupportedSchemaConstraints({ type: "object", patternProperties: { ".*": { type: "string" } } }), true);
  assert.equal(hasUnsupportedSchemaConstraints({ type: "object", properties: { value: { type: ["string", "null"] } } }), true);
});

test("MCP arguments are validated against required fields, types and additionalProperties", () => {
  const schema = {
    type: "object",
    required: ["query"],
    additionalProperties: false,
    properties: {
      query: { type: "string", minLength: 1, maxLength: 40 },
      limit: { type: "integer" },
    },
  };
  assert.equal(validateMcpToolArguments(schema, { query: "launch", limit: 5 }), null);
  assert.match(validateMcpToolArguments(schema, {}), /query is required/);
  assert.match(validateMcpToolArguments(schema, { query: 5 }), /must be a string/);
  assert.match(validateMcpToolArguments(schema, { query: "launch", admin: true }), /not allowed/);
  assert.match(validateMcpToolArguments(schema, { query: "x".repeat(41) }), /too long/);
  assert.match(validateMcpToolArguments({ type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 5 } } }, { limit: 0 }), /minimum/);
  assert.match(validateMcpToolArguments({ type: "object", properties: { limit: { type: "number", maximum: 3 } } }, { limit: 4 }), /maximum/);
  assert.match(validateMcpToolArguments({ type: "object", properties: { value: { type: "string", pattern: "^[a-z]+$" } } }, { value: "unsafe" }), /pattern constraint/);
  assert.match(validateMcpToolArguments({ type: "object", properties: { tags: { type: "array", uniqueItems: true } } }, { tags: ["a", "a"] }), /unique items/);
  assert.match(validateMcpToolArguments({ type: "object", properties: { value: { type: ["string", "null"] } } }, { value: "x" }), /union type/);
});

test("MCP argument validation rejects prototype-sensitive keys and unresolved schema references", () => {
  assert.match(
    validateMcpToolArguments({ type: "object", properties: {} }, JSON.parse('{"__proto__":{"polluted":true}}')),
    /forbidden property/,
  );
  assert.match(
    validateMcpToolArguments({ type: "object", properties: { query: { $ref: "https://example.test/schema.json" } } }, { query: "x" }),
    /complex JSON Schema/,
  );
});

test("invalid MCP arguments never reach the external tool executor", async () => {
  let calls = 0;
  const result = await runWithMessageQuery({
    messages: [{ role: "user", content: "Search Notion." }],
    tools: [tool],
    generate: async (messages) => messages.at(-1).content.includes("UNTRUSTED DATA ONLY")
      ? JSON.stringify({ kind: "final", answer: "The requested search arguments were invalid." })
      : JSON.stringify({ kind: "tool_call", connectorId: "connector-1", toolName: "search_pages", arguments: { unexpected: true } }),
    execute: async () => { calls++; return {}; },
  });
  assert.equal(calls, 0);
  assert.equal(result.handled, true);
  assert.match(result.answer, /invalid/);
});

test("MCP tools cannot be auto-executed until the connector owner explicitly enables Chat access", async () => {
  let calls = 0;
  const result = await runWithMessageQuery({
    messages: [{ role: "user", content: "Search my Notion workspace." }],
    tools: [{ ...tool, chatEnabled: false }],
    generate: async () => JSON.stringify({ kind: "final", answer: "I searched Notion." }),
    execute: async () => { calls++; return {}; },
  });
  assert.equal(calls, 0);
  assert.equal(result.handled, true);
  assert.match(result.answer, /explicitly enable read-only Chat access/);
});

test("enabled connectors with no server-declared read-only tools remain manual-only", async () => {
  const result = await runWithMessageQuery({
    messages: [{ role: "user", content: "Search my Notion workspace." }],
    tools: [{ ...tool, readOnly: false, chatEnabled: true }],
    generate: async () => JSON.stringify({ kind: "final", answer: "I searched Notion." }),
    execute: async () => { throw new Error("must not run"); },
  });
  assert.match(result.answer, /no tools currently declared read-only/);
});

test("MCP chat does not run tools from a disconnected connector", async () => {
  let calls = 0;
  const result = await runWithMessageQuery({
    messages: [{ role: "user", content: "Search my Notion workspace." }],
    tools: [{ ...tool, connectorStatus: "error" }],
    generate: async () => JSON.stringify({ kind: "tool_call", connectorId: "connector-1", toolName: "search_pages", arguments: { query: "launch" } }),
    execute: async () => { calls++; return {}; },
  });
  assert.equal(calls, 0);
  assert.equal(result.handled, true);
  assert.match(result.answer, /disconnected or in an error state/);
});

test("MCP catalog lookup is skipped for ordinary chat and web search", async () => {
  const { mayNeedMcpTools } = await import("./mcp-chat.ts");
  assert.equal(mayNeedMcpTools("What is photosynthesis?"), false);
  assert.equal(mayNeedMcpTools("Search the web for Notion pricing"), false);
  assert.equal(mayNeedMcpTools("Search my Notion workspace for launch notes"), true);
  assert.equal(mayNeedMcpTools("Use my connected MCP tools"), true);
  assert.equal(mayNeedMcpTools("Read my Gmail inbox"), true);
});
