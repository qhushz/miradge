import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { refundCredit } from "@/lib/miradge/credits.server";

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(value.trim());
  return match?.[1] ?? null;
}

async function getUserId(request: Request): Promise<string | null> {
  const token = bearer(request);
  if (!token) return null;
  try {
    const { data } = await supabaseAdmin.auth.getUser(token);
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

function normalizeCommand(input: string) {
  const text = input.trim();
  const lower = text.toLowerCase();
  const siteAliases: Record<string, string> = {
    youtube: "https://www.youtube.com",
    google: "https://www.google.com",
    gmail: "https://mail.google.com",
    instagram: "https://www.instagram.com",
    facebook: "https://www.facebook.com",
    twitter: "https://x.com",
    x: "https://x.com",
    github: "https://github.com",
    chatgpt: "https://chatgpt.com",
  };

  if (!/^(open|launch|go to|visit)\b/i.test(text)) return null;

  const alias = Object.keys(siteAliases).find((key) => lower.includes(key));
  if (alias) {
    return {
      kind: "browser" as const,
      title: "Open " + alias,
      instructions: { actions: [{ action: "open", url: siteAliases[alias] }] },
    };
  }

  const match = text.match(/^(?:open|launch|go to|visit)\s+(https?:\/\/[^\s]+|[^\s]+)$/i);
  const target = match?.[1];
  if (!target) return null;

  const url = /^https?:\/\//i.test(target) ? target : `https://${target}`;
  try {
    new URL(url);
  } catch {
    return null;
  }

  return {
    kind: "browser" as const,
    title: "Open " + target,
    instructions: { actions: [{ action: "open", url }] },
  };
}

export const Route = createFileRoute("/api/agent/command")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const quota = await consumeQuota(request);
        if (!quota.allowed) return quotaResponse(quota);

        const userId = await getUserId(request);
        if (!userId) {
          await refundCredit(request, "requests");
          return Response.json({ error: "Sign in to use the MIRADGE local agent." }, { status: 401 });
        }

        let body: { command?: unknown };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          await refundCredit(request, "requests");
          return Response.json({ error: "Invalid JSON" }, { status: 400 });
        }

        if (typeof body.command !== "string" || !body.command.trim()) {
          await refundCredit(request, "requests");
          return Response.json({ error: "command required" }, { status: 400 });
        }

        const task = normalizeCommand(body.command);
        if (!task) {
          await refundCredit(request, "requests");
          return Response.json({ handled: false });
        }

        const { data, error } = await supabaseAdmin
          .from("agent_tasks")
          .insert({ user_id: userId, ...task, status: "pending" })
          .select("id,kind,status,title,created_at")
          .single();

        if (error) {
          await refundCredit(request, "requests");
          return Response.json({ error: "Could not queue agent task" }, { status: 500 });
        }
        return Response.json({ handled: true, task: data }, { status: 201 });
      },

      GET: async ({ request }) => {
        const userId = await getUserId(request);
        if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

        const taskId = new URL(request.url).searchParams.get("taskId");
        if (!taskId) return Response.json({ error: "taskId required" }, { status: 400 });

        const { data, error } = await supabaseAdmin
          .from("agent_tasks")
          .select("id,kind,status,title,result,error,created_at,started_at,completed_at")
          .eq("id", taskId)
          .eq("user_id", userId)
          .single();

        if (error) return Response.json({ error: "Task not found" }, { status: 404 });
        return Response.json({ task: data });
      },
    },
  },
});
