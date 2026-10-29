import { createFileRoute } from "@tanstack/react-router";
import { BadRequest, badRequest, readJson, requireString } from "@/lib/miradge/validate.server";

// Server-side throttle for credential endpoints: 5 attempts per 2 minutes,
// keyed on the target email + Vercel-normalized source IP. Never key a security
// control solely on a device ID supplied by the caller.
const MAX_ATTEMPTS = 5;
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

          // Vercel overwrites x-real-ip from the connecting client IP. Unlike
          // x-miradge-device, this cannot be rotated by changing a request body/header.
          // Only the hash is stored in the quota key; the raw email/IP are not persisted here.
          const sourceIp = (request.headers.get("x-real-ip") ?? "unknown").trim().slice(0, 64) || "unknown";
          const subject = `auth:${action}:${await hash(`${email}|${sourceIp}`)}`;

          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data, error } = await supabaseAdmin.rpc("consume_auth_attempt_quota", {
            _subject: subject,
            _per_minute: MAX_ATTEMPTS,
            _free_limit: MAX_ATTEMPTS,
            _lock_seconds: WINDOW_SECONDS,
          });

          // A counter hiccup must not lock people out of their own account.
          if (error || !data) {
            return Response.json(
              { allowed: false, message: "Security checks are temporarily unavailable. Please retry shortly." },
              { status: 503 },
            );
          }

          const r = data as Record<string, unknown>;
          if (r.allowed) return Response.json({ allowed: true });

          return Response.json(
            {
              allowed: false,
              message: "Too many attempts. Wait 2 minutes before trying again.",
            },
            { status: 429 },
          );
        } catch (err) {
          return badRequest(err);
        }
      },
    },
  },
});
