import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { createUserSupabaseClient } from "@/lib/miradge/supabase-user.server";
import { skillsToBundle } from "@/lib/miradge/skill-export";

/** Download the skills MIRADGE learned for you, in the open SKILL.md format. Owner only. */
export const Route = createFileRoute("/api/agent/skills-export")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const token = /^Bearer\s+(.+)$/i.exec((request.headers.get("authorization") ?? "").trim())?.[1];
        let uid: string | undefined;
        if (token) { try { uid = (await createUserSupabaseClient(token).auth.getUser()).data.user?.id; } catch { uid = undefined; } }
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
        const { data, error } = await (supabaseAdmin as any).from("agent_user_skills")
          .select("goal_text,steps,uses").eq("user_id", uid).order("uses", { ascending: false }).limit(100);
        if (error) return Response.json({ error: "Could not load your skills." }, { status: 500, headers: { "Cache-Control": "no-store" } });
        const body = (data ?? []).length ? skillsToBundle(data) : "<!-- MIRADGE has not learned any skills for you yet. Finish a few phone tasks first. -->\n";
        return new Response(body, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": "attachment; filename=\"miradge-skills.md\"", "Cache-Control": "no-store" } });
      },
    },
  },
});
