import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

const noStore = { headers: { "Cache-Control": "no-store" } };
const fail = (message: string, status = 400) => Response.json({ error: message }, { status, ...noStore });

/**
 * Last step of "sign in with Google/email in the browser, then return to the MIRADGE app".
 * The app proves it started the sign-in (PKCE verifier), the one-time handoff is consumed, and the page gets a
 * one-time token it can turn into a normal session. No refresh token ever travels through a link.
 */
export const Route = createFileRoute("/api/agent/app-session")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: unknown;
        try { body = await request.json(); } catch { return fail("Invalid app sign-in."); }
        const p = (body && typeof body === "object" ? body : {}) as { handoffCode?: unknown; verifier?: unknown };
        if (typeof p.handoffCode !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(p.handoffCode) ||
            typeof p.verifier !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(p.verifier)) {
          return fail("App sign-in is invalid or expired. Sign in again.");
        }
        const challenge = createHash("sha256").update(p.verifier).digest("base64url");
        const db = supabaseAdmin as any;
        // Consume the handoff: deleting it makes it single use.
        const { data, error } = await db.from("agent_devices")
          .delete()
          .eq("token_hash", hash(`${p.handoffCode}.${challenge}`))
          .eq("name", "MIRADGE Android · pending")
          .is("revoked_at", null)
          .gt("expires_at", new Date().toISOString())
          .select("user_id")
          .maybeSingle();
        if (error || !data?.user_id) return fail("App sign-in was already used or has expired. Sign in again.", 401);

        const { data: userData, error: userError } = await supabaseAdmin.auth.admin.getUserById(data.user_id);
        const email = userData?.user?.email;
        if (userError || !email || !userData.user.email_confirmed_at) return fail("Could not finish app sign-in.", 401);
        const { data: link, error: linkError } = await supabaseAdmin.auth.admin.generateLink({ type: "magiclink", email });
        const tokenHash = link?.properties?.hashed_token;
        if (linkError || !tokenHash) return fail("Could not finish app sign-in.", 500);
        return Response.json({ tokenHash }, noStore);
      },
    },
  },
});
