import { createFileRoute } from "@tanstack/react-router";
import { createHash, randomInt } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const noStore = { headers: { "Cache-Control": "no-store" } };
// No look-alike characters (0/O, 1/I/L) so a code is easy to read off a phone and type on a computer.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Codes are stored only as SHA-256 hashes, so reading the table never reveals a usable code. The app asks for a short code to type at miradge.in/link. It holds the PKCE challenge + poll state for it. */
export const Route = createFileRoute("/api/agent/link-start")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let p: { challenge?: unknown; state?: unknown; kind?: unknown };
        try { p = await request.json(); } catch { return Response.json({ error: "Invalid request." }, { status: 400, ...noStore }); }
        if (typeof p.challenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(p.challenge) ||
            typeof p.state !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(p.state)) {
          return Response.json({ error: "Invalid request." }, { status: 400, ...noStore });
        }
        const db = supabaseAdmin as any;
        const since = new Date(Date.now() - 60_000).toISOString();
        const { count } = await db.from("app_link_requests").select("code", { count: "exact", head: true }).gt("created_at", since);
        if ((count ?? 0) >= 60) return Response.json({ error: "Busy. Try again in a minute." }, { status: 429, ...noStore });
        await db.from("app_link_requests").delete().lt("expires_at", new Date().toISOString());
        for (let attempt = 0; attempt < 5; attempt++) {
          let code = "";
          for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)];
          const { error } = await db.from("app_link_requests").insert({ code: createHash("sha256").update(code).digest("hex"), challenge: p.challenge, state: p.state, kind: p.kind === "desktop" ? "desktop" : "android" });
          if (!error) return Response.json({ code: code.slice(0, 4) + "-" + code.slice(4), expiresInSeconds: 600 }, noStore);
        }
        return Response.json({ error: "Could not create a code. Try again." }, { status: 500, ...noStore });
      },
    },
  },
});
