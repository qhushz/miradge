import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  callMcpTool,
  decryptMcpSecret,
  encryptMcpSecret,
  inspectMcp,
  validateMcpUrl,
} from "@/lib/miradge/mcp.server";
import type { Database } from "@/integrations/supabase/types";

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(value.trim())?.[1] ?? null;
}

async function userId(request: Request): Promise<string | null> {
  const token = bearer(request);
  if (!token) return null;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;

  const client = createClient<Database>(url, key, {
    global: { headers: { Authorization: "Bearer " + token } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const { data } = await client.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401 });

        const db = supabaseAdmin as any;
        const { data, error } = await db
          .from("mcp_connections")
          .select("id,name,endpoint_url,auth_type,status,server_info,tools,last_error,last_checked_at,created_at,updated_at")
          .eq("user_id", uid)
          .order("updated_at", { ascending: false });

        if (error) return Response.json({ error: "Could not load connectors." }, { status: 500 });

        return Response.json({
          connectors: (data ?? []).map((item) => ({
            id: item.id,
            name: item.name,
            endpointUrl: item.endpoint_url,
            authType: item.auth_type,
            status: item.status,
            serverInfo: item.server_info,
            tools: item.tools,
            lastError: item.last_error,
            lastCheckedAt: item.last_checked_at,
            createdAt: item.created_at,
            updatedAt: item.updated_at,
          })),
        });
      },

      POST: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401 });

        let body: {
          action?: unknown;
          id?: unknown;
          name?: unknown;
          endpointUrl?: unknown;
          authType?: unknown;
          token?: unknown;
          toolName?: unknown;
          arguments?: unknown;
        };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return Response.json({ error: "Invalid JSON." }, { status: 400 });
        }

        const action = typeof body.action === "string" ? body.action : "connect";

        if (action === "connect") {
          const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
          const endpointUrl = typeof body.endpointUrl === "string" ? body.endpointUrl.trim() : "";
          const authType = body.authType === "bearer" ? "bearer" : "none";
          const token = typeof body.token === "string" ? body.token.trim() : "";

          if (!name) return Response.json({ error: "Connector name required." }, { status: 400 });
          if (!endpointUrl) return Response.json({ error: "MCP endpoint required." }, { status: 400 });
          if (authType === "bearer" && !token) return Response.json({ error: "Bearer token required." }, { status: 400 });

          let normalized: string;
          try {
            normalized = validateMcpUrl(endpointUrl);
          } catch (error) {
            return Response.json({ error: error instanceof Error ? error.message : "Invalid endpoint." }, { status: 400 });
          }

          try {
            const inspected = await inspectMcp(normalized, {
              type: authType,
              secret: token || undefined,
            });

            const db = supabaseAdmin as any;
            const { data, error } = await db
              .from("mcp_connections")
              .insert({
                user_id: uid,
                name,
                endpoint_url: normalized,
                auth_type: authType,
                auth_secret_encrypted: token ? encryptMcpSecret(token) : null,
                status: "connected",
                server_info: inspected.serverInfo,
                tools: inspected.tools,
                last_error: null,
                last_checked_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              })
              .select("id,name,endpoint_url,auth_type,status,server_info,tools,last_error,last_checked_at,created_at,updated_at")
              .single();

            if (error || !data) return Response.json({ error: "Could not save connector." }, { status: 500 });
            return Response.json({ connector: data });
          } catch (error) {
            console.error("[MIRADGE MCP connect]", error);
            return Response.json({ error: "MIRADGE could not connect to that MCP server." }, { status: 502 });
          }
        }

        if (action === "refresh") {
          const id = typeof body.id === "string" ? body.id : "";
          if (!id) return Response.json({ error: "Connector id required." }, { status: 400 });

          const db = supabaseAdmin as any;
          const { data: connector } = await db
            .from("mcp_connections")
            .select("id,endpoint_url,auth_type,auth_secret_encrypted")
            .eq("id", id)
            .eq("user_id", uid)
            .maybeSingle();

          if (!connector) return Response.json({ error: "Connector not found." }, { status: 404 });

          try {
            const inspected = await inspectMcp(connector.endpoint_url, {
              type: connector.auth_type,
              secret: connector.auth_secret_encrypted ? decryptMcpSecret(connector.auth_secret_encrypted) : undefined,
            });

            const { error } = await supabaseAdmin
              .from("mcp_connections")
              .update({
                status: "connected",
                server_info: inspected.serverInfo,
                tools: inspected.tools,
                last_error: null,
                last_checked_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq("id", connector.id)
              .eq("user_id", uid);

            if (error) return Response.json({ error: "Could not update connector." }, { status: 500 });
            return Response.json({ ok: true, tools: inspected.tools, serverInfo: inspected.serverInfo });
          } catch {
            const db = supabaseAdmin as any;
            await db
              .from("mcp_connections")
              .update({
                status: "error",
                last_error: "MCP server did not respond.",
                last_checked_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq("id", connector.id)
              .eq("user_id", uid);

            return Response.json({ error: "MCP server did not respond." }, { status: 502 });
          }
        }

        if (action === "call_tool") {
          const id = typeof body.id === "string" ? body.id : "";
          const toolName = typeof body.toolName === "string" ? body.toolName.trim() : "";
          if (!id || !toolName) return Response.json({ error: "Connector id and toolName required." }, { status: 400 });

          const db = supabaseAdmin as any;
          const { data: connector } = await db
            .from("mcp_connections")
            .select("id,endpoint_url,auth_type,auth_secret_encrypted,tools")
            .eq("id", id)
            .eq("user_id", uid)
            .maybeSingle();

          if (!connector) return Response.json({ error: "Connector not found." }, { status: 404 });

          const allowedTool = Array.isArray(connector.tools)
            && connector.tools.some((tool: any) => tool?.name === toolName);
          if (!allowedTool) return Response.json({ error: "Tool is not registered on this connector." }, { status: 403 });

          const args =
            body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments)
              ? body.arguments as Record<string, unknown>
              : {};

          try {
            const result = await callMcpTool(connector.endpoint_url, {
              type: connector.auth_type,
              secret: connector.auth_secret_encrypted ? decryptMcpSecret(connector.auth_secret_encrypted) : undefined,
            }, toolName, args);

            return Response.json({
              untrusted: true,
              connectorId: connector.id,
              toolName,
              result,
            });
          } catch (error) {
            console.error("[MIRADGE MCP call]", error);
            return Response.json({ error: "MCP tool execution failed." }, { status: 502 });
          }
        }

        return Response.json({ error: "Unknown MCP action." }, { status: 400 });
      },

      DELETE: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401 });

        const url = new URL(request.url);
        const id = url.searchParams.get("id") ?? "";
        if (!id) return Response.json({ error: "Connector id required." }, { status: 400 });

        const db = supabaseAdmin as any;
        const { error } = await db
          .from("mcp_connections")
          .delete()
          .eq("id", id)
          .eq("user_id", uid);

        if (error) return Response.json({ error: "Could not remove connector." }, { status: 500 });
        return Response.json({ ok: true });
      },
    },
  },
});
