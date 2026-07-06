import { createFileRoute } from "@tanstack/react-router";
import { MIRADGE_SYSTEM_PROMPT } from "@/lib/miradge/persona";
import { streamMiradge, type ChatMsg } from "@/lib/miradge/driver.server";

type Body = { messages?: ChatMsg[] };

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { messages } = (await request.json()) as Body;
        if (!Array.isArray(messages)) {
          return new Response("messages required", { status: 400 });
        }
        const full: ChatMsg[] = [
          { role: "system", content: MIRADGE_SYSTEM_PROMPT },
          ...messages.filter((m) => m.role !== "system"),
        ];
        const { stream, provider } = await streamMiradge(full);
        return new Response(stream, {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "X-Miradge-Provider": provider,
            "Cache-Control": "no-cache, no-transform",
          },
        });
      },
    },
  },
});
