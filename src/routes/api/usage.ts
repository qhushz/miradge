import { createFileRoute } from "@tanstack/react-router";
import { peekCredits } from "@/lib/miradge/credits.server";

export const Route = createFileRoute("/api/usage")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const credits = await peekCredits(request);
        if (!credits) {
          return Response.json(
            { error: "Usage is temporarily unavailable." },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
        return Response.json(
          {
            plan: credits.plan,
            periodStart: credits.periodStart,
            periodEnd: credits.periodEnd ?? null,
            credits: {
              requests: credits.requests,
              images: credits.images,
              videos: credits.videos,
              audioMinutes: credits.audio_minutes,
              research: credits.research,
              cowork: credits.cowork,
            },
            used: credits.requests.used,
            limit: credits.requests.limit,
            lockedUntil: null,
            unlimited: false,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    },
  },
});
