import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

type McpAuth = {
  type: "none" | "bearer" | "header";
  secret?: string | null;
  headerName?: string | null;
};

export type McpTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
};

type RpcResponse = {
  payload: any;
  sessionId?: string;
};

const PROTOCOL_VERSIONS = ["2026-07-28", "2025-06-18", "2025-03-26"];

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function encryptionSecrets(): string[] {
  return [...new Set([
    process.env.SUPABASE_SECRET_KEY_2,
    process.env.SUPABASE_SERVICE_ROLE_KEY_2,
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  ].filter((value): value is string => Boolean(value)))];
}

async function encryptionKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret + ":miradge:mcp:v1"),
  );
  return crypto.subtle.importKey(
    "raw",
    digest,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptMcpSecret(value: string): Promise<string> {
  const secret = encryptionSecrets()[0];
  if (!secret) throw new Error("MIRADGE encryption secret is not configured.");
  const key = await encryptionKey(secret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(value),
  );
  return toBase64Url(iv) + "." + toBase64Url(new Uint8Array(encrypted));
}

export async function decryptMcpSecret(value: string): Promise<string> {
  const [ivPart, cipherPart] = value.split(".");
  if (!ivPart || !cipherPart) throw new Error("Invalid connector secret.");
  const secrets = encryptionSecrets();
  if (!secrets.length) throw new Error("MIRADGE encryption secret is not configured.");

  // New deployments prefer the active (_2) Supabase key. Existing MCP
  // credentials may still be encrypted with the legacy unsuffixed key, so
  // attempt each configured key before asking the user to reconnect.
  const iv = fromBase64Url(ivPart);
  const cipher = fromBase64Url(cipherPart);
  for (const secret of secrets) {
    try {
      const key = await encryptionKey(secret);
      const ivBuffer = Uint8Array.from(iv).buffer as ArrayBuffer;
      const cipherBuffer = Uint8Array.from(cipher).buffer as ArrayBuffer;
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: ivBuffer }, key, cipherBuffer);
      return new TextDecoder().decode(plain);
    } catch {
      // A different configured key may have encrypted this existing connector.
    }
  }
  throw new Error("MCP connector secret could not be decrypted with configured Supabase keys. Reconnect the MCP server to save its credentials with the current key.");
}

function isPrivateIpv4(host: string): boolean {
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) return false;
  const parts = host.split(".").map(Number);
  if (parts.some((part) => part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168) && (b !== 0 || parts[2] === 0 || parts[2] === 2)) ||
    (a === 192 && b === 88 && parts[2] === 99) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && parts[2] === 100))) ||
    (a === 203 && b === 0 && parts[2] === 113) ||
    a >= 224
  );
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (
    host === "localhost" ||
    host === "localhost.localdomain" ||
    host === "metadata.google.internal" ||
    host === "metadata.google" ||
    host === "instance-data.ec2.internal" ||
    host === "host.docker.internal" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  const ip = host.replace(/^\[|\]$/g, "");
  if (isPrivateIpv4(ip)) return true;

  // IPv4-mapped IPv6 addresses can otherwise smuggle a private IPv4 target.
  const mappedIpv4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip)?.[1];
  if (mappedIpv4 && isPrivateIpv4(mappedIpv4)) return true;

  if (
    ip.startsWith("::") ||
    /^64:ff9b:/i.test(ip) ||
    /^2002:/i.test(ip) ||
    /^2001:0:/i.test(ip) ||
    /^f[cd][0-9a-f]{2}:/i.test(ip) ||
    /^fe[89ab][0-9a-f]:/i.test(ip) ||
    /^fec[0-9a-f]:/i.test(ip) ||
    /^ff[0-9a-f]{2}:/i.test(ip) ||
    /^2001:db8:/i.test(ip) ||
    /^127\./.test(ip)
  ) {
    return true;
  }
  return false;
}

type ResolvedMcpAddress = { address: string; family: number };
type McpDnsResolver = (hostname: string) => Promise<ResolvedMcpAddress[]>;

export async function resolvePublicMcpAddress(
  hostname: string,
  resolver: McpDnsResolver = async (host) => dnsLookup(host, { all: true, verbatim: true }),
): Promise<ResolvedMcpAddress> {
  const normalized = hostname.replace(/^\\[|\\]$/g, "");
  const literalFamily = isIP(normalized);
  const addresses = literalFamily
    ? [{ address: normalized, family: literalFamily }]
    : await resolver(normalized);

  if (!addresses.length || addresses.some(({ address, family }) =>
    !isIP(address) || (family !== 4 && family !== 6) || isPrivateHost(address)
  )) {
    throw new Error("MCP endpoint resolves to a private, local, or non-public network address.");
  }
  return addresses[0];
}

const MAX_MCP_RESPONSE_BYTES = 2_000_000;

async function secureMcpFetch(endpoint: string, init: RequestInit, testTransport?: typeof fetch): Promise<Response> {
  // Tests inject their transport explicitly; production always uses DNS-pinned HTTPS.
  if (testTransport) return testTransport(endpoint, init);

  const url = new URL(endpoint);
  if (url.protocol !== "https:") throw new Error("MCP endpoints must use HTTPS.");
  const hostname = url.hostname.replace(/^\\[|\\]$/g, "");
  const resolved = await resolvePublicMcpAddress(hostname);
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  headers["accept-encoding"] ??= "identity";
  const requestBody = typeof init.body === "string" ? init.body : undefined;
  if (requestBody !== undefined && headers["content-length"] === undefined) {
    headers["content-length"] = String(Buffer.byteLength(requestBody));
  }

  return new Promise<Response>((resolve, reject) => {
    const options: any = {
      protocol: "https:",
      hostname,
      port: url.port ? Number(url.port) : 443,
      path: url.pathname + url.search,
      method: init.method ?? "GET",
      headers,
      agent: false,
      signal: init.signal ?? undefined,
      servername: isIP(hostname) ? undefined : hostname,
      // Pin the socket to the already-validated address to prevent DNS rebinding.
      lookup: (_host: string, lookupOptions: any, callback: (...args: any[]) => void) => {
        if (lookupOptions?.all) callback(null, [resolved]);
        else callback(null, resolved.address, resolved.family);
      },
    };

    const request = httpsRequest(options, (response) => {
      const declaredLength = Number(response.headers["content-length"] ?? 0);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_MCP_RESPONSE_BYTES) {
        request.destroy(new Error("MCP server response exceeded the 2 MB safety limit."));
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      response.on("data", (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += bytes.length;
        if (totalBytes > MAX_MCP_RESPONSE_BYTES) {
          request.destroy(new Error("MCP server response exceeded the 2 MB safety limit."));
          return;
        }
        chunks.push(bytes);
      });
      response.on("end", () => {
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          if (value === undefined) continue;
          if (Array.isArray(value)) {
            for (const item of value) responseHeaders.append(name, item);
          } else {
            responseHeaders.set(name, value);
          }
        }
        resolve(new Response(Buffer.concat(chunks), {
          status: response.statusCode ?? 502,
          headers: responseHeaders,
        }));
      });
      response.on("error", reject);
      response.on("aborted", () => reject(new Error("MCP server closed the response before it completed.")));
    });

    request.setTimeout(12_000, () => request.destroy(new Error("MCP server request timed out.")));
    request.on("error", reject);
    if (requestBody !== undefined) request.write(requestBody);
    request.end();
  });
}

export function validateMcpUrl(raw: string): string {
  const url = new URL(raw.trim());
  if (url.protocol !== "https:") {
    throw new Error("MCP endpoints must use HTTPS.");
  }
  if (url.username || url.password) {
    throw new Error("MCP endpoints cannot contain embedded credentials.");
  }
  if (isPrivateHost(url.hostname)) {
    throw new Error("Private or local MCP endpoints are blocked.");
  }
  url.hash = "";
  return url.toString();
}

function requestHeaders(
  auth: McpAuth,
  sessionId?: string,
  version?: string,
  method?: string,
  name?: string,
) {
  const modern = version === "2026-07-28";
  const headers = new Headers({
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    ...(version ? { "MCP-Protocol-Version": version } : {}),
  });

  if (modern && method) headers.set("Mcp-Method", method);
  if (modern && name) headers.set("Mcp-Name", name);

  if (auth.type === "bearer" && auth.secret) {
    headers.set("Authorization", "Bearer " + auth.secret);
  } else if (auth.type === "header" && auth.secret && auth.headerName) {
    if (!/^(?:x-[A-Za-z0-9-]{1,77}|api-key)$/i.test(auth.headerName)) {
      throw new Error("Invalid MCP authentication header.");
    }
    headers.set(auth.headerName, auth.secret);
  }

  if (!modern && sessionId) headers.set("Mcp-Session-Id", sessionId);
  return headers;
}

function modernRequestBody(body: Record<string, unknown>): Record<string, unknown> {
  const params =
    body.params && typeof body.params === "object" && !Array.isArray(body.params)
      ? (body.params as Record<string, unknown>)
      : {};

  return {
    ...body,
    params: {
      ...params,
      _meta: {
        ...(params._meta && typeof params._meta === "object" && !Array.isArray(params._meta)
          ? (params._meta as Record<string, unknown>)
          : {}),
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
  };
}

async function parseRpcResponse(response: Response): Promise<any> {
  if (response.status === 202 || response.status === 204) return {};
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_MCP_RESPONSE_BYTES) {
    throw new Error("MCP server response exceeded the 2 MB safety limit.");
  }
  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_MCP_RESPONSE_BYTES) {
    throw new Error("MCP server response exceeded the 2 MB safety limit.");
  }
  if (!text.trim()) return {};
  if (contentType.includes("text/event-stream")) {
    const candidates = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    const last = candidates[candidates.length - 1];
    if (!last) throw new Error("MCP server returned an empty event stream.");
    return JSON.parse(last);
  }
  return JSON.parse(text);
}

async function rpc(
  endpoint: string,
  auth: McpAuth,
  requestBody: Record<string, unknown>,
  sessionId?: string,
  version?: string,
  testTransport?: typeof fetch,
): Promise<RpcResponse> {
  const modern = version === "2026-07-28";
  const method = typeof requestBody.method === "string" ? requestBody.method : undefined;
  const params =
    requestBody.params &&
    typeof requestBody.params === "object" &&
    !Array.isArray(requestBody.params)
      ? (requestBody.params as Record<string, unknown>)
      : {};
  const name =
    method && typeof params.name === "string"
      ? params.name
      : undefined;

  const body = modern ? modernRequestBody(requestBody) : requestBody;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await secureMcpFetch(endpoint, {
      method: "POST",
      headers: requestHeaders(auth, sessionId, version, method, name),
      body: JSON.stringify(body),
      redirect: "manual",
      cache: "no-store",
      signal: controller.signal,
    }, testTransport);

    if (response.status >= 300 && response.status < 400) {
      throw new Error("MCP redirects are not accepted.");
    }
    if (!response.ok) {
      throw new Error("MCP server returned HTTP " + response.status + ".");
    }

    const payload = await parseRpcResponse(response);
    if (payload?.error) {
      throw new Error("MCP server returned a protocol error.");
    }

    return {
      payload,
      sessionId: response.headers.get("mcp-session-id") ?? sessionId,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function discoverModern(endpoint: string, auth: McpAuth, testTransport?: typeof fetch): Promise<{
  version: "2026-07-28";
  serverInfo: Record<string, unknown>;
}> {
  const body = {
    jsonrpc: "2.0",
    id: 1,
    method: "server/discover",
    params: {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await secureMcpFetch(endpoint, {
      method: "POST",
      headers: requestHeaders(auth, undefined, "2026-07-28", "server/discover"),
      body: JSON.stringify(body),
      redirect: "manual",
      cache: "no-store",
      signal: controller.signal,
    }, testTransport);

    if (response.status >= 300 && response.status < 400) {
      throw new Error("MCP redirects are not accepted.");
    }
    if (!response.ok) throw new Error("Not a modern MCP endpoint.");

    const payload = await parseRpcResponse(response);
    if (payload?.error) throw new Error("Not a modern MCP endpoint.");

    const supportedVersions = Array.isArray(payload?.result?.supportedVersions)
      ? payload.result.supportedVersions.filter((value: unknown): value is string => typeof value === "string")
      : [];

    if (!supportedVersions.includes("2026-07-28")) {
      throw new Error("Modern MCP protocol is not supported.");
    }

    const meta =
      payload?.result?._meta &&
      typeof payload.result._meta === "object" &&
      !Array.isArray(payload.result._meta)
        ? payload.result._meta
        : {};

    return {
      version: "2026-07-28",
      serverInfo:
        meta["io.modelcontextprotocol/serverInfo"] &&
        typeof meta["io.modelcontextprotocol/serverInfo"] === "object"
          ? meta["io.modelcontextprotocol/serverInfo"]
          : {},
    };
  } finally {
    clearTimeout(timer);
  }
}

type McpSession = { version: string; sessionId?: string; serverInfo: Record<string, unknown> };

async function initialize(endpoint: string, auth: McpAuth, testTransport?: typeof fetch): Promise<McpSession> {
  try {
    return await discoverModern(endpoint, auth, testTransport);
  } catch {
    // Legacy handshake fallback for 2025-era MCP servers.
  }

  let lastError: unknown = null;
  for (const version of ["2025-11-25", "2025-06-18", "2025-03-26"] as const) {
    try {
      const initialized = await rpc(
        endpoint,
        auth,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: version,
            capabilities: {},
            clientInfo: { name: "MIRADGE", version: "1.0.0" },
          },
        },
        undefined,
        version,
        testTransport,
      );

      const sessionId = initialized.sessionId;
      try {
        await rpc(
          endpoint,
          auth,
          { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
          sessionId,
          version,
          testTransport,
        );
      } catch {
        // Some servers treat notifications as fire-and-forget.
      }

      const negotiatedVersion =
        typeof initialized.payload?.result?.protocolVersion === "string"
          ? initialized.payload.result.protocolVersion
          : version;

      return {
        version: negotiatedVersion,
        sessionId,
        serverInfo: initialized.payload?.result?.serverInfo ?? {},
      };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("MCP initialization failed.");
}

export async function inspectMcp(endpointRaw: string, auth: McpAuth, testTransport?: typeof fetch): Promise<{
  serverInfo: Record<string, unknown>;
  tools: McpTool[];
}> {
  const endpoint = validateMcpUrl(endpointRaw);
  const session = await initialize(endpoint, auth, testTransport);
  const listed = await rpc(
    endpoint,
    auth,
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    session.sessionId,
    session.version,
    testTransport,
  );

  const tools = Array.isArray(listed.payload?.result?.tools)
    ? listed.payload.result.tools
        .slice(0, 200)
        .map((tool: any) => ({
          name: typeof tool?.name === "string" ? tool.name.slice(0, 200) : "",
          title: typeof tool?.title === "string" ? tool.title.slice(0, 200) : undefined,
          description:
            typeof tool?.description === "string" ? tool.description.slice(0, 4000) : undefined,
          inputSchema: tool?.inputSchema,
          annotations:
            tool?.annotations && typeof tool.annotations === "object" && !Array.isArray(tool.annotations)
              ? {
                  title: typeof tool.annotations.title === "string" ? tool.annotations.title.slice(0, 200) : undefined,
                  readOnlyHint: tool.annotations.readOnlyHint === true,
                  destructiveHint: tool.annotations.destructiveHint === true,
                  idempotentHint: tool.annotations.idempotentHint === true,
                  openWorldHint: tool.annotations.openWorldHint === true,
                }
              : undefined,
        }))
        .filter((tool: McpTool) => Boolean(tool.name))
    : [];

  return {
    serverInfo: session.serverInfo,
    tools,
  };
}

export async function callMcpTool(
  endpointRaw: string,
  auth: McpAuth,
  toolName: string,
  args: Record<string, unknown>,
  options: { requireReadOnly?: boolean; expectedInputSchema?: unknown } = {},
  testTransport?: typeof fetch,
) {
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(toolName)) {
    throw new Error("Invalid MCP tool name.");
  }

  const endpoint = validateMcpUrl(endpointRaw);
  const session = await initialize(endpoint, auth, testTransport);
  const listed = await rpc(
    endpoint,
    auth,
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    session.sessionId,
    session.version,
    testTransport,
  );

  const tools = Array.isArray(listed.payload?.result?.tools)
    ? listed.payload.result.tools
    : [];
  const registered = tools.find((tool: any) => tool?.name === toolName);
  if (!registered) throw new Error("That MCP tool is not registered by the server.");
  if (options.requireReadOnly && (
    registered?.annotations?.readOnlyHint !== true ||
    registered?.annotations?.destructiveHint === true
  )) {
    throw new Error("The MCP server no longer marks this tool as safely read-only. Refresh the connector before using it from chat.");
  }
  if (options.requireReadOnly && JSON.stringify(registered?.inputSchema) !== JSON.stringify(options.expectedInputSchema)) {
    throw new Error("The MCP tool schema changed since it was approved. Refresh the connector and review its Chat access again.");
  }

  const called = await rpc(
    endpoint,
    auth,
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    },
    session.sessionId,
    session.version,
    testTransport,
  );

  return called.payload?.result ?? {};
}
