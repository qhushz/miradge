import { createFileRoute } from "@tanstack/react-router";
import { probeProviders } from "@/lib/miradge/driver.server";

let cache: { at: number; body: unknown } | null = null;

// Public, aggregate-only health check (counts + HTTP status classes). Cached 60s so it can't burn provider quota.
export const Route = createFileRoute("/api/ai-status")({
  server: {
    handlers: {
      GET: async () => {
        if (!cache || Date.now() - cache.at > 60_000) cache = { at: Date.now(), body: await probeProviders() };
        return Response.json(cache.body, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
