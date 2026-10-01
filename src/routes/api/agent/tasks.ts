import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requiresAgentApproval } from "@/lib/miradge/agent-intent";

type TaskStatus = "pending" | "planning" | "awaiting_user_approval" | "executing" | "completed" | "failed" | "cancelled";
type TaskKind = "browser" | "desktop";

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  const match = /^Bearer\\s+(.+)$/i.exec(value.trim());
  return match?.[1] ?? null;
}

function authenticatedSupabase(request: Request) {
  const token = bearer(request);
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!token || !url || !key) return null;
  return createClient<Database>(url, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function getUserId(request: Request): Promise<string | null> {
  const client = authenticatedSupabase(request);
  if (!client) return null;
  try {
    const { data } = await client.auth.getUser();
    return data.user?.id ?? null;
  } catch { return null; }
}
export const Route = createFileRoute("/api/agent/tasks")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const client = authenticatedSupabase(request);
        const id = await getUserId(request);
        if (!client || !id) return Response.json({ error: "Unauthorized" }, { status: 401 });
        const url = new URL(request.url);
        const status = url.searchParams.get("status") as TaskStatus | null;
        const query = client.from("agent_tasks")
          .select("id,kind,status,title,instructions,result,error,created_at,started_at,completed_at,updated_at")
          .eq("user_id", id).order("created_at", { ascending: false }).limit(20);
        if (status) query.eq("status", status);
        const { data, error } = await query;
        if (error) return Response.json({ error: "Could not load tasks" }, { status: 500 });
        return Response.json({ tasks: data ?? [] });
      },
      POST: async ({ request }) => {
        const client = authenticatedSupabase(request);
        const id = await getUserId(request);
        if (!client || !id) return Response.json({ error: "Unauthorized" }, { status: 401 });
        let body: { kind?: TaskKind; title?: string; instructions?: unknown };
        try { body = (await request.json()) as typeof body; }
        catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
        if (body.kind !== "browser" && body.kind !== "desktop") return Response.json({ error: "Invalid task kind" }, { status: 400 });
        if (!body.title?.trim() || body.title.length > 200) return Response.json({ error: "Invalid task title" }, { status: 400 });
        if (!body.instructions || typeof body.instructions !== "object") return Response.json({ error: "Task instructions required" }, { status: 400 });
        const instructions = body.instructions as { actions?: unknown[] };
        const status = requiresAgentApproval(instructions) ? "awaiting_user_approval" : "pending";
        const { data, error } = await client.from("agent_tasks").insert({
          user_id: id, kind: body.kind, title: body.title.trim(), instructions, status
        }).select("id,kind,status,title,instructions,created_at").single();
        if (error) return Response.json({ error: "Could not create task" }, { status: 500 });
        return Response.json({ task: data }, { status: 201 });
      },
      PATCH: async ({ request }) => {
        const client = authenticatedSupabase(request);
        const id = await getUserId(request);
        if (!client || !id) return Response.json({ error: "Unauthorized" }, { status: 401 });
        let body: { taskId?: string; status?: TaskStatus; result?: unknown; error?: string };
        try { body = (await request.json()) as typeof body; }
        catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
        if (!body.taskId || !body.status) return Response.json({ error: "taskId and status required" }, { status: 400 });
        const update: Record<string, unknown> = { status: body.status, updated_at: new Date().toISOString() };
        if (body.status === "executing") update.started_at = new Date().toISOString();
        if (["completed", "failed", "cancelled"].includes(body.status)) update.completed_at = new Date().toISOString();
        if (body.result !== undefined) update.result = body.result;
        if (body.error !== undefined) update.error = body.error.slice(0, 2000);
        let query = supabaseAdmin.from("agent_tasks").update(update).eq("id", body.taskId).eq("user_id", id);
        if (body.status === "executing") query = query.eq("status", "pending");
        const { data, error } = await query
          .select("id,kind,status,title,instructions,result,error,created_at,started_at,completed_at,updated_at").single();
        if (error) return Response.json({ error: body.status === "executing" ? "Task was already claimed" : "Could not update task" }, { status: body.status === "executing" ? 409 : 500 });
        return Response.json({ task: data });
      },
    },
  },
});