import { createFileRoute } from "@tanstack/react-router";
import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

const noStore = { headers: { "Cache-Control": "no-store" } };

export const Route = createFileRoute("/api/agent/desktop-activate")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: unknown;
        try { body = await request.json(); } catch {
          return Response.json({ error: "Invalid desktop authorization." }, { status: 400, ...noStore });
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return Response.json({ error: "Desktop authorization is invalid or expired. Sign in again." }, { status: 400, ...noStore });
        }
        const payload = body as { handoffCode?: unknown; verifier?: unknown };
        if (typeof payload.handoffCode !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(payload.handoffCode) || typeof payload.verifier !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(payload.verifier)) {
          return Response.json({ error: "Desktop authorization is invalid or expired. Sign in again." }, { status: 400, ...noStore });
        }

        const codeChallenge = createHash("sha256").update(payload.verifier as string).digest("base64url");
        const now = new Date();
        const permanentToken = randomBytes(32).toString("base64url");
        const { data, error } = await (supabaseAdmin as any).from("agent_devices")
          .update({
            name: "MIRADGE Desktop",
            platform: "desktop",
            capabilities: { taskKinds: ["desktop", "code"], browserBridge: true, localExecution: true },
            token_hash: hash(permanentToken),
            expires_at: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          })
          .eq("token_hash", hash(`${payload.handoffCode}.${codeChallenge}`))
          .eq("name", "MIRADGE Desktop · pending")
          .is("revoked_at", null)
          .gt("expires_at", now.toISOString())
          .select("id")
          .maybeSingle();

        if (error || !data?.id) {
          return Response.json({ error: "Desktop authorization was already used or has expired. Sign in again." }, { status: 401, ...noStore });
        }
        return Response.json({ token: permanentToken, deviceId: data.id }, noStore);
      },
    },
  },
});
