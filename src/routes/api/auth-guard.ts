import { createFileRoute } from "@tanstack/react-router";
import { BadRequest, badRequest, readJson, requireString } from "@/lib/miradge/validate.server";

// Two independent ceilings: one shared across all auth actions per source IP,
// and one per action + email + source IP. The database function uses a 120s window.
const MAX_ATTEMPTS = 20;
const WINDOW_SECONDS = 120;

async function hash(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const Route = createFileRoute("/api/auth-guard")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = await readJson<{ action?: unknown; email?: unknown }>(request);
          const action = requireString(body.action, 20, "action").toLowerCase();
          if (!["signin", "signup", "reset"].includes(action)) {
            throw new BadRequest("Invalid request.");
          }
          const email = requireString(body.email, 255, "email").toLowerCase();

          // Vercel overwrites x-real-ip from the connecting client. Do not collapse
          // unknown-IP requests into one shared bucket or silently skip this control.
          const sourceIp = (request.headers.get("x-real-ip") ?? "").trim().slice(0, 64);
          if (!sourceIp || sourceIp.toLowerCase() === "unknown") {
            return Response.json(
              { allowed: false, message: "Security checks are temporarily unavailable. Please retry shortly." },
              { status: 503, headers: { "Cache-Control": "no-store" } },
            );
          }

          const ipSubject = `auth-ip:${await hash(sourceIp)}`;
          const accountSubject = `auth:${action}:${await hash(`${email}|${sourceIp}`)}`;
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const checkQuota = (subject: string) =>
            supabaseAdmin.rpc("consume_auth_attempt_quota", {
              _subject: subject,
              _per_minute: MAX_ATTEMPTS,
              _free_limit: MAX_ATTEMPTS,
              _lock_seconds: WINDOW_SECONDS,
            });

          const [ipQuota, accountQuota] = await Promise.all([
            checkQuota(ipSubject),
            checkQuota(accountSubject),
          ]);

          if (ipQuota.error || accountQuota.error || !ipQuota.data || !accountQuota.data) {
            return Response.json(
              { allowed: false, message: "Security checks are temporarily unavailable. Please retry shortly." },
              { status: 503, headers: { "Cache-Control": "no-store" } },
            );
          }

          const ipAllowed = (ipQuota.data as Record<string, unknown>).allowed === true;
          const accountAllowed = (accountQuota.data as Record<string, unknown>).allowed === true;
          if (!ipAllowed || !accountAllowed) {
            return Response.json(
              { allowed: false, message: "Too many authentication attempts. Wait 2 minutes before trying again." },
              { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "120" } },
            );
          }

          return Response.json({ allowed: true }, { headers: { "Cache-Control": "no-store" } });
        } catch (err) {
          return badRequest(err);
        }
      },
    },
  },
});
