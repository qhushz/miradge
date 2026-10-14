import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { LIMITS, badRequest, readJson } from "@/lib/miradge/validate.server";

type Body = {
  action?: unknown;
  id?: unknown;
  projectId?: unknown;
  name?: unknown;
  title?: unknown;
  kind?: unknown;
  mimeType?: unknown;
  content?: unknown;
  tags?: unknown;
  scope?: unknown;
  goal?: unknown;
  scheduleType?: unknown;
  enabled?: unknown;
  category?: unknown;
  summary?: unknown;
  metadata?: unknown;
};

async function userId(request: Request): Promise<string | null> {
  const auth = request.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(auth.trim())?.[1];
  if (!token) return null;
  try {
    const { data } = await supabaseAdmin.auth.getUser(token);
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

async function logActivity(userId: string, category: string, action: string, summary: string, metadata: Record<string, unknown> = {}) {
  await supabaseAdmin.from("activity_log").insert({
    user_id: userId,
    category,
    action,
    summary: summary.slice(0, 500),
    metadata,
  });
}

const HOURLY_SCHEDULES_ENABLED = process.env.MIRADGE_ALLOW_HOURLY_SCHEDULES === "true";

function text(value: unknown, max = LIMITS.messageChars): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function scheduleNext(type: "hourly" | "daily" | "weekly", from = new Date()): string {
  const next = new Date(from);
  if (type === "hourly") {
    next.setUTCMinutes(0, 0, 0);
    next.setUTCHours(next.getUTCHours() + 1);
  } else {
    // Vercel's current cron runs at 00:00 UTC. Align next-run timestamps to
    // that boundary so schedules are not delayed an extra calendar day.
    next.setUTCHours(0, 0, 0, 0);
    next.setUTCDate(next.getUTCDate() + (type === "weekly" ? 7 : 1));
  }
  return next.toISOString();
}

async function ownedProjectId(uid: string, rawProjectId: unknown): Promise<string | null | "invalid"> {
  const projectId = text(rawProjectId, 80);
  if (!projectId) return null;
  const { data, error } = await supabaseAdmin
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .eq("user_id", uid)
    .maybeSingle();
  if (error || !data) return "invalid";
  return data.id;
}

export const Route = createFileRoute("/api/workspace")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401 });

        const tab = new URL(request.url).searchParams.get("tab") ?? "overview";

        if (tab === "projects") {
          const { data, error } = await supabaseAdmin
            .from("projects")
            .select("id,name,description,instructions,created_at,updated_at")
            .eq("user_id", uid)
            .order("updated_at", { ascending: false });
          if (error) return Response.json({ error: "Could not load projects" }, { status: 500 });
          return Response.json({ projects: data ?? [] });
        }

        if (tab === "files") {
          const { data, error } = await supabaseAdmin
            .from("project_files")
            .select("id,project_id,name,mime_type,size_bytes,content,created_at,updated_at")
            .eq("user_id", uid)
            .order("updated_at", { ascending: false })
            .limit(50);
          if (error) return Response.json({ error: "Could not load files" }, { status: 500 });
          return Response.json({ files: data ?? [] });
        }

        if (tab === "artifacts") {
          const { data, error } = await supabaseAdmin
            .from("artifacts")
            .select("id,project_id,title,kind,content,created_at,updated_at")
            .eq("user_id", uid)
            .order("updated_at", { ascending: false })
            .limit(50);
          if (error) return Response.json({ error: "Could not load artifacts" }, { status: 500 });
          return Response.json({ artifacts: data ?? [] });
        }

        if (tab === "memory" || tab === "memories") {
          const q = new URL(request.url).searchParams.get("q")?.trim();
          let query = supabaseAdmin
            .from("memories")
            .select("id,project_id,scope,content,tags,created_at,updated_at")
            .eq("user_id", uid)
            .order("updated_at", { ascending: false })
            .limit(100);
          if (q) query = query.ilike("content", `%${q.slice(0, 100)}%`);
          const { data, error } = await query;
          if (error) return Response.json({ error: "Could not load memories" }, { status: 500 });
          return Response.json({ memories: data ?? [] });
        }

        if (tab === "schedules") {
          const { data, error } = await supabaseAdmin
            .from("scheduled_agents")
            .select("id,name,goal,schedule_type,enabled,last_run_at,next_run_at,created_at,updated_at")
            .eq("user_id", uid)
            .order("updated_at", { ascending: false });
          if (error) return Response.json({ error: "Could not load schedules" }, { status: 500 });
          return Response.json({ schedules: data ?? [] });
        }

        if (tab === "activity") {
          const { data, error } = await supabaseAdmin
            .from("activity_log")
            .select("id,category,action,summary,metadata,created_at")
            .eq("user_id", uid)
            .order("created_at", { ascending: false })
            .limit(100);
          if (error) return Response.json({ error: "Could not load activity" }, { status: 500 });
          return Response.json({ activity: data ?? [] });
        }

        const [projects, files, artifacts, memories, schedules, activity] = await Promise.all([
          supabaseAdmin.from("projects").select("id,name,description,updated_at").eq("user_id", uid).order("updated_at", { ascending: false }).limit(20),
          supabaseAdmin.from("project_files").select("id,name,mime_type,size_bytes,updated_at").eq("user_id", uid).order("updated_at", { ascending: false }).limit(20),
          supabaseAdmin.from("artifacts").select("id,title,kind,updated_at").eq("user_id", uid).order("updated_at", { ascending: false }).limit(20),
          supabaseAdmin.from("memories").select("id,content,tags,updated_at").eq("user_id", uid).order("updated_at", { ascending: false }).limit(20),
          supabaseAdmin.from("scheduled_agents").select("id,name,enabled,next_run_at").eq("user_id", uid).order("next_run_at", { ascending: true }).limit(20),
          supabaseAdmin.from("activity_log").select("id,category,action,summary,created_at").eq("user_id", uid).order("created_at", { ascending: false }).limit(20),
        ]);
        return Response.json({
          projects: projects.data ?? [],
          files: files.data ?? [],
          artifacts: artifacts.data ?? [],
          memories: memories.data ?? [],
          schedules: schedules.data ?? [],
          activity: activity.data ?? [],
        });
      },

      POST: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Sign in to use MIRADGE Workspace." }, { status: 401 });

        let body: Body;
        try { body = await readJson<Body>(request); } catch (err) { return badRequest(err); }
        const action = text(body.action, 40);

        if (action === "create_project") {
          const name = text(body.name, 120);
          if (!name) return Response.json({ error: "Project name required" }, { status: 400 });
          const { data, error } = await supabaseAdmin.from("projects").insert({
            user_id: uid,
            name,
            description: text(body.content, 1000),
            instructions: text(body.summary, 2000),
          }).select("id,name,description,instructions,created_at,updated_at").single();
          if (error || !data) return Response.json({ error: "Could not create project" }, { status: 500 });
          await logActivity(uid, "project", "created", `Created project ${name}`);
          return Response.json({ project: data }, { status: 201 });
        }

        if (action === "upload_file") {
          const name = text(body.name, 200);
          const content = text(body.content, 1200000);
          if (!name || !content) return Response.json({ error: "File name and readable content required" }, { status: 400 });
          const mimeType = text(body.mimeType, 120);
          const projectId = await ownedProjectId(uid, body.projectId);
          if (projectId === "invalid") return Response.json({ error: "Project not found" }, { status: 404 });
          const { data, error } = await supabaseAdmin.from("project_files").insert({
            user_id: uid,
            project_id: projectId,
            name,
            mime_type: mimeType || "text/plain",
            size_bytes: typeof body.content === "string" ? body.content.length : content.length,
            content,
          }).select("id,project_id,name,mime_type,size_bytes,content,created_at,updated_at").single();
          if (error || !data) return Response.json({ error: "Could not save file" }, { status: 500 });
          await logActivity(uid, "files", "uploaded", `Saved ${name} into MIRADGE knowledge`);
          return Response.json({ file: data }, { status: 201 });
        }

        if (action === "save_artifact") {
          const title = text(body.title, 200);
          const content = text(body.content, 1200000);
          const kind = ["document","report","note","data","code"].includes(text(body.kind, 30)) ? text(body.kind, 30) : "document";
          if (!title) return Response.json({ error: "Artifact title required" }, { status: 400 });
          const id = text(body.id, 80);
          const projectId = await ownedProjectId(uid, body.projectId);
          if (projectId === "invalid") return Response.json({ error: "Project not found" }, { status: 404 });
          let result;
          if (id) {
            result = await supabaseAdmin.from("artifacts").update({
              title,
              kind,
              content,
              project_id: projectId,
              updated_at: new Date().toISOString(),
            }).eq("id", id).eq("user_id", uid).select("id,project_id,title,kind,content,created_at,updated_at").maybeSingle();
          } else {
            result = await supabaseAdmin.from("artifacts").insert({
              user_id: uid,
              project_id: text(body.projectId, 80) || null,
              title,
              kind,
              content,
            }).select("id,project_id,title,kind,content,created_at,updated_at").single();
          }
          if (result.error || !result.data) return Response.json({ error: "Could not save artifact" }, { status: 500 });
          await logActivity(uid, "artifacts", id ? "updated" : "created", `${id ? "Updated" : "Created"} artifact ${title}`);
          return Response.json({ artifact: result.data });
        }

        if (action === "remember") {
          const content = text(body.content, 1000);
          if (!content) return Response.json({ error: "Memory content required" }, { status: 400 });
          const tags = Array.isArray(body.tags) ? body.tags.map((tag) => text(tag, 40)).filter(Boolean).slice(0, 12) : [];
          const scope = body.scope === "project" ? "project" : "global";
          const projectId = await ownedProjectId(uid, body.projectId);
          if (projectId === "invalid") return Response.json({ error: "Project not found" }, { status: 404 });
          const { data, error } = await supabaseAdmin.from("memories").insert({
            user_id: uid, project_id: projectId, scope, content, tags,
          }).select("id,project_id,scope,content,tags,created_at,updated_at").single();
          if (error || !data) return Response.json({ error: "Could not save memory" }, { status: 500 });
          await logActivity(uid, "memory", "created", "Saved a new MIRADGE memory");
          return Response.json({ memory: data }, { status: 201 });
        }

        if (action === "schedule") {
          const name = text(body.name, 120);
          const goal = text(body.goal, LIMITS.messageChars);
          const scheduleType = ["hourly","daily","weekly"].includes(text(body.scheduleType, 20))
            ? text(body.scheduleType, 20) as "hourly" | "daily" | "weekly"
            : "daily";
          if (!name || !goal) return Response.json({ error: "Schedule name and goal required" }, { status: 400 });
          if (scheduleType === "hourly" && !HOURLY_SCHEDULES_ENABLED) {
            return Response.json(
              { error: "Hourly schedules are disabled on the current hosting plan. Use daily/weekly schedules, or enable MIRADGE_ALLOW_HOURLY_SCHEDULES on a Vercel Pro deployment." },
              { status: 400 },
            );
          }
          const { data, error } = await supabaseAdmin.from("scheduled_agents").insert({
            user_id: uid, name, goal, schedule_type: scheduleType, enabled: true, next_run_at: scheduleNext(scheduleType),
          }).select("id,name,goal,schedule_type,enabled,last_run_at,next_run_at,created_at,updated_at").single();
          if (error || !data) return Response.json({ error: "Could not create schedule" }, { status: 500 });
          await logActivity(uid, "schedule", "created", `Scheduled ${name}`, { scheduleType });
          return Response.json({ schedule: data }, { status: 201 });
        }

        if (action === "log") {
          const category = text(body.category, 40) || "system";
          const summary = text(body.summary, 500) || "MIRADGE workspace activity";
          await logActivity(uid, category, text(body.action, 40) || "event", summary, typeof body.metadata === "object" && body.metadata ? body.metadata as Record<string, unknown> : {});
          return Response.json({ ok: true });
        }

        return Response.json({ error: "Unknown workspace action" }, { status: 400 });
      },

      PATCH: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401 });
        let body: Body;
        try { body = await readJson<Body>(request); } catch (err) { return badRequest(err); }
        const id = text(body.id, 80);
        const action = text(body.action, 40);

        if (action === "toggle_schedule" && id) {
          const { data, error } = await supabaseAdmin.from("scheduled_agents").select("enabled,schedule_type").eq("id", id).eq("user_id", uid).single();
          if (error || !data) return Response.json({ error: "Schedule not found" }, { status: 404 });
          if (data.schedule_type === "hourly" && !HOURLY_SCHEDULES_ENABLED) {
            return Response.json(
              { error: "Hourly schedules are disabled on the current hosting plan." },
              { status: 400 },
            );
          }
          const next = !data.enabled;
          const { data: updated, error: updateError } = await supabaseAdmin.from("scheduled_agents")
            .update({ enabled: next, updated_at: new Date().toISOString(), next_run_at: next ? scheduleNext(data.schedule_type as "hourly" | "daily" | "weekly") : new Date().toISOString() })
            .eq("id", id).eq("user_id", uid)
            .select("id,name,goal,schedule_type,enabled,last_run_at,next_run_at,created_at,updated_at").single();
          if (updateError || !updated) return Response.json({ error: "Could not update schedule" }, { status: 500 });
          await logActivity(uid, "schedule", next ? "enabled" : "disabled", `${next ? "Enabled" : "Disabled"} ${updated.name}`);
          return Response.json({ schedule: updated });
        }
        return Response.json({ error: "Unknown workspace update" }, { status: 400 });
      },

      DELETE: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401 });
        const url = new URL(request.url);
        const action = url.searchParams.get("action") ?? "";
        const id = url.searchParams.get("id") ?? "";
        if (!id) return Response.json({ error: "id required" }, { status: 400 });

        if (action === "memory") await supabaseAdmin.from("memories").delete().eq("id", id).eq("user_id", uid);
        else if (action === "artifact") await supabaseAdmin.from("artifacts").delete().eq("id", id).eq("user_id", uid);
        else if (action === "file") await supabaseAdmin.from("project_files").delete().eq("id", id).eq("user_id", uid);
        else if (action === "schedule") await supabaseAdmin.from("scheduled_agents").delete().eq("id", id).eq("user_id", uid);
        else return Response.json({ error: "Unknown delete action" }, { status: 400 });

        await logActivity(uid, "workspace", "deleted", `Deleted ${action}`);
        return Response.json({ ok: true });
      },
    },
  },
});
