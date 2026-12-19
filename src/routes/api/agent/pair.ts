import { createFileRoute } from "@tanstack/react-router";
import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(value.trim())?.[1] ?? null;
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function userId(request: Request) {
  const token = bearer(request);
  if (!token) return null;
  try {
    const { data } = await supabaseAdmin.auth.getUser(token);
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

const noStore = { headers: { "Cache-Control": "no-store" } };

export const Route = createFileRoute("/api/agent/pair")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });

        const { data, error } = await (supabaseAdmin as any)
          .from("agent_devices")
          .select("id,name,platform,capabilities,created_at,last_seen_at,expires_at,revoked_at")
          .eq("user_id", uid)
          .order("created_at", { ascending: false })
          .limit(50);
        if (error) return Response.json({ error: "Could not load paired devices." }, { status: 500, ...noStore });
        return Response.json({ devices: data ?? [] }, noStore);
      },

      POST: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });

        let body: { name?: unknown; platform?: unknown; capabilities?: unknown } = {};
        try { body = await request.json(); } catch { /* Legacy pair clients send an empty body. */ }
        const platform = ["chrome", "desktop", "android"].includes(String(body.platform)) ? String(body.platform) : "chrome";
        const name = typeof body.name === "string" && body.name.trim().length <= 80 ? body.name.trim() : (platform === "chrome" ? "MIRADGE Chrome Agent" : "MIRADGE Agent");
        const capabilities = body.capabilities && typeof body.capabilities === "object" && !Array.isArray(body.capabilities) ? body.capabilities : {};
        const raw = randomBytes(32).toString("base64url");
        const db = supabaseAdmin as any;
        const { data, error } = await db
          .from("agent_devices")
          .insert({
            user_id: uid,
            name,
            platform,
            capabilities,
            token_hash: hash(raw),
            expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          })
          .select("id,name,platform,capabilities,created_at,expires_at")
          .single();
        if (error || !data) return Response.json({ error: "Could not create agent pairing" }, { status: 500, ...noStore });
        return Response.json({ device: data, token: raw }, noStore);
      },

      DELETE: async ({ request }) => {
        const uid = await userId(request);
        if (!uid) return Response.json({ error: "Unauthorized" }, { status: 401, ...noStore });

        let body: { deviceId?: string };
        try {
          body = await request.json();
        } catch {
          return Response.json({ error: "Invalid JSON" }, { status: 400, ...noStore });
        }
        if (!body.deviceId || typeof body.deviceId !== "string" || body.deviceId.length > 64) {
          return Response.json({ error: "deviceId required" }, { status: 400, ...noStore });
        }

        const { data, error } = await (supabaseAdmin as any)
          .from("agent_devices")
          .update({ revoked_at: new Date().toISOString() })
          .eq("id", body.deviceId)
          .eq("user_id", uid)
          .is("revoked_at", null)
          .select("id")
          .maybeSingle();
        if (error) return Response.json({ error: "Could not revoke device" }, { status: 500, ...noStore });
        if (!data) return Response.json({ error: "Paired device not found or already revoked." }, { status: 404, ...noStore });
        return Response.json({ ok: true }, noStore);
      },
    },
  },
});
