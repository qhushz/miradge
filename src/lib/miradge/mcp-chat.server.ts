import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { callMcpTool, decryptMcpSecret } from "@/lib/miradge/mcp.server";
import {
  runMcpReadOnlyConversation,
  hasUnsupportedSchemaConstraints,
  type McpChatMessage,
  type UserMcpTool,
} from "@/lib/miradge/mcp-chat";

const MAX_TOOLS = 20;
const MAX_SCHEMA_CHARS = 4_000;
const MAX_CATALOG_CHARS = 24_000;
const SAFE_SCHEMA_KEYS = new Set([
  "type", "title", "description", "properties", "required", "items", "enum", "uniqueItems",
  "additionalProperties", "minLength", "maxLength", "minimum", "maximum",
  "minItems", "maxItems", "minProperties", "maxProperties", "format", "pattern",
]);

function sanitizeSchema(value: unknown, depth = 0): unknown {
  if (depth > 8) return undefined;
  if (Array.isArray(value)) return value.slice(0, 30).map((item) => sanitizeSchema(item, depth + 1));
  if (!value || typeof value !== "object") {
    return typeof value === "string" ? value.slice(0, 500) : value;
  }
  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (!SAFE_SCHEMA_KEYS.has(key)) continue;
    if (key === "properties" && child && typeof child === "object" && !Array.isArray(child)) {
      const properties: Record<string, unknown> = {};
      for (const [propertyName, propertySchema] of Object.entries(child).slice(0, 40)) {
        properties[propertyName.slice(0, 120)] = sanitizeSchema(propertySchema, depth + 1);
      }
      output.properties = properties;
    } else if (key === "description" || key === "title") {
      output[key] = typeof child === "string" ? child.slice(0, 500) : undefined;
    } else {
      output[key] = sanitizeSchema(child, depth + 1);
    }
  }
  return output;
}

export { shouldUseMcpTools, runMcpReadOnlyConversation } from "@/lib/miradge/mcp-chat";
export type { UserMcpTool } from "@/lib/miradge/mcp-chat";

export async function loadUserMcpReadOnlyTools(userId: string): Promise<UserMcpTool[]> {
  const db = supabaseAdmin as any;
  const { data, error } = await db
    .from("mcp_connections")
    .select("id,name,endpoint_url,auth_type,auth_header_name,auth_secret_encrypted,tools,chat_read_only_enabled,status")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(10);

  if (error) throw new Error("Could not load your connected MCP tools.");

  const output: UserMcpTool[] = [];
  let catalogChars = 0;
  for (const connector of data ?? []) {
    if (typeof connector.id !== "string" || typeof connector.endpoint_url !== "string") continue;
    const outputStart = output.length;
    const storedTools = Array.isArray(connector.tools) ? connector.tools : [];
    for (const tool of storedTools) {
      if (!tool || typeof tool !== "object" || Array.isArray(tool) || typeof tool.name !== "string") continue;
      const annotations = tool.annotations && typeof tool.annotations === "object" && !Array.isArray(tool.annotations)
        ? tool.annotations
        : {};
      const schema = tool.inputSchema;
      if (!schema || typeof schema !== "object" || Array.isArray(schema) || schema.type !== "object") continue;
      if (hasUnsupportedSchemaConstraints(schema)) continue;
      const safeSchema = sanitizeSchema(schema);
      let schemaText = "";
      try { schemaText = JSON.stringify(safeSchema); } catch { continue; }
      if (schemaText.length > MAX_SCHEMA_CHARS) continue;
      const entryChars = JSON.stringify({
        connectorName: connector.name,
        toolName: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: safeSchema,
      }).length;
      if (catalogChars + entryChars > MAX_CATALOG_CHARS) continue;
      catalogChars += entryChars;

      output.push({
        connectorId: connector.id,
        connectorName: String(connector.name ?? "MCP connector").slice(0, 120),
        toolName: tool.name.slice(0, 200),
        title: typeof tool.title === "string" ? tool.title.slice(0, 200) : tool.name.slice(0, 200),
        description: typeof tool.description === "string" ? tool.description.slice(0, 1200) : "",
        inputSchema: safeSchema,
        readOnly: annotations.readOnlyHint === true && annotations.destructiveHint !== true,
        chatEnabled: connector.status === "connected" && connector.chat_read_only_enabled === true,
        connectorStatus: String(connector.status ?? "disconnected"),
        endpointUrl: connector.endpoint_url,
        authType: connector.auth_type === "bearer" || connector.auth_type === "header" ? connector.auth_type : "none",
        authHeaderName: typeof connector.auth_header_name === "string" ? connector.auth_header_name : null,
        encryptedSecret: typeof connector.auth_secret_encrypted === "string" ? connector.auth_secret_encrypted : null,
      });
      if (output.length >= MAX_TOOLS) return output;
    }
    if (output.length === outputStart) {
      output.push({
        connectorId: connector.id,
        connectorName: String(connector.name ?? "MCP connector").slice(0, 120),
        toolName: "",
        title: String(connector.name ?? "MCP connector").slice(0, 120),
        description: "",
        inputSchema: {},
        readOnly: false,
        chatEnabled: connector.status === "connected" && connector.chat_read_only_enabled === true,
        connectorStatus: String(connector.status ?? "disconnected"),
        endpointUrl: connector.endpoint_url,
        authType: connector.auth_type === "bearer" || connector.auth_type === "header" ? connector.auth_type : "none",
        authHeaderName: typeof connector.auth_header_name === "string" ? connector.auth_header_name : null,
        encryptedSecret: typeof connector.auth_secret_encrypted === "string" ? connector.auth_secret_encrypted : null,
      });
    }
  }
  return output;
}

export async function executeUserMcpReadOnlyTool(
  tool: UserMcpTool,
  args: Record<string, unknown>,
): Promise<unknown> {
  if (!tool.chatEnabled || !tool.readOnly) throw new Error("This MCP tool has not been explicitly enabled for Chat read-only access.");
  const secret = tool.encryptedSecret ? await decryptMcpSecret(tool.encryptedSecret) : undefined;
  return callMcpTool(
    tool.endpointUrl,
    { type: tool.authType, secret, headerName: tool.authHeaderName ?? undefined },
    tool.toolName,
    args,
    { requireReadOnly: true, expectedInputSchema: tool.inputSchema },
  );
}

export async function runUserMcpReadOnlyConversation(input: {
  userId: string;
  query: string;
  messages: McpChatMessage[];
  generate: (messages: McpChatMessage[]) => Promise<string>;
}): Promise<{ handled: boolean; answer?: string; toolCalls: number }> {
  const tools = await loadUserMcpReadOnlyTools(input.userId);
  return runMcpReadOnlyConversation({
    query: input.query,
    messages: input.messages,
    tools,
    generate: input.generate,
    execute: executeUserMcpReadOnlyTool,
  });
}
