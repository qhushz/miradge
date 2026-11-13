import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

const noStore = { headers: { "Cache-Control": "no-store" } };

export const Route = createFileRoute("/api/agent/desktop-revoke")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const raw = /^Bearer\\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "")?.[1] ?? "";
        if (!raw || raw.length > 4096) return Response.json({ error: "Desktop session not found." }, { status: 401, ...noStore });
        const { data, error } = await (supabaseAdmin as any).from("agent_devices")
          .update({ revoked_at: new Date().toISOString() })
          .eq("token_hash", hash(raw))
          .eq("name", "MIRADGE Desktop")
          .is("revoked_at", null)
          .select("id")
          .maybeSingle();
        if (error) return Response.json({ error: "Could not revoke this desktop session." }, { status: 500, ...noStore });
        if (!data?.id) return Response.json({ error: "Desktop session is already revoked or expired." }, { status: 404, ...noStore });
        return Response.json({ ok: true }, noStore);
      },
    },
  },
});
