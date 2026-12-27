import { createFileRoute } from "@tanstack/react-router";
import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { createUserSupabaseClient } from "@/lib/miradge/supabase-user.server";

const noStore = { headers: { "Cache-Control": "no-store" } };
const hash = (v: string) => createHash("sha256").update(v).digest("hex");

/** A signed-in user types the code shown in the app; the app's pending sign-in is completed for that user. */
export const Route = createFileRoute("/api/agent/link-approve")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let p: { code?: unknown };
        try { p = await request.json(); } catch { return Response.json({ error: "Invalid code." }, { status: 400, ...noStore }); }
        const code = typeof p.code === "string" ? p.code.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
        if (!/^[A-Z0-9]{8}$/.test(code)) return Response.json({ error: "Enter the 8-character code shown in the app." }, { status: 400, ...noStore });
        const token = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "")?.[1];
        if (!token) return Response.json({ error: "Sign in to MIRADGE first." }, { status: 401, ...noStore });

        let userId: string;
        try {
          const { data, error } = await supabaseAdmin.auth.getUser(token);
          if (error || !data.user) return Response.json({ error: "Your MIRADGE session has expired. Sign in again." }, { status: 401, ...noStore });
          if (!data.user.email_confirmed_at) return Response.json({ error: "Verify your MIRADGE email first." }, { status: 403, ...noStore });
          const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")) as { aal?: string };
          const { data: factors, error: fe } = await createUserSupabaseClient(token).auth.mfa.listFactors();
          if (fe) return Response.json({ error: "Could not verify your sign-in security level." }, { status: 401, ...noStore });
          const hasFactor = [...(factors.totp ?? []), ...(factors.phone ?? [])].some(f => f.status === "verified");
          if (hasFactor && (claims.aal ?? "aal1") !== "aal2") {
            return Response.json({ error: "Complete your authenticator verification on MIRADGE first." }, { status: 403, ...noStore });
          }
          userId = data.user.id;
        } catch {
          return Response.json({ error: "Could not verify your MIRADGE session." }, { status: 401, ...noStore });
        }

        const db = supabaseAdmin as any;
        // Guessing limit per account: 10 tries a minute, then locked for 5 minutes.
        const quota = await db.rpc("consume_auth_attempt_quota", { _subject: "link:" + hash(userId), _per_minute: 10, _free_limit: 10, _lock_seconds: 300 });
        if (quota.error || (quota.data as { allowed?: boolean } | null)?.allowed !== true) {
          return Response.json({ error: "Too many attempts. Wait 5 minutes and get a new code in the app." }, { status: 429, ...noStore });
        }
        // Claim the code exactly once: delete returns the row only to the request that removed it.
        const { data: row } = await db.from("app_link_requests").delete().eq("code", hash(code)).gt("expires_at", new Date().toISOString()).select("challenge,state,kind").maybeSingle();
        if (!row) return Response.json({ error: "That code is wrong or expired. Get a new one in the app." }, { status: 404, ...noStore });

        const handoffCode = randomBytes(32).toString("base64url");
        const { error } = await db.from("agent_devices").insert({
          user_id: userId,
          name: row.kind === "desktop" ? "MIRADGE Desktop · pending" : "MIRADGE Android · pending",
          token_hash: hash(`${handoffCode}.${row.challenge}`),
          expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          capabilities: { pollState: row.state, pollCode: handoffCode },
        });
        if (error) return Response.json({ error: "Could not connect the app. Try again." }, { status: 500, ...noStore });
        return Response.json({ ok: true }, noStore);
      },
    },
  },
});
