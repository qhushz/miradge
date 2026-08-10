import { createFileRoute } from "@tanstack/react-router";
import { peekQuota } from "@/lib/miradge/quota.server";

export const Route = createFileRoute("/api/usage")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const q = await peekQuota(request);
        return Response.json({
          used: q.used,
          limit: q.limit,
          lockedUntil: q.lockedUntil ?? null,
          unlimited: Boolean(q.unlimited),
        });
      },
    },
  },
});
