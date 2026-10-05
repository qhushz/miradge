import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

type McpAuth = { type: "none" | "bearer"; secret?: string | null };

export type McpTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
};

type RpcEnvelope = {
  result?: any;
  error?: { code?: number; message?: string };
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
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}

function open(value: string): string {
  const [iv, tag, encrypted] = value.split(".");
  if (!iv || !tag || !encrypted) throw new Error("invalid connector secret");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, "base64url")), decipher.final()]).toString("utf8");
}

export function encryptMcpSecret(secret: string): string {
  return seal(secret);
}

export function decryptMcpSecret(value: string): string {
  return open(value);
}

export function validateMcpUrl(value: string): string {
  const url = new URL(value.trim());
  if (!["https:", "http:"].includes(url.protocol)) throw new Error("MCP endpoint must use HTTP or HTTPS.");
  if (url.username || url.password) throw new Error("MCP endpoint must not contain embedded credentials.");

  const host = url.hostname.toLowerCase();
  const ipHost = host.replace(/^\[|\]$/g, "");
  const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(ipHost);
  const ipv6 = ipHost.includes(":");
  const blocked = new Set([
    "localhost",
    "localhost.localdomain",
    "metadata.google.internal",
    "instance-data.ec2.internal",
    "host.docker.internal",
  ]);
  if (blocked.has(host)) throw new Error("This MCP endpoint is not allowed.");

  if (ipv4) {
    const o = ipHost.split(".").map(Number);
    if (
      o[0] === 0 || o[0] === 10 || o[0] === 127 ||
      (o[0] === 172 && o[1] >= 16 && o[1] <= 31) ||
      (o[0] === 192 && o[1] === 168) ||
      (o[0] === 169 && o[1] === 254)
    ) {
      throw new Error("Private or link-local MCP endpoints are blocked.");
    }
  }

  if (ipv6 && (
    ipHost === "::1" ||
    /^f[cd]/i.test(ipHost) ||
    /^fe80:/i.test(ipHost)
  )) {
    throw new Error("Private or link-local MCP endpoints are blocked.");
  }

  if (url.port && !["80", "443"].includes(url.port)) {
    throw new Error("MCP endpoints must use ports 80 or 443.");
  }

  url.hash = "";
  return url.toString();
}

function rpcHeaders(auth: McpAuth, sessionId?: string, protocolVersion?: string): Headers {
  const headers = new Headers();
  headers.set("Content-Type", "application/json");
  headers.set("Accept", "application/json, text/event-stream");
  if (auth.type === "bearer" && auth.secret) headers.set("Authorization", "Bearer " + auth.secret);
  if (sessionId) headers.set("Mcp-Session-Id", sessionId);
  if (protocolVersion) headers.set("Mcp-Protocol-Version", protocolVersion);
  return headers;
}

async function parseRpcResponse(response: Response): Promise<RpcEnvelope> {
  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();
  if (!response.ok) throw new Error("MCP server returned HTTP " + response.status);

  if (contentType.includes("text/event-stream")) {
    const dataLines = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    const last = dataLines[dataLines.length - 1];
    if (!last) throw new Error("MCP server returned an empty event stream.");
    return JSON.parse(last) as RpcEnvelope;
  }

  return JSON.parse(text) as RpcEnvelope;
}

async function rpc(
  url: string,
  auth: McpAuth,
  body: Record<string, unknown>,
  sessionId?: string,
  protocolVersion?: string,
): Promise<{ envelope: RpcEnvelope; sessionId?: string }> {
  const response = await fetch(url, {
    method: "POST",
    headers: rpcHeaders(auth, sessionId, protocolVersion),
    body: JSON.stringify(body),
    redirect: "manual",
  });

  return {
    envelope: await parseRpcResponse(response),
    sessionId: response.headers.get("mcp-session-id") ?? sessionId,
  };
}

function throwRpc(envelope: RpcEnvelope) {
  if (envelope.error) throw new Error(envelope.error.message || "MCP request failed.");
}

export async function inspectMcp(
  endpointUrl: string,
  auth: McpAuth,
): Promise<{ serverInfo: Record<string, unknown>; tools: McpTool[] }> {
  const endpoint = validateMcpUrl(endpointUrl);
  const protocolVersion = "2026-07-28";

  const initialized = await rpc(
    endpoint,
    auth,
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion,
        capabilities: {},
        clientInfo: { name: "MIRADGE", version: "1.0.0" },
      },
    },
  );

  throwRpc(initialized.envelope);
  const sessionId = initialized.sessionId;
  const result = initialized.envelope.result ?? {};
  const serverInfo =
    result.serverInfo && typeof result.serverInfo === "object"
      ? result.serverInfo
      : {};

  const initializedNotification = {
    jsonrpc: "2.0",
    method: "notifications/initialized",
    params: {},
  };

  await fetch(endpoint, {
    method: "POST",
    headers: rpcHeaders(auth, sessionId, protocolVersion),
    body: JSON.stringify(initializedNotification),
  }).catch(() => {});

  const listed = await rpc(
    endpoint,
    auth,
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    },
    sessionId,
    protocolVersion,
  );

  throwRpc(listed.envelope);

  const tools = Array.isArray(listed.envelope.result?.tools)
    ? listed.envelope.result.tools
        .map((tool: any) => ({
          name: String(tool.name ?? ""),
          title: typeof tool.title === "string" ? tool.title : undefined,
          description: typeof tool.description === "string" ? tool.description.slice(0, 4000) : undefined,
          inputSchema: tool.inputSchema,
        }))
        .filter((tool: McpTool) => Boolean(tool.name))
        .slice(0, 200)
    : [];

  return { serverInfo: serverInfo as Record<string, unknown>, tools };
}

export async function callMcpTool(
  endpointUrl: string,
  auth: McpAuth,
  toolName: string,
  argumentsValue: Record<string, unknown> = {},
) {
  const endpoint = validateMcpUrl(endpointUrl);
  if (!/^[a-zA-Z0-9._:-]{1,200}$/.test(toolName)) throw new Error("Invalid MCP tool name.");

  const protocolVersion = "2026-07-28";
  const initialized = await rpc(
    endpoint,
    auth,
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion,
        capabilities: {},
        clientInfo: { name: "MIRADGE", version: "1.0.0" },
      },
    },
  );
  throwRpc(initialized.envelope);

  if (!initialized.sessionId) throw new Error("MCP server did not return a session id.");

  await fetch(endpoint, {
    method: "POST",
    headers: rpcHeaders(auth, initialized.sessionId, protocolVersion),
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }),
  });

  const called = await rpc(
    endpoint,
    auth,
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: toolName, arguments: argumentsValue },
    },
    initialized.sessionId,
    protocolVersion,
  );
  throwRpc(called.envelope);
  return called.envelope.result ?? {};
}
