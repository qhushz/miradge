import { createFileRoute } from "@tanstack/react-router";
import { MIRADGE_SYSTEM_PROMPT } from "@/lib/miradge/persona";
import { streamMiradge, type ChatMsg } from "@/lib/miradge/driver.server";
import { needsSearch, webContext } from "@/lib/miradge/search.server";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";

type Body = { messages?: ChatMsg[] };

function plainText(content: ChatMsg["content"]): string {
  if (typeof content === "string") return content;
  return content
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join(" ");
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const quota = await consumeQuota(request);
        if (!quota.allowed) return quotaResponse(quota);

        const { messages } = (await request.json()) as Body;
        if (!Array.isArray(messages)) {
          return new Response("messages required", { status: 400 });
        }

        const convo = messages.filter((m) => m.role !== "system");
        const lastUser = [...convo].reverse().find((m) => m.role === "user");
        const query = lastUser ? plainText(lastUser.content).trim() : "";

        let context: string | null = null;
        if (query && needsSearch(query)) {
          try {
            context = await webContext(query);
          } catch {
            context = null;
          }
        }

        const full: ChatMsg[] = [
          { role: "system", content: MIRADGE_SYSTEM_PROMPT },
          ...(context ? [{ role: "system" as const, content: context }] : []),
          ...convo,
        ];
        const { stream, provider } = await streamMiradge(full);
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
