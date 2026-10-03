import { createFileRoute } from "@tanstack/react-router";
import { runDeepResearch } from "@/lib/miradge/research.server";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { LIMITS, badRequest, readJson } from "@/lib/miradge/validate.server";

type Body = { query?: unknown };

export const Route = createFileRoute("/api/research")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: Body;
        try {
          body = await readJson<Body>(request);
        } catch (err) {
          return badRequest(err);
        }

        const query = typeof body.query === "string" ? body.query.trim() : "";
        if (!query) return Response.json({ error: "query required" }, { status: 400 });
        if (query.length > LIMITS.messageChars) {
          return Response.json({ error: "query too long" }, { status: 400 });
        }

        const quota = await consumeQuota(request);
        if (!quota.allowed) return quotaResponse(quota);

        try {
          const result = await runDeepResearch(query);
          return Response.json({
            ...result,
            used: quota.used,
            limit: quota.unlimited ? null : quota.limit,
          });
        } catch (error) {
          console.error("[MIRADGE research]", error);
          return Response.json(
            { error: error instanceof Error ? error.message : "Research failed" },
            { status: 502 },
          );
        }
      },
    },
  },
});
