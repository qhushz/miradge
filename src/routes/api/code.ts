import { createFileRoute } from "@tanstack/react-router";
import { streamMiradge, type ChatMsg } from "@/lib/miradge/driver.server";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { refundCredit } from "@/lib/miradge/credits.server";
import { LIMITS, badRequest, readJson } from "@/lib/miradge/validate.server";

type Body = { task?: unknown };

const CODE_SYSTEM_PROMPT = `You are MIRADGE CODE, the software-engineering mode of MIRADGE.
Be precise and implementation-first. For coding tasks:
- understand the request and constraints before proposing changes
- prefer small, maintainable changes
- show concrete code or patches when useful
- explain assumptions and affected files
- include tests or verification steps
- never claim a command, test, build, deployment, file edit, or repository change actually happened unless a tool result proves it
This endpoint is currently a coding reasoning workspace; do not pretend it has terminal or repository access when it does not.`;

export const Route = createFileRoute("/api/code")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: Body;
        try {
          body = await readJson<Body>(request);
        } catch (err) {
          return badRequest(err);
        }
        const task = typeof body.task === "string" ? body.task.trim().slice(0, LIMITS.messageChars) : "";
        if (!task) return Response.json({ error: "task required" }, { status: 400 });

        const quota = await consumeQuota(request);
        if (!quota.allowed) return quotaResponse(quota);

        const convo: ChatMsg[] = [
          { role: "system", content: CODE_SYSTEM_PROMPT },
          { role: "user", content: task },
        ];
        const { stream, provider } = await streamMiradge(convo);
        if (provider === "unavailable") {
          await refundCredit(request, "requests");
        }
        return new Response(stream, {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Miradge-Provider": provider,
            "X-Miradge-Used": String(quota.used),
            "X-Miradge-Limit": quota.unlimited ? "unlimited" : String(quota.limit),
            "Cache-Control": "no-cache, no-transform",
          },
        });
      },
    },
  },
});
