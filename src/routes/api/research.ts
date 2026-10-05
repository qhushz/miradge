import { createFileRoute } from "@tanstack/react-router";
import {
  getDeepResearchAgent,
  startDeepResearchAgent,
  runDeepResearch,
} from "@/lib/miradge/research.server";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { consumeCredit, refundCredit } from "@/lib/miradge/credits.server";
import { LIMITS, badRequest, readJson } from "@/lib/miradge/validate.server";

type Body = {
  action?: unknown;
  query?: unknown;
  interactionId?: unknown;
};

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

        const action = typeof body.action === "string" ? body.action : "start";

        if (action === "status") {
          const interactionId =
            typeof body.interactionId === "string" ? body.interactionId.trim() : "";
          if (!interactionId) {
            return Response.json({ error: "interactionId required" }, { status: 400 });
          }

          const job = await getDeepResearchAgent(interactionId);
          if (!job) {
            return Response.json(
              { error: "Research job is temporarily unavailable." },
              { status: 502 },
            );
          }

          return Response.json(job);
        }

        const query = typeof body.query === "string" ? body.query.trim() : "";
        if (!query) return Response.json({ error: "query required" }, { status: 400 });
        if (query.length > LIMITS.messageChars) {
          return Response.json({ error: "query too long" }, { status: 400 });
        }

        const quota = await consumeQuota(request);
        if (!quota.allowed) return quotaResponse(quota);
        const credit = await consumeCredit(request, "research");
        if (!credit.allowed) {
          await refundCredit(request, "requests");
          return quotaResponse({ ...credit, resource: "research" });
        }

        try {
          const job = await startDeepResearchAgent(query);
          if (job) {
            return Response.json({
              status: "started",
              interactionId: job.interactionId,
              used: quota.used,
              limit: quota.unlimited ? null : quota.limit,
            });
          }

          // Preserve the existing retrieval path as a fallback for deployments
          // where the Deep Research agent is not available.
          const result = await runDeepResearch(query);
          return Response.json({
            ...result,
            status: "completed",
            used: quota.used,
            limit: quota.unlimited ? null : quota.limit,
          });
        } catch (error) {
          await refundCredit(request, "research");
          await refundCredit(request, "requests");
          console.error("[MIRADGE research]", error);
          return Response.json(
            { error: "Live research is temporarily unavailable. Please try again in a moment." },
            { status: 502 },
          );
        }
      },
    },
  },
});
