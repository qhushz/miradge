import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { createUserSupabaseClient } from "@/lib/miradge/supabase-user.server";
import { callMcpTool, decryptMcpSecret, encryptMcpSecret, inspectMcp } from "@/lib/miradge/mcp.server";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { refundCredit } from "@/lib/miradge/credits.server";

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  return (
    /^Bearer\s+(.+)$/i.exec(value.trim())?.[1] ??
    request.headers.get("X-MIRADGE-AGENT-TOKEN")?.trim() ??
    null
  );
}

function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function actor(request: Request): Promise<{ userId: string; device: boolean } | null> {
  const access = bearer(request);
  if (!access) return null;

  try {
    // Always validate browser sessions against MIRADGE's active Supabase project.
    // If this is a paired-device token instead, fall through to device lookup.
    const client = createUserSupabaseClient(access);
    const { data } = await client.auth.getUser();
    if (data.user?.id) return { userId: data.user.id, device: false };
  } catch {
    // Fall through to paired-agent authentication.
  }

  const db = supabaseAdmin as any;
  const { data: device } = await db
    .from("agent_devices")
    .select("user_id,revoked_at,expires_at")
    .eq("token_hash", hashToken(access))
    .maybeSingle();

  if (!device || device.revoked_at || (device.expires_at && new Date(device.expires_at) <= new Date())) {
    return null;
  }
  return { userId: device.user_id, device: true };
}

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await actor(request);
        if (!auth) return Response.json({ error: "Unauthorized" }, { status: 401 });
        const uid = auth.userId;

        const db = supabaseAdmin as any;
        const { data, error } = await db
          .from("mcp_connections")
          .select(
            "id,name,endpoint_url,auth_type,status,server_info,tools,chat_read_only_enabled,last_error,last_checked_at,created_at,updated_at",
          )
          .eq("user_id", uid)
          .order("updated_at", { ascending: false });

        if (error) return Response.json({ error: "Could not load connectors." }, { status: 500 });
        return Response.json(
          { connectors: data ?? [] },
          { headers: { "Cache-Control": "no-store" } },
        );
      },

      POST: async ({ request }) => {
        const auth = await actor(request);
        if (!auth) return Response.json({ error: "Unauthorized" }, { status: 401 });
        const uid = auth.userId;

        let body: {
          action?: unknown;
          id?: unknown;
          name?: unknown;
          endpointUrl?: unknown;
          authType?: unknown;
          token?: unknown;
          headerName?: unknown;
          toolName?: unknown;
          arguments?: unknown;
          enabled?: unknown;
        };

        try {
          body = (await request.json()) as typeof body;
        } catch {
          return Response.json({ error: "Invalid JSON." }, { status: 400 });
        }

        const action = typeof body.action === "string" ? body.action : "connect";
        const db = supabaseAdmin as any;

        if (auth.device && action !== "call_tool") {
          return Response.json({ error: "Only the account owner can manage MCP connectors." }, { status: 403 });
        }

        if (action === "set_chat_access") {
          const id = typeof body.id === "string" ? body.id : "";
          const enabled = body.enabled === true;
          if (!id) return Response.json({ error: "Connector id required." }, { status: 400 });

          const { data: connector } = await db
            .from("mcp_connections")
            .select("id,tools")
            .eq("id", id)
            .eq("user_id", uid)
            .maybeSingle();
          if (!connector) return Response.json({ error: "Connector not found." }, { status: 404 });

          if (enabled) {
            const hasReadOnlyTool = Array.isArray(connector.tools) && connector.tools.some((tool: any) =>
              tool?.annotations?.readOnlyHint === true &&
              tool?.inputSchema &&
              typeof tool.inputSchema === "object" &&
              !Array.isArray(tool.inputSchema) &&
              (tool.inputSchema as Record<string, unknown>).type === "object"
            );
            if (!hasReadOnlyTool) {
              return Response.json(
                { error: "This connector has no tools currently marked read-only with an object input schema." },
                { status: 400 },
              );
            }
          }

          const { error } = await db
            .from("mcp_connections")
            .update({ chat_read_only_enabled: enabled, updated_at: new Date().toISOString() })
            .eq("id", id)
            .eq("user_id", uid);
          if (error) return Response.json({ error: "Could not update Chat access." }, { status: 500 });
          return Response.json({ ok: true, chat_read_only_enabled: enabled });
        }

        if (action === "connect") {
          const name =
            typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
          const endpoint =
            typeof body.endpointUrl === "string" ? body.endpointUrl.trim() : "";
          const authType =
            body.authType === "bearer" || body.authType === "header"
              ? body.authType
              : "none";
          const token = typeof body.token === "string" ? body.token.trim() : "";
          const headerName =
            typeof body.headerName === "string" ? body.headerName.trim() : "";

          if (!name || !endpoint) {
            return Response.json(
              { error: "Connector name and endpoint are required." },
              { status: 400 },
            );
          }
          if (authType !== "none" && !token) {
            return Response.json({ error: "Authentication secret required." }, { status: 400 });
          }
          if (authType === "header" && !/^(?:x-[A-Za-z0-9-]{1,77}|api-key)$/i.test(headerName)) {
            return Response.json({ error: "A valid custom header name is required." }, { status: 400 });
          }

          try {
            const inspected = await inspectMcp(endpoint, {
              type: authType,
              secret: token || undefined,
              headerName: headerName || undefined,
            });
            const secret = token ? await encryptMcpSecret(token) : null;

            const { data, error } = await db
              .from("mcp_connections")
              .insert({
                user_id: uid,
                name,
                endpoint_url: endpoint,
                auth_type: authType,
                auth_header_name: headerName || null,
                auth_secret_encrypted: secret,
                status: "connected",
                server_info: inspected.serverInfo,
                tools: inspected.tools,
                last_error: null,
                last_checked_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              })
              .select(
                "id,name,endpoint_url,auth_type,status,server_info,tools,last_error,last_checked_at,created_at,updated_at",
              )
              .single();

            if (error || !data) {
              return Response.json({ error: "Could not save connector." }, { status: 500 });
            }

            return Response.json({ connector: data }, { status: 201 });
          } catch (error) {
            console.warn("[MIRADGE MCP connect] Remote server details redacted.");
            return Response.json(
              { error: "MIRADGE could not connect to that MCP server." },
              { status: 502 },
            );
          }
        }

        if (action === "refresh") {
          const id = typeof body.id === "string" ? body.id : "";
          if (!id) return Response.json({ error: "Connector id required." }, { status: 400 });

          const { data: connector } = await db
            .from("mcp_connections")
            .select("id,endpoint_url,auth_type,auth_header_name,auth_secret_encrypted,chat_read_only_enabled")
            .eq("id", id)
            .eq("user_id", uid)
            .maybeSingle();

          if (!connector) return Response.json({ error: "Connector not found." }, { status: 404 });

          try {
            const inspected = await inspectMcp(connector.endpoint_url, {
              type: connector.auth_type,
              secret: connector.auth_secret_encrypted
                ? await decryptMcpSecret(connector.auth_secret_encrypted)
                : undefined,
              headerName: connector.auth_header_name ?? undefined,
            });

            const hasReadOnlyTool = inspected.tools.some((tool) =>
              tool.annotations?.readOnlyHint === true &&
              tool.inputSchema &&
              typeof tool.inputSchema === "object" &&
              !Array.isArray(tool.inputSchema) &&
              (tool.inputSchema as Record<string, unknown>).type === "object"
            );
            const chatReadOnlyEnabled = connector.chat_read_only_enabled === true && hasReadOnlyTool;
            await db
              .from("mcp_connections")
              .update({
                status: "connected",
                server_info: inspected.serverInfo,
                tools: inspected.tools,
                chat_read_only_enabled: chatReadOnlyEnabled,
                last_error: null,
                last_checked_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq("id", id)
              .eq("user_id", uid);

            return Response.json({
              ok: true,
              tools: inspected.tools,
              serverInfo: inspected.serverInfo,
              chat_read_only_enabled: chatReadOnlyEnabled,
            });
          } catch (error) {
            console.warn("[MIRADGE MCP refresh] Remote server details redacted.");
            await db
              .from("mcp_connections")
              .update({
                status: "error",
                last_error: "MCP server did not respond or failed protocol validation.",
                last_checked_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq("id", id)
              .eq("user_id", uid);

            return Response.json(
              { error: "MCP server did not respond or failed protocol validation." },
              { status: 502 },
            );
          }
        }

        if (action === "call_tool") {
          const id = typeof body.id === "string" ? body.id : "";
          const toolName = typeof body.toolName === "string" ? body.toolName.trim() : "";
          const args =
            body.arguments &&
            typeof body.arguments === "object" &&
            !Array.isArray(body.arguments)
              ? (body.arguments as Record<string, unknown>)
              : {};

          if (!id || !toolName) {
            return Response.json(
              { error: "Connector id and tool name are required." },
              { status: 400 },
            );
          }

          const { data: connector } = await db
            .from("mcp_connections")
            .select("id,endpoint_url,auth_type,auth_header_name,auth_secret_encrypted,tools")
            .eq("id", id)
            .eq("user_id", uid)
            .maybeSingle();

          if (!connector) return Response.json({ error: "Connector not found." }, { status: 404 });

          const allowed =
            Array.isArray(connector.tools) &&
            connector.tools.some((tool: any) => tool?.name === toolName);

          if (!allowed) {
            return Response.json(
              { error: "Tool is not registered for this connector." },
              { status: 403 },
            );
          }

          const quota = await consumeQuota(request);
          if (!quota.allowed) return quotaResponse(quota);

          try {
            const result = await callMcpTool(
              connector.endpoint_url,
              {
                type: connector.auth_type,
                secret: connector.auth_secret_encrypted
                  ? await decryptMcpSecret(connector.auth_secret_encrypted)
                  : undefined,
                headerName: connector.auth_header_name ?? undefined,
              },
              toolName,
              args,
            );

            return Response.json({
              untrusted: true,
              connectorId: id,
              toolName,
              result,
            });
          } catch (error) {
            await refundCredit(request, "requests");
            console.warn("[MIRADGE MCP tool] Remote server details redacted.");
            return Response.json(
              { error: "MCP tool execution failed." },
              { status: 502 },
            );
          }
        }

        return Response.json({ error: "Unknown MCP action." }, { status: 400 });
      },

      DELETE: async ({ request }) => {
        const auth = await actor(request);
        if (!auth) return Response.json({ error: "Unauthorized" }, { status: 401 });
        if (auth.device) return Response.json({ error: "Only the account owner can remove MCP connectors." }, { status: 403 });
        const uid = auth.userId;

        const id = new URL(request.url).searchParams.get("id") ?? "";
        if (!id) return Response.json({ error: "Connector id required." }, { status: 400 });

        const { error } = await (supabaseAdmin as any)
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
