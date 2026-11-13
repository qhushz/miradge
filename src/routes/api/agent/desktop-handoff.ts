import { createFileRoute } from "@tanstack/react-router";
import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { createUserSupabaseClient } from "@/lib/miradge/supabase-user.server";

function bearer(request: Request): string | null {
  return /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "")?.[1] ?? null;
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

const noStore = { headers: { "Cache-Control": "no-store" } };

export const Route = createFileRoute("/api/agent/desktop-handoff")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = bearer(request);
        if (!token) return Response.json({ error: "Sign in to MIRADGE before connecting this desktop." }, { status: 401, ...noStore });
        let user;
        try {
          const { data, error } = await supabaseAdmin.auth.getUser(token);
          if (error || !data.user) return Response.json({ error: "Your MIRADGE session has expired. Sign in again." }, { status: 401, ...noStore });
          user = data.user;
          if (!user.email_confirmed_at) {
            return Response.json({ error: "Verify your MIRADGE email before connecting this desktop." }, { status: 403, ...noStore });
          }
          const userClient = createUserSupabaseClient(token);
          const { data: assurance, error: assuranceError } = await userClient.auth.mfa.getAuthenticatorAssuranceLevel();
          if (assuranceError) {
            return Response.json({ error: "Could not verify your MIRADGE sign-in security level." }, { status: 401, ...noStore });
          }
          if (assurance?.nextLevel === "aal2" && assurance.currentLevel !== "aal2") {
            return Response.json({ error: "Complete your authenticator verification on MIRADGE before connecting this desktop." }, { status: 403, ...noStore });
          }
        } catch {
          return Response.json({ error: "Could not verify your MIRADGE session." }, { status: 401, ...noStore });
        }

        const handoffCode = randomBytes(32).toString("base64url");
        const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
        const { data, error } = await (supabaseAdmin as any).from("agent_devices").insert({
          user_id: user.id,
          name: "MIRADGE Desktop · pending",
          token_hash: hash(handoffCode),
          expires_at: expiresAt,
        }).select("id").single();
        if (error || !data?.id) return Response.json({ error: "Could not authorize this desktop. Try again." }, { status: 500, ...noStore });
        return Response.json({ handoffCode, expiresAt }, noStore);
      },
    },
  },
});
