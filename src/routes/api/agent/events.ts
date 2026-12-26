import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { createUserSupabaseClient } from "@/lib/miradge/supabase-user.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const noStore = { headers: { "Cache-Control": "no-store" } };

/** Read-only timeline of what the agent did for one task (any device). Owner only. */
export const Route = createFileRoute("/api/agent/events")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const token = /^Bearer\s+(.+)$/i.exec((request.headers.get("authorization") ?? "").trim())?.[1];
        if (!token) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });
        let uid: string | undefined;
        try { uid = (await createUserSupabaseClient(token).auth.getUser()).data.user?.id; } catch { uid = undefined; }
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });
        const taskId = new URL(request.url).searchParams.get("taskId") ?? "";
        if (!UUID.test(taskId)) return Response.json({ error: "Valid taskId is required." }, { status: 400, ...noStore });
        const { data, error } = await (supabaseAdmin as any).from("agent_task_events")
          .select("id,kind,data,created_at").eq("task_id", taskId).eq("user_id", uid).order("id", { ascending: true }).limit(200);
        if (error) return Response.json({ error: "Could not load events." }, { status: 500, ...noStore });
        return Response.json({ events: data ?? [] }, noStore);
      },
    },
  },
});
