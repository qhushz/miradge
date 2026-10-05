import { createHash, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { Client, StreamableHTTPClientTransport, SSEClientTransport } from "@modelcontextprotocol/client";

type McpAuth = { type: "none" | "bearer"; secret?: string | null };

export type McpTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
};

export type McpConnection = {
  id: string;
  name: string;
  endpointUrl: string;
  authType: "none" | "bearer";
  status: "connected" | "disconnected" | "error";
  serverInfo: Record<string, unknown>;
  tools: McpTool[];
  lastError?: string | null;
  lastCheckedAt?: string | null;
};

function encryptionKey(): Buffer {
  const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("server secret not configured");
  return createHash("sha256").update(secret + ":miradge-mcp-connector").digest();
}

function seal(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

function open(value: string): string {
  const [iv, tag, encrypted] = value.split(".");
  if (!iv || !tag || !encrypted) throw new Error("invalid connector secret");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

export function validateMcpUrl(value: string): string {
  const url = new URL(value.trim());
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("MCP endpoint must use HTTP or HTTPS.");
  if (url.username || url.password) throw new Error("MCP endpoint must not contain embedded credentials.");

  const host = url.hostname.toLowerCase();
  const normalized = host.replace(/^\[|\]$/g, "");
  const ipVersion = isIP(normalized);
  const blockedHostnames = new Set([
    "localhost",
    "localhost.localdomain",
    "metadata.google.internal",
    "instance-data.ec2.internal",
    "host.docker.internal",
  ]);
  if (blockedHostnames.has(host)) throw new Error("This MCP endpoint is not allowed.");

  if (ipVersion === 4) {
    const octets = normalized.split(".").map(Number);
    const privateIp =
      octets[0] === 10 ||
      (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168) ||
      (octets[0] === 169 && octets[1] === 254) ||
      octets[0] === 127 ||
      octets[0] === 0;
    if (privateIp) throw new Error("Private or link-local MCP endpoints are blocked.");
  }

  if (ipVersion === 6 && (normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe80:"))) {
    throw new Error("Private or link-local MCP endpoints are blocked.");
  }

  if (url.port && !["80", "443"].includes(url.port)) {
    throw new Error("MCP endpoints must use ports 80 or 443.");
  }

  url.hash = "";
  return url.toString();
}

export async function connectMcp(endpointUrl: string, auth: McpAuth) {
  const url = new URL(validateMcpUrl(endpointUrl));
  const headers: Record<string, string> = {};
  if (auth.type === "bearer" && auth.secret) {
    headers.Authorization = "Bearer " + auth.secret;
  }

  const makeClient = async (legacy = false) => {
    const client = new Client({ name: "MIRADGE", version: "1.0.0" });
    const transport = legacy
      ? new SSEClientTransport(url, { requestInit: { headers } })
      : new StreamableHTTPClientTransport(url, { requestInit: { headers } });
    await client.connect(transport);
    return client;
  };

  try {
    return await makeClient(false);
  } catch (modernError) {
    try {
      return await makeClient(true);
    } catch {
      throw modernError;
    }
  }
}

export async function inspectMcp(
  endpointUrl: string,
  auth: McpAuth,
): Promise<{ serverInfo: Record<string, unknown>; tools: McpTool[] }> {
  const client = await connectMcp(endpointUrl, auth);
  try {
    const info = (client as any).getServerVersion?.() ?? {};
    const result = await (client as any).listTools();
    const tools = Array.isArray(result?.tools)
      ? result.tools.map((tool: any) => ({
          name: String(tool.name ?? ""),
          title: typeof tool.title === "string" ? tool.title : undefined,
          description: typeof tool.description === "string" ? tool.description.slice(0, 4000) : undefined,
          inputSchema: tool.inputSchema,
        })).filter((tool: McpTool) => Boolean(tool.name)).slice(0, 200)
      : [];
    return {
      serverInfo: info && typeof info === "object" ? info : {},
      tools,
    };
  } finally {
    await (client as any).close?.();
  }
}

export async function callMcpTool(
  endpointUrl: string,
  auth: McpAuth,
  toolName: string,
  argumentsValue: Record<string, unknown> = {},
) {
  if (!/^[a-zA-Z0-9._:-]{1,200}$/.test(toolName)) throw new Error("Invalid MCP tool name.");

  const client = await connectMcp(endpointUrl, auth);
  try {
    const result = await (client as any).callTool({
      name: toolName,
      arguments: argumentsValue,
    });
    return result;
  } finally {
    await (client as any).close?.();
  }
}

export function encryptMcpSecret(secret: string): string {
  return seal(secret);
}

export function decryptMcpSecret(value: string): string {
  return open(value);
}
