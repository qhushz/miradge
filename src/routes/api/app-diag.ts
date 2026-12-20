import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const noStore = { headers: { "Cache-Control": "no-store" } };

/**
 * Support trace from the Android app: step names, page paths, error codes and service state.
 * The app never includes tokens, passwords or query strings. Anonymous on purpose (the trace is most
 * needed when sign-in is broken), so it is size-limited and rate-limited per install.
 */
export const Route = createFileRoute("/api/app-diag")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: Record<string, unknown>;
        try {
          const parsed = await request.json();
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad");
          body = parsed as Record<string, unknown>;
        } catch {
          return Response.json({ error: "Invalid trace." }, { status: 400, ...noStore });
        }
        const install = typeof body.install === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.install) ? body.install : null;
        const log = typeof body.log === "string" ? body.log.slice(0, 12000) : "";
        if (!install || !log) return Response.json({ error: "Invalid trace." }, { status: 400, ...noStore });
        const clean = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[^\x20-\x7E]/g, "").slice(0, n) : "");
        const db = supabaseAdmin as any;
        const since = new Date(Date.now() - 60_000).toISOString();
        const { count } = await db.from("app_diagnostics").select("id", { count: "exact", head: true }).eq("install_id", install).gte("created_at", since);
        if ((count ?? 0) >= 6) return Response.json({ error: "Slow down." }, { status: 429, ...noStore });
        const { error } = await db.from("app_diagnostics").insert({
          install_id: install,
          app_version: clean(body.version, 32),
          device: clean(body.device, 80),
          log: log.replace(/(access_token|refresh_token|handoff|verifier|token_hash|password)=[^&\s]+/gi, "$1=[redacted]"),
        });
        if (error) return Response.json({ error: "Could not store trace." }, { status: 500, ...noStore });
        return Response.json({ ok: true }, noStore);
      },
    },
  },
});
