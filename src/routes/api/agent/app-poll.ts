import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const noStore = { headers: { "Cache-Control": "no-store" } };

/**
 * The Android app asks "has the sign-in I started finished?". It must know both the state it generated and the
 * PKCE verifier, so nobody else can collect the code. The code is handed out once and cleared from the row.
 */
export const Route = createFileRoute("/api/agent/app-poll")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let p: { state?: unknown; verifier?: unknown };
        try { p = await request.json(); } catch { return Response.json({ error: "Invalid request." }, { status: 400, ...noStore }); }
        if (typeof p.state !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(p.state) ||
            typeof p.verifier !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(p.verifier)) {
          return Response.json({ error: "Invalid request." }, { status: 400, ...noStore });
        }
        const challenge = createHash("sha256").update(p.verifier).digest("base64url");
        const db = supabaseAdmin as any;
        const { data: rows } = await db.from("agent_devices")
          .select("id,token_hash,capabilities")
          .in("name", ["MIRADGE Android · pending", "MIRADGE Desktop · pending"]).is("revoked_at", null)
          .gt("expires_at", new Date().toISOString())
          .contains("capabilities", { pollState: p.state })
          .order("created_at", { ascending: false }).limit(3);
        for (const row of rows ?? []) {
          const code = row.capabilities?.pollCode;
          if (typeof code !== "string") continue;
          if (row.token_hash !== createHash("sha256").update(`${code}.${challenge}`).digest("hex")) continue;
          await db.from("agent_devices").update({ capabilities: {} }).eq("id", row.id);
          return Response.json({ handoffCode: code }, noStore);
        }
        return new Response(null, { status: 204, ...noStore });
      },
    },
  },
});
