import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

// Phone <-> PC file send. Callers are paired devices (opaque device token). Files sit in a private bucket and are
// handed out only as short-lived signed URLs; an item is deleted as soon as the receiving device confirms it.
const BUCKET = "miradge-transfers";
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_OPEN = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const noStore = { headers: { "Cache-Control": "no-store" } };
const BLOCKED_EXT = /\.(exe|msi|bat|cmd|ps1|vbs|js|jse|scr|com|pif|lnk|dll|apk|jar|sh)$/i;

type Caller = { userId: string; deviceId: string };

async function caller(request: Request): Promise<Caller | null> {
  const value = request.headers.get("authorization") ?? "";
  const sep = value.indexOf(" ");
  if (sep <= 0 || value.slice(0, sep).toLowerCase() !== "bearer") return null;
  const token = value.slice(sep + 1).trim();
  if (!token || token.split(".").length === 3) return null; // device tokens only
  const { data: device } = await (supabaseAdmin as any).from("agent_devices")
    .select("id,user_id,name,revoked_at,expires_at").eq("token_hash", createHash("sha256").update(token).digest("hex")).maybeSingle();
  if (!device || device.revoked_at || /pending$/.test(String(device.name)) || (device.expires_at && Date.parse(device.expires_at) <= Date.now())) return null;
  return { userId: device.user_id as string, deviceId: device.id as string };
}

export function safeName(raw: unknown): string {
  const base = String(raw ?? "").split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, "").replace(/^\.+/, "").trim().slice(0, 120);
  return cleaned || "file";
}

export const Route = createFileRoute("/api/agent/transfer")({
  server: {
    handlers: {
      // Start a send: returns a one-time upload URL.
      POST: async ({ request }) => {
        const me = await caller(request);
        if (!me) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });
        let body: { toDeviceId?: unknown; name?: unknown; size?: unknown; mime?: unknown };
        try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON" }, { status: 400, ...noStore }); }
        const size = Number(body.size);
        if (!Number.isFinite(size) || size < 1 || size > MAX_BYTES) return Response.json({ error: "Files up to 25 MB can be sent." }, { status: 400, ...noStore });
        if (typeof body.toDeviceId !== "string" || !UUID.test(body.toDeviceId) || body.toDeviceId === me.deviceId) {
          return Response.json({ error: "Pick another paired device." }, { status: 400, ...noStore });
        }
        const name = safeName(body.name);
        if (BLOCKED_EXT.test(name)) return Response.json({ error: "Programs and scripts cannot be sent." }, { status: 400, ...noStore });
        const mime = typeof body.mime === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(body.mime) ? body.mime.slice(0, 100) : "application/octet-stream";
        const db = supabaseAdmin as any;
        const { data: target } = await db.from("agent_devices").select("id,revoked_at,expires_at").eq("id", body.toDeviceId).eq("user_id", me.userId).maybeSingle();
        if (!target || target.revoked_at || (target.expires_at && Date.parse(target.expires_at) <= Date.now())) {
          return Response.json({ error: "That device is not paired." }, { status: 404, ...noStore });
        }
        const { count } = await db.from("miradge_transfers").select("id", { count: "exact", head: true })
          .eq("user_id", me.userId).in("status", ["uploading", "ready"]).gt("expires_at", new Date().toISOString());
        if ((count ?? 0) >= MAX_OPEN) return Response.json({ error: "Too many files waiting. Receive them first." }, { status: 429, ...noStore });
        const { data: row, error } = await db.from("miradge_transfers")
          .insert({ user_id: me.userId, from_device: me.deviceId, to_device: target.id, name, size, mime }).select("id").single();
        if (error || !row) return Response.json({ error: "Could not start the transfer." }, { status: 500, ...noStore });
        const path = `${me.userId}/${row.id}`;
        const { data: signed, error: signError } = await supabaseAdmin.storage.from(BUCKET).createSignedUploadUrl(path);
        if (signError || !signed) return Response.json({ error: "Could not prepare the upload." }, { status: 500, ...noStore });
        return Response.json({ id: row.id, uploadUrl: signed.signedUrl }, { status: 201, ...noStore });
      },

      // Upload finished: make it visible to the receiver.
      PUT: async ({ request }) => {
        const me = await caller(request);
        if (!me) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });
        let body: { id?: unknown };
        try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON" }, { status: 400, ...noStore }); }
        if (typeof body.id !== "string" || !UUID.test(body.id)) return Response.json({ error: "Invalid id." }, { status: 400, ...noStore });
        const { data } = await (supabaseAdmin as any).from("miradge_transfers").update({ status: "ready" })
          .eq("id", body.id).eq("user_id", me.userId).eq("from_device", me.deviceId).eq("status", "uploading").select("id").maybeSingle();
        return data ? Response.json({ ok: true }, noStore) : Response.json({ error: "Transfer not found." }, { status: 404, ...noStore });
      },

      // Incoming files for this device, each with a 10-minute download URL.
      GET: async ({ request }) => {
        const me = await caller(request);
        if (!me) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });
        const db = supabaseAdmin as any;
        const now = new Date().toISOString();
        // Housekeeping: anything past its 24 h life is removed.
        const { data: old } = await db.from("miradge_transfers").select("id").eq("user_id", me.userId).lt("expires_at", now).neq("status", "expired").limit(50);
        if (old?.length) {
          await supabaseAdmin.storage.from(BUCKET).remove(old.map((o: { id: string }) => `${me.userId}/${o.id}`));
          await db.from("miradge_transfers").update({ status: "expired" }).in("id", old.map((o: { id: string }) => o.id));
        }
        const { data: rows } = await db.from("miradge_transfers").select("id,name,size,mime,created_at")
          .eq("user_id", me.userId).eq("to_device", me.deviceId).eq("status", "ready").gt("expires_at", now).order("created_at").limit(10);
        const files = [] as Array<Record<string, unknown>>;
        for (const row of rows ?? []) {
          const { data: url } = await supabaseAdmin.storage.from(BUCKET).createSignedUrl(`${me.userId}/${row.id}`, 600);
          if (url) files.push({ ...row, downloadUrl: url.signedUrl });
        }
        return Response.json({ files }, noStore);
      },

      // Receiver confirms: the file is deleted from the cloud.
      DELETE: async ({ request }) => {
        const me = await caller(request);
        if (!me) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });
        const id = new URL(request.url).searchParams.get("id") ?? "";
        if (!UUID.test(id)) return Response.json({ error: "Invalid id." }, { status: 400, ...noStore });
        const { data } = await (supabaseAdmin as any).from("miradge_transfers").update({ status: "received" })
          .eq("id", id).eq("user_id", me.userId).eq("to_device", me.deviceId).select("id").maybeSingle();
        if (!data) return Response.json({ error: "Transfer not found." }, { status: 404, ...noStore });
        await supabaseAdmin.storage.from(BUCKET).remove([`${me.userId}/${id}`]);
        return Response.json({ ok: true }, noStore);
      },
    },
  },
});
