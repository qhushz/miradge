import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  const separator = value.indexOf(" ");
  return separator > 0 && value.slice(0, separator).toLowerCase() === "bearer"
    ? value.slice(separator + 1).trim() || null
    : null;
}

async function userId(request: Request): Promise<string | null> {
  const token = bearer(request);
  if (!token) return null;
  // Paired PCs authenticate with their opaque device token, so the desktop brain can hand work to the phone.
  if (token.split(".").length !== 3) {
    const { data: device } = await (supabaseAdmin as any).from("agent_devices")
      .select("user_id,name,revoked_at,expires_at").eq("token_hash", createHash("sha256").update(token).digest("hex")).maybeSingle();
    if (!device || device.revoked_at || /pending$/.test(String(device.name)) || (device.expires_at && Date.parse(device.expires_at) <= Date.now())) return null;
    return device.user_id as string;
  }
  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    return error ? null : data.user?.id ?? null;
  } catch {
    return null;
  }
}

const noStore = { headers: { "Cache-Control": "no-store" } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/api/agent/fabric")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });
        const db = supabaseAdmin as any;
        const wantedTask = new URL(request.url).searchParams.get("taskId");
        if (wantedTask) {
          if (!UUID.test(wantedTask)) return Response.json({ error: "Invalid taskId." }, { status: 400, ...noStore });
          const { data: task } = await db.from("agent_tasks").select("id,status,result,error,updated_at").eq("id", wantedTask).eq("user_id", uid).maybeSingle();
          if (!task) return Response.json({ error: "Task not found." }, { status: 404, ...noStore });
          return Response.json({ task }, noStore);
        }
        const { data, error } = await db.from("agent_devices")
          .select("id,name,platform,capabilities,last_seen_at,created_at,expires_at,revoked_at")
          .eq("user_id", uid)
          .order("last_seen_at", { ascending: false, nullsFirst: false })
          .limit(50);
        if (error) return Response.json({ error: "Could not load paired devices." }, { status: 500, ...noStore });
        const now = Date.now();
        const devices = (data ?? []).map((device: Record<string, unknown>) => {
          const seen = typeof device.last_seen_at === "string" ? Date.parse(device.last_seen_at) : 0;
          const expiry = typeof device.expires_at === "string" ? Date.parse(device.expires_at) : Infinity;
          return {
            ...device,
            online: Boolean(!device.revoked_at && seen && now - seen < 90_000 && expiry > now),
            last_seen_at: device.last_seen_at ?? null,
          };
        });
        return Response.json({ devices }, noStore);
      },

      POST: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });
        let body: { taskId?: unknown; targetDeviceId?: unknown; goal?: unknown; title?: unknown; mode?: unknown };
        try { body = await request.json(); }
        catch { return Response.json({ error: "Invalid JSON" }, { status: 400, ...noStore }); }
        if (typeof body.targetDeviceId !== "string" || !UUID.test(body.targetDeviceId)) {
          return Response.json({ error: "Valid targetDeviceId is required." }, { status: 400, ...noStore });
        }

        const db = supabaseAdmin as any;
        const { data: device, error: deviceError } = await db.from("agent_devices")
          .select("id,name,platform,last_seen_at,expires_at,revoked_at")
          .eq("id", body.targetDeviceId).eq("user_id", uid).maybeSingle();
        if (deviceError || !device || device.revoked_at || (device.expires_at && Date.parse(device.expires_at) <= Date.now())) {
          return Response.json({ error: "Target device is not paired or has expired." }, { status: 404, ...noStore });
        }
        const platform = String(device.platform || "unknown");
        const seenAt = device.last_seen_at ? Date.parse(device.last_seen_at) : 0;
        if (!seenAt || Date.now() - seenAt >= 90_000) {
          return Response.json({ error: "Target device is offline. Open MIRADGE on that device and try again." }, { status: 409, ...noStore });
        }
        const compatibleKind = platform === "chrome" ? "browser" : ["desktop", "android"].includes(platform) ? "desktop" : null;
        if (!compatibleKind) return Response.json({ error: "This device cannot receive agent tasks." }, { status: 409, ...noStore });
        const dispatch = {
          mode: "paired_device",
          targetDeviceId: device.id,
          targetPlatform: platform,
          dispatchedAt: new Date().toISOString(),
        };

        // New control-plane tasks are created already targeted. They are never
        // briefly exposed in the legacy unassigned queue between create and handoff.
        if (body.taskId === undefined) {
          const goal = typeof body.goal === "string" ? body.goal.trim() : "";
          if (!goal || goal.length > 4000) {
            return Response.json({ error: "Task goal must contain 1 to 4,000 characters." }, { status: 400, ...noStore });
          }
          const title = typeof body.title === "string" && body.title.trim()
            ? body.title.trim().slice(0, 200)
            : goal.slice(0, 200);
          // How much freedom the agent gets: preview = plan only, ask = confirm every action, auto = normal rules.
          const mode = body.mode === "preview" || body.mode === "ask" ? body.mode : "auto";
          const { data: created, error: createError } = await db.from("agent_tasks")
            .insert({
              user_id: uid,
              kind: compatibleKind,
              title,
              instructions: { goal, actions: [], dispatch, mode },
              status: "pending",
              target_device_id: device.id,
            })
            .select("id,kind,status,title,target_device_id,updated_at")
            .single();
          if (createError || !created) {
            return Response.json({ error: "Could not create a task for the selected device." }, { status: 500, ...noStore });
          }
          return Response.json({ ok: true, task: created, device: { id: device.id, name: device.name, platform } }, { status: 201, ...noStore });
        }

        if (typeof body.taskId !== "string" || !UUID.test(body.taskId)) {
          return Response.json({ error: "Valid taskId is required." }, { status: 400, ...noStore });
        }
        const { data: task, error: taskError } = await db.from("agent_tasks")
          .select("id,kind,status,title,instructions,target_device_id")
          .eq("id", body.taskId).eq("user_id", uid).maybeSingle();
        if (taskError || !task) return Response.json({ error: "Task not found." }, { status: 404, ...noStore });
        const taskCompatible = (platform === "chrome" && task.kind === "browser") ||
          (platform === "desktop" && ["desktop", "code"].includes(task.kind)) ||
          (platform === "android" && task.kind === "desktop");
        if (task.status !== "pending" || !taskCompatible) {
          return Response.json({ error: "Only a pending task compatible with the selected device can be handed off." }, { status: 409, ...noStore });
        }
        const previous = task.instructions && typeof task.instructions === "object" && !Array.isArray(task.instructions)
          ? task.instructions as Record<string, unknown> : {};
        const instructions = { ...previous, dispatch };
        let update = db.from("agent_tasks")
          .update({ target_device_id: device.id, instructions, updated_at: new Date().toISOString() })
          .eq("id", task.id).eq("user_id", uid).eq("status", "pending");
        update = task.target_device_id ? update.eq("target_device_id", task.target_device_id) : update.is("target_device_id", null);
        const { data: updated, error: updateError } = await update
          .select("id,kind,status,title,target_device_id,updated_at").maybeSingle();
        if (updateError || !updated) {
          return Response.json({ error: "Task changed while dispatching. Refresh and try again." }, { status: 409, ...noStore });
        }
        return Response.json({ ok: true, task: updated, device: { id: device.id, name: device.name, platform } }, noStore);
      },
    },
  },
});
