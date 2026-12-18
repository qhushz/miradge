import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  return /^Bearer\\s+(.+)$/i.exec(value.trim())?.[1] ?? null;
}

async function userId(request: Request): Promise<string | null> {
  const token = bearer(request);
  if (!token) return null;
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
        const { data, error } = await db.from("agent_devices")
          .select("id,name,platform,capabilities,last_seen_at,created_at,expires_at,revoked_at")
          .eq("user_id", uid)
          .is("revoked_at", null)
          .order("last_seen_at", { ascending: false, nullsFirst: false })
          .limit(50);
        if (error) return Response.json({ error: "Could not load paired devices." }, { status: 500, ...noStore });
        const now = Date.now();
        const devices = (data ?? []).map((device: Record<string, unknown>) => {
          const seen = typeof device.last_seen_at === "string" ? Date.parse(device.last_seen_at) : 0;
          const expiry = typeof device.expires_at === "string" ? Date.parse(device.expires_at) : Infinity;
          return {
            ...device,
            online: Boolean(seen && now - seen < 90_000 && expiry > now),
            last_seen_at: device.last_seen_at ?? null,
          };
        });
        return Response.json({ devices }, noStore);
      },

      POST: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });
        let body: { taskId?: unknown; targetDeviceId?: unknown };
        try { body = await request.json(); }
        catch { return Response.json({ error: "Invalid JSON" }, { status: 400, ...noStore }); }
        if (typeof body.taskId !== "string" || !UUID.test(body.taskId) ||
            typeof body.targetDeviceId !== "string" || !UUID.test(body.targetDeviceId)) {
          return Response.json({ error: "Valid taskId and targetDeviceId are required." }, { status: 400, ...noStore });
        }

        const db = supabaseAdmin as any;
        const [{ data: device, error: deviceError }, { data: task, error: taskError }] = await Promise.all([
          db.from("agent_devices").select("id,name,platform,last_seen_at,expires_at,revoked_at")
            .eq("id", body.targetDeviceId).eq("user_id", uid).maybeSingle(),
          db.from("agent_tasks").select("id,kind,status,title,instructions")
            .eq("id", body.taskId).eq("user_id", uid).maybeSingle(),
        ]);
        if (deviceError || !device || device.revoked_at || (device.expires_at && Date.parse(device.expires_at) <= Date.now())) {
          return Response.json({ error: "Target device is not paired or has expired." }, { status: 404, ...noStore });
        }
        if (taskError || !task) return Response.json({ error: "Task not found." }, { status: 404, ...noStore });
        if (task.status !== "pending") {
          return Response.json({ error: "Only a pending task can be handed to another device. Re-queue it first." }, { status: 409, ...noStore });
        }

        const platform = String(device.platform || "unknown");
        const compatible = (platform === "chrome" && task.kind === "browser") ||
          (platform === "desktop" && ["desktop", "code"].includes(task.kind));
        if (!compatible) {
          const reason = platform === "android"
            ? "Android task execution is not yet connected to the shared cross-device queue."
            : "This task type is not supported by the selected device.";
          return Response.json({ error: reason }, { status: 409, ...noStore });
        }
        const seenAt = device.last_seen_at ? Date.parse(device.last_seen_at) : 0;
        if (!seenAt || Date.now() - seenAt >= 90_000) {
          return Response.json({ error: "Target device is offline. Open MIRADGE on that device and try again." }, { status: 409, ...noStore });
        }

        const previous = task.instructions && typeof task.instructions === "object" && !Array.isArray(task.instructions)
          ? task.instructions as Record<string, unknown> : {};
        const instructions = {
          ...previous,
          dispatch: { mode: "paired_device", targetDeviceId: device.id, targetPlatform: platform, dispatchedAt: new Date().toISOString() },
        };
        const { data: updated, error: updateError } = await db.from("agent_tasks")
          .update({ target_device_id: device.id, instructions, updated_at: new Date().toISOString() })
          .eq("id", task.id).eq("user_id", uid).eq("status", "pending")
          .select("id,kind,status,title,target_device_id,updated_at").maybeSingle();
        if (updateError || !updated) {
          return Response.json({ error: "Task changed while dispatching. Refresh and try again." }, { status: 409, ...noStore });
        }
        return Response.json({ ok: true, task: updated, device: { id: device.id, name: device.name, platform } }, noStore);
      },
    },
  },
});
