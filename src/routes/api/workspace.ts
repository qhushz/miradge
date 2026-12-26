import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { LIMITS, badRequest, readJson } from "@/lib/miradge/validate.server";
import { nextScheduledRun, type ScheduleFrequency } from "@/lib/miradge/scheduling";

type Body = {
  action?: unknown;
  taskKind?: unknown;
  targetPlatform?: unknown;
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
  scheduleTime?: unknown;
  scheduleTimezone?: unknown;
  scheduleDay?: unknown;
  scheduleDate?: unknown;
  enabled?: unknown;
  category?: unknown;
  summary?: unknown;
  metadata?: unknown;
  expectedVersion?: unknown;
  versionNumber?: unknown;
  artifactKey?: unknown;
  filePath?: unknown;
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
    metadata: JSON.parse(JSON.stringify(metadata)) as Json,
  });
}

function text(value: unknown, max: number = LIMITS.messageChars): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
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
          const db = supabaseAdmin as any;
          const artifactId = new URL(request.url).searchParams.get("artifactId")?.trim();

          if (artifactId) {
            const { data: artifact, error: artifactError } = await db
              .from("artifacts")
              .select("id,user_id,project_id,title,kind,content,artifact_key,file_path,mime_type,metadata,current_version,created_at,updated_at")
              .eq("id", artifactId)
              .eq("user_id", uid)
              .maybeSingle();
            if (artifactError) return Response.json({ error: "Could not load that artifact." }, { status: 500 });
            if (!artifact) return Response.json({ error: "Artifact not found." }, { status: 404 });

            const { data: versions, error: versionsError } = await db
              .from("artifact_versions")
              .select("id,version_number,title,kind,artifact_key,file_path,mime_type,metadata,content_sha256,change_summary,source,author_user_id,created_at")
              .eq("artifact_id", artifact.id)
              .order("version_number", { ascending: false })
              .limit(50);
            if (versionsError) return Response.json({ error: "Could not load artifact history." }, { status: 500 });

            const rawVersion = new URL(request.url).searchParams.get("versionNumber");
            let selectedVersion = null;
            if (rawVersion !== null) {
              const versionNumber = Number(rawVersion);
              if (!Number.isSafeInteger(versionNumber) || versionNumber < 1) {
                return Response.json({ error: "Invalid artifact version number." }, { status: 400 });
              }
              const { data, error } = await db
                .from("artifact_versions")
                .select("id,version_number,title,kind,artifact_key,file_path,mime_type,metadata,content,content_sha256,change_summary,source,author_user_id,created_at")
                .eq("artifact_id", artifact.id)
                .eq("version_number", versionNumber)
                .maybeSingle();
              if (error) return Response.json({ error: "Could not load that artifact version." }, { status: 500 });
              if (!data) return Response.json({ error: "Artifact version not found." }, { status: 404 });
              selectedVersion = data;
            }
            return Response.json({ artifact, versions: versions ?? [], selectedVersion });
          }

          const { data, error } = await db
            .from("artifacts")
            .select("id,project_id,title,kind,content,artifact_key,file_path,mime_type,metadata,current_version,created_at,updated_at")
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

        if (tab === "schedules" || tab === "reminders") {
          const { data, error } = await supabaseAdmin
            .from("scheduled_agents")
            .select("id,name,goal,task_kind,schedule_type,schedule_time,schedule_timezone,schedule_day,enabled,last_run_at,last_run_status,last_run_error,next_run_at,created_at,updated_at")
            .eq("user_id", uid)
            .eq("task_kind", tab === "reminders" ? "reminder" : "schedule")
            .order("updated_at", { ascending: false });
          if (error) return Response.json({ error: "Could not load " + tab }, { status: 500 });
          return Response.json(tab === "reminders" ? { reminders: data ?? [] } : { schedules: data ?? [] });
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

        if (action === "restore_artifact_version") {
          const id = text(body.id, 80);
          const versionNumber = typeof body.versionNumber === "number" ? body.versionNumber : Number(body.versionNumber);
          const expectedVersion = typeof body.expectedVersion === "number" ? body.expectedVersion : Number(body.expectedVersion);
          if (!id || !Number.isSafeInteger(versionNumber) || versionNumber < 1
            || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
            return Response.json({ error: "A valid artifact, version, and expected current version are required." }, { status: 400 });
          }

          const { data, error } = await (supabaseAdmin as any).rpc("restore_artifact_version", {
            p_user_id: uid,
            p_artifact_id: id,
            p_version_number: versionNumber,
            p_expected_current_version: expectedVersion,
          });
          if (error) {
            if (error.code === "40001") return Response.json({ error: "This artifact changed since you opened it. Reload its history before restoring.", code: "ARTIFACT_VERSION_CONFLICT" }, { status: 409 });
            if (error.code === "P0002") return Response.json({ error: "Artifact or version not found." }, { status: 404 });
            console.error("[MIRADGE artifact restore]", error.code, error.message);
            return Response.json({ error: "Could not restore that artifact version." }, { status: 500 });
          }

          const restored = Array.isArray(data) ? data[0] : data;
          if (!restored?.id) return Response.json({ error: "Artifact restore returned no updated artifact." }, { status: 500 });
          await logActivity(uid, "artifacts", "restored", "Restored artifact " + restored.title + " from version " + versionNumber, { artifactId: id, restoredFromVersion: versionNumber, currentVersion: restored.current_version });
          const { data: versions, error: versionsError } = await (supabaseAdmin as any)
            .from("artifact_versions")
            .select("id,version_number,title,kind,artifact_key,file_path,mime_type,metadata,content_sha256,change_summary,source,author_user_id,created_at")
            .eq("artifact_id", id)
            .order("version_number", { ascending: false })
            .limit(50);
          if (versionsError) return Response.json({ error: "Artifact was restored, but its history could not be reloaded. Reopen the artifact." }, { status: 500 });
          return Response.json({ artifact: restored, versions: versions ?? [] });
        }

        if (action === "save_artifact") {
          const title = text(body.title, 200);
          const content = text(body.content, 1200000);
          const kind = ["document","report","note","data","code"].includes(text(body.kind, 30)) ? text(body.kind, 30) : "document";
          if (!title) return Response.json({ error: "Artifact title required" }, { status: 400 });
          const id = text(body.id, 80);
          const projectId = await ownedProjectId(uid, body.projectId);
          if (projectId === "invalid") return Response.json({ error: "Project not found" }, { status: 404 });
          const db = supabaseAdmin as any;
          let result;
          if (id) {
            const expectedVersion = typeof body.expectedVersion === "number" ? body.expectedVersion : Number(body.expectedVersion);
            if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
              return Response.json({ error: "Reload this artifact before saving so MIRADGE can protect newer edits." }, { status: 400 });
            }
            result = await db.from("artifacts").update({
              title,
              kind,
              content,
              project_id: projectId,
              updated_at: new Date().toISOString(),
            })
              .eq("id", id)
              .eq("user_id", uid)
              .eq("current_version", expectedVersion)
              .select("id,user_id,project_id,title,kind,content,artifact_key,file_path,mime_type,metadata,current_version,created_at,updated_at")
              .maybeSingle();

            if (result.error) {
              console.error("[MIRADGE artifact save]", result.error.code, result.error.message);
              return Response.json({ error: "Could not save artifact." }, { status: 500 });
            }
            if (!result.data) {
              const { data: current, error: lookupError } = await db.from("artifacts")
                .select("id,current_version")
                .eq("id", id)
                .eq("user_id", uid)
                .maybeSingle();
              if (lookupError) return Response.json({ error: "Could not verify the latest artifact version." }, { status: 500 });
              if (!current) return Response.json({ error: "Artifact not found." }, { status: 404 });
              return Response.json({
                error: "This artifact was changed in another edit. Your draft was not saved; reload the latest version and reconcile your changes.",
                code: "ARTIFACT_VERSION_CONFLICT",
                currentVersion: current.current_version,
              }, { status: 409 });
            }
          } else {
            const mimeType = text(body.mimeType, 120) || (kind === "code" ? "text/plain" : kind === "data" ? "application/json" : "text/markdown");
            const artifactKey = text(body.artifactKey, 160) || null;
            const filePath = text(body.filePath, 512) || null;
            const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
              ? body.metadata as Record<string, unknown>
              : {};
            result = await db.from("artifacts").insert({
              user_id: uid,
              project_id: projectId,
              title,
              kind,
              content,
              artifact_key: artifactKey,
              file_path: filePath,
              mime_type: mimeType,
              metadata,
            }).select("id,user_id,project_id,title,kind,content,artifact_key,file_path,mime_type,metadata,current_version,created_at,updated_at").single();
            if (result.error || !result.data) {
              console.error("[MIRADGE artifact create]", result.error?.code, result.error?.message);
              return Response.json({ error: "Could not create artifact." }, { status: 500 });
            }
          }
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
          const taskKind = body.taskKind === "reminder" ? "reminder" : body.taskKind === "device" ? "device" : "schedule";
          const targetPlatform = taskKind === "device" ? (body.targetPlatform === "android" ? "android" : body.targetPlatform === "desktop" ? "desktop" : null) : null;
          if (taskKind === "device" && !targetPlatform) return Response.json({ error: "Choose the phone or the PC for a device schedule." }, { status: 400 });
          const rawScheduleType = text(body.scheduleType, 20);
          if (!["once", "hourly", "daily", "weekly"].includes(rawScheduleType)) {
            return Response.json({ error: "Choose once, hourly, daily, or weekly scheduling." }, { status: 400 });
          }
          const scheduleType = rawScheduleType as ScheduleFrequency;
          const scheduleTime = text(body.scheduleTime, 20) || "09:00";
          const scheduleDate = text(body.scheduleDate, 10);
          const scheduleTimezone = text(body.scheduleTimezone, 80) || "UTC";
          const scheduleDay = scheduleType === "weekly" ? Number(body.scheduleDay) : null;
          if (!name || !goal) return Response.json({ error: "Schedule name and goal required" }, { status: 400 });
          if (scheduleType === "weekly" &&
            (body.scheduleDay === undefined || body.scheduleDay === null || body.scheduleDay === "" ||
              !Number.isInteger(scheduleDay) || (scheduleDay as number) < 0 || (scheduleDay as number) > 6)) {
            return Response.json({ error: "Choose a day of the week for a weekly schedule." }, { status: 400 });
          }

          let nextRunAt: string;
          try {
            nextRunAt = nextScheduledRun({
              type: scheduleType,
              time: scheduleTime,
              timeZone: scheduleTimezone,
              dayOfWeek: scheduleDay,
              date: scheduleDate || null,
            });
          } catch (error) {
            return Response.json({
              error: error instanceof Error ? error.message : "Invalid schedule time or timezone.",
            }, { status: 400 });
          }

          const { data, error } = await supabaseAdmin.from("scheduled_agents").insert({
            user_id: uid,
            name,
            goal,
            task_kind: taskKind,
            target_platform: targetPlatform,
            schedule_type: scheduleType,
            schedule_time: scheduleTime,
            schedule_timezone: scheduleTimezone,
            schedule_day: scheduleDay,
            enabled: true,
            next_run_at: nextRunAt,
            last_run_status: "never",
            last_run_error: null,
          }).select("id,name,goal,task_kind,target_platform,schedule_type,schedule_time,schedule_timezone,schedule_day,enabled,last_run_at,last_run_status,last_run_error,next_run_at,created_at,updated_at").single();
          if (error || !data) return Response.json({ error: "Could not create schedule" }, { status: 500 });
          await logActivity(uid, "schedule", "created", `Scheduled ${name}`, {
            scheduleType,
            scheduleTime,
            scheduleTimezone,
            scheduleDay,
            nextRunAt,
          });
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
          const { data, error } = await supabaseAdmin.from("scheduled_agents")
            .select("enabled,schedule_type,schedule_time,schedule_timezone,schedule_day,next_run_at")
            .eq("id", id).eq("user_id", uid).single();
          if (error || !data) return Response.json({ error: "Schedule not found" }, { status: 404 });
          const next = !data.enabled;
          let nextRunAt = new Date().toISOString();
          if (next) {
            if (data.schedule_type === "once") {
              if (!data.next_run_at || new Date(data.next_run_at).getTime() <= Date.now() + 30_000) {
                return Response.json({ error: "This one-time task is in the past. Edit it and choose a future date and time." }, { status: 400 });
              }
              nextRunAt = data.next_run_at;
            } else {
              try {
                nextRunAt = nextScheduledRun({
                  type: data.schedule_type as ScheduleFrequency,
                  time: data.schedule_time || "00:00",
                  timeZone: data.schedule_timezone || "UTC",
                  dayOfWeek: data.schedule_day,
                });
              } catch (error) {
                return Response.json({
                  error: error instanceof Error ? error.message : "Could not calculate the next run.",
                }, { status: 400 });
              }
            }
          }
          const { data: updated, error: updateError } = await supabaseAdmin.from("scheduled_agents")
            .update({ enabled: next, updated_at: new Date().toISOString(), next_run_at: nextRunAt })
            .eq("id", id).eq("user_id", uid)
            .select("id,name,goal,task_kind,schedule_type,schedule_time,schedule_timezone,schedule_day,enabled,last_run_at,last_run_status,last_run_error,next_run_at,created_at,updated_at").single();
          if (updateError || !updated) return Response.json({ error: "Could not update schedule" }, { status: 500 });
          await logActivity(uid, "schedule", next ? "enabled" : "disabled", `${next ? "Enabled" : "Disabled"} ${updated.name}`);
          return Response.json({ schedule: updated });
        }
        if (action === "update_schedule" && id) {
          const name = text(body.name, 120);
          const goal = text(body.goal, LIMITS.messageChars);
          const rawScheduleType = text(body.scheduleType, 20);
          const taskKind = body.taskKind === "reminder" ? "reminder" : "schedule";
          if (!name || !goal) return Response.json({ error: "A title and instruction are required." }, { status: 400 });
          if (!["once", "hourly", "daily", "weekly"].includes(rawScheduleType)) {
            return Response.json({ error: "Choose once, hourly, daily, or weekly scheduling." }, { status: 400 });
          }
          const scheduleType = rawScheduleType as ScheduleFrequency;
          const scheduleTime = text(body.scheduleTime, 20) || "09:00";
          const scheduleDate = text(body.scheduleDate, 10);
          const scheduleTimezone = text(body.scheduleTimezone, 80) || "UTC";
          const scheduleDay = scheduleType === "weekly" ? Number(body.scheduleDay) : null;
          if (scheduleType === "weekly" &&
            (body.scheduleDay === undefined || body.scheduleDay === null || body.scheduleDay === "" ||
              !Number.isInteger(scheduleDay) || (scheduleDay as number) < 0 || (scheduleDay as number) > 6)) {
            return Response.json({ error: "Choose a day of the week for a weekly schedule." }, { status: 400 });
          }

          let nextRunAt: string;
          try {
            nextRunAt = nextScheduledRun({
              type: scheduleType,
              date: scheduleDate || null,
              time: scheduleTime,
              timeZone: scheduleTimezone,
              dayOfWeek: scheduleDay,
            });
          } catch (error) {
            return Response.json({
              error: error instanceof Error ? error.message : "Invalid schedule time, date, or timezone.",
            }, { status: 400 });
          }

          const { data, error } = await supabaseAdmin.from("scheduled_agents")
            .update({
              name,
              goal,
              schedule_type: scheduleType,
              schedule_time: scheduleTime,
              schedule_timezone: scheduleTimezone,
              schedule_day: scheduleDay,
              enabled: true,
              next_run_at: nextRunAt,
              last_run_at: null,
              last_run_status: "never",
              last_run_error: null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", id)
            .eq("user_id", uid)
            .eq("task_kind", taskKind)
            .select("id,name,goal,task_kind,schedule_type,schedule_time,schedule_timezone,schedule_day,enabled,last_run_at,last_run_status,last_run_error,next_run_at,created_at,updated_at")
            .maybeSingle();
          if (error || !data) return Response.json({ error: "Could not update scheduled task." }, { status: 500 });
          await logActivity(uid, taskKind, "updated", "Updated scheduled item " + name, { scheduleType, scheduleTime, scheduleTimezone, scheduleDay, nextRunAt });
          return Response.json({ schedule: data });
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
        else if (action === "schedule" || action === "reminder") await supabaseAdmin.from("scheduled_agents").delete().eq("id", id).eq("user_id", uid).eq("task_kind", action === "reminder" ? "reminder" : "schedule");
        else return Response.json({ error: "Unknown delete action" }, { status: 400 });

        await logActivity(uid, "workspace", "deleted", `Deleted ${action}`);
        return Response.json({ ok: true });
      },
    },
  },
});
