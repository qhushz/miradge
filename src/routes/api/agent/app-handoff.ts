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

export const Route = createFileRoute("/api/agent/app-handoff")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: unknown;
        try { body = await request.json(); } catch {
          return Response.json({ error: "Invalid app sign-in challenge." }, { status: 400, ...noStore });
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return Response.json({ error: "Invalid app sign-in challenge." }, { status: 400, ...noStore });
        }
        const codeChallenge = (body as { codeChallenge?: unknown }).codeChallenge;
        if (typeof codeChallenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) {
          return Response.json({ error: "Invalid app sign-in challenge." }, { status: 400, ...noStore });
        }
        const pollState = (body as { state?: unknown }).state;
        const statePoll = typeof pollState === "string" && /^[A-Za-z0-9_-]{40,64}$/.test(pollState) ? pollState : null;
        const token = bearer(request);
        if (!token) return Response.json({ error: "Sign in to MIRADGE before signing in to the MIRADGE app." }, { status: 401, ...noStore });
        let user;
        try {
          const { data, error } = await supabaseAdmin.auth.getUser(token);
          if (error || !data.user) return Response.json({ error: "Your MIRADGE session has expired. Sign in again." }, { status: 401, ...noStore });
          user = data.user;
          if (!user.email_confirmed_at) {
            return Response.json({ error: "Verify your MIRADGE email before signing in to the MIRADGE app." }, { status: 403, ...noStore });
          }
          const jwtParts = token.split(".");
          if (jwtParts.length !== 3) return Response.json({ error: "Invalid MIRADGE session." }, { status: 401, ...noStore });
          const claims = JSON.parse(Buffer.from(jwtParts[1], "base64url").toString("utf8")) as { aal?: string };
          const userClient = createUserSupabaseClient(token);
          const { data: factors, error: factorsError } = await userClient.auth.mfa.listFactors();
          if (factorsError) {
            return Response.json({ error: "Could not verify your MIRADGE sign-in security level." }, { status: 401, ...noStore });
          }
          const hasVerifiedFactor = [...(factors.totp ?? []), ...(factors.phone ?? [])].some(factor => factor.status === "verified");
          if (hasVerifiedFactor && (claims.aal ?? "aal1") !== "aal2") {
            return Response.json({ error: "Complete your authenticator verification on MIRADGE before signing in to the MIRADGE app." }, { status: 403, ...noStore });
          }
        } catch {
          return Response.json({ error: "Could not verify your MIRADGE session." }, { status: 401, ...noStore });
        }

        const handoffCode = randomBytes(32).toString("base64url");
        const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
        const { data, error } = await (supabaseAdmin as any).from("agent_devices").insert({
          user_id: user.id,
          name: "MIRADGE Android · pending",
          token_hash: hash(`${handoffCode}.${codeChallenge}`),
          expires_at: expiresAt,
          // Lets the app that started this sign-in collect the code by polling, so it does not depend on the
          // browser jumping back. The code is useless without the app's secret verifier and lives 5 minutes.
          ...(statePoll ? { capabilities: { pollState: statePoll, pollCode: handoffCode } } : {}),
        }).select("id").single();
        if (error || !data?.id) return Response.json({ error: "Could not sign in to the app. Try again." }, { status: 500, ...noStore });
        return Response.json({ handoffCode, expiresAt }, noStore);
      },
    },
  },
});
