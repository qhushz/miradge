import { createFileRoute } from "@tanstack/react-router";
import { MIRADGE_SYSTEM_PROMPT } from "@/lib/miradge/persona";
import { streamMiradge, type ChatMsg } from "@/lib/miradge/driver.server";
import { needsSearch, webContext } from "@/lib/miradge/search.server";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { LIMITS, badRequest, readJson } from "@/lib/miradge/validate.server";
import { detectAgentIntent } from "@/lib/miradge/agent-intent";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type Body = { messages?: unknown };

function plainText(content: ChatMsg["content"]): string {
  if (typeof content === "string") return content;
  return content
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join(" ");
}

/** Accept only the exact message shape we support, with hard size caps. */
function sanitizeMessages(input: unknown): ChatMsg[] | null {
  if (!Array.isArray(input)) return null;
  const out: ChatMsg[] = [];
  for (const raw of input.slice(-LIMITS.messages)) {
    if (!raw || typeof raw !== "object") continue;
    const m = raw as { role?: unknown; content?: unknown };
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (typeof m.content === "string") {
      out.push({ role: m.role, content: m.content.slice(0, LIMITS.messageChars) });
      continue;
    }
    if (!Array.isArray(m.content)) continue;
    const parts: Exclude<ChatMsg["content"], string> = [];
    let images = 0;
    for (const p of m.content) {
      if (!p || typeof p !== "object") continue;
      const part = p as { type?: unknown; text?: unknown; image_url?: { url?: unknown } };
      if (part.type === "text" && typeof part.text === "string") {
        parts.push({ type: "text", text: part.text.slice(0, LIMITS.messageChars) });
      } else if (part.type === "image_url" && typeof part.image_url?.url === "string") {
        const url = part.image_url.url;
        if (images >= LIMITS.imagesPerMessage) continue;
        if (url.length > LIMITS.imageDataUrl) continue;
        if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(url) && !/^https:\/\//i.test(url)) {
          continue;
        }
        images++;
        parts.push({ type: "image_url", image_url: { url } });
      }
    }
    if (parts.length) out.push({ role: m.role, content: parts });
  }
  return out.length ? out : null;
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!quota.allowed) return quotaResponse(quota);

        let convo: ChatMsg[] | null;
        try {
          const { messages } = await readJson<Body>(request);
          convo = sanitizeMessages(messages);
        } catch (err) {
          return badRequest(err);
        }
        if (!convo) return Response.json({ error: "messages required" }, { status: 400 });

        const agentIntent = detectAgentIntent(convo);
        if (agentIntent) {
          const auth = request.headers.get("authorization") ?? "";
          const token = /^Bearer\\s+(.+)$/i.exec(auth.trim())?.[1];
          if (!token) return new Response("Connect MIRADGE to your local agent first, then ask me to open websites.", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
          const { data: authData } = await supabaseAdmin.auth.getUser(token);
          if (!authData.user) return new Response("Your MIRADGE session is not authenticated. Sign in before using the local agent.", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
          const { data: task, error } = await supabaseAdmin.from("agent_tasks").insert({
            user_id: authData.user.id, kind: agentIntent.kind, title: agentIntent.title, instructions: agentIntent.instructions, status: "pending"
          }).select("id").single();
          if (error || !task) return new Response("I couldn’t hand that to the local agent. Make sure the agent is connected.", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
          const target = agentIntent.title.replace(/^Open /, "");
          return new Response(`Opening ${target} on your computer…`, { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Miradge-Agent-Task": task.id } });
        }

        const quota = await consumeQuota(request);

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
