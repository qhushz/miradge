import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "node:crypto";
import { probeProviders } from "@/lib/miradge/driver.server";

let cache: { at: number; body: unknown } | null = null;

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Owner-only diagnostic. Invisible (404) unless AI_STATUS_TOKEN is set AND the request supplies it
// as ?token=... Output is aggregate counts and HTTP status codes only. Cached 60s to protect quota.
export const Route = createFileRoute("/api/ai-status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const expected = process.env.AI_STATUS_TOKEN?.trim();
        const given = new URL(request.url).searchParams.get("token") ?? "";
        if (!expected || expected.length < 16 || !tokenMatches(given, expected)) {
          return new Response("Not found", { status: 404 });
        }
        if (!cache || Date.now() - cache.at > 60_000) cache = { at: Date.now(), body: await probeProviders() };
        return Response.json(cache.body, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
