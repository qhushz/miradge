import { createFileRoute } from "@tanstack/react-router";
import { runDeepResearch } from "@/lib/miradge/research.server";
import { streamMiradge, type ChatMsg } from "@/lib/miradge/driver.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

function scheduleNext(type: string, from = new Date()): string {
  const next = new Date(from);
  if (type === "hourly") next.setHours(next.getHours() + 1);
  else if (type === "weekly") next.setDate(next.getDate() + 7);
  else next.setDate(next.getDate() + 1);
  return next.toISOString();
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      output += decoder.decode(value, { stream: true });
    }
    output += decoder.decode();
    return output.trim();
  } finally {
    reader.releaseLock();
  }
}

async function runGeneral(goal: string): Promise<string> {
  const messages: ChatMsg[] = [
    { role: "system", content: "You are MIRADGE Scheduled Agent. Complete the user's recurring goal using only the context and live capabilities available in this server job. Do not pretend you performed browser, desktop, email, calendar, or file actions that are not available. Produce a useful finished report or draft." },
    { role: "user", content: goal },
  ];
  const { stream } = await streamMiradge(messages, "smart");
  return collect(stream);
}

export const Route = createFileRoute("/api/cron")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = process.env.CRON_SECRET;
        const authorization = request.headers.get("authorization");
        if (!secret || authorization !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });

        const now = new Date();
        const { data: schedules, error } = await supabaseAdmin
          .from("scheduled_agents")
          .select("id,user_id,name,goal,schedule_type,next_run_at")
          .eq("enabled", true)
          .lte("next_run_at", now.toISOString())
          .order("next_run_at", { ascending: true })
          .limit(25);

        if (error) return Response.json({ error: "Could not load scheduled agents" }, { status: 500 });

        let completed = 0;
        for (const schedule of schedules ?? []) {
          try {
            const lower = schedule.goal.toLowerCase();
            const isResearch = /\b(research|investigate|latest|news|compare|market|report|sources?)\b/i.test(lower);
            const result = isResearch
              ? await runDeepResearch(schedule.goal)
              : { report: await runGeneral(schedule.goal) };
            await supabaseAdmin.from("artifacts").insert({
              user_id: schedule.user_id,
              title: "Scheduled · " + schedule.name,
              kind: isResearch ? "report" : "document",
              content: result.report,
            });
            await supabaseAdmin.from("scheduled_agents")
              .update({
                last_run_at: now.toISOString(),
                next_run_at: scheduleNext(schedule.schedule_type, now),
                updated_at: now.toISOString(),
              })
              .eq("id", schedule.id)
              .eq("user_id", schedule.user_id);
            await supabaseAdmin.from("activity_log").insert({
              user_id: schedule.user_id,
              category: "schedule",
              action: "completed",
              summary: "Scheduled agent completed: " + schedule.name,
              metadata: { scheduleId: schedule.id },
            });
            completed += 1;
          } catch (error) {
            await supabaseAdmin.from("scheduled_agents")
              .update({
                last_run_at: now.toISOString(),
                next_run_at: scheduleNext(schedule.schedule_type, now),
                updated_at: now.toISOString(),
              })
              .eq("id", schedule.id)
              .eq("user_id", schedule.user_id);
            await supabaseAdmin.from("activity_log").insert({
              user_id: schedule.user_id,
              category: "schedule",
              action: "failed",
              summary: "Scheduled agent failed: " + schedule.name,
              metadata: { scheduleId: schedule.id, error: error instanceof Error ? error.message : "unknown error" },
            });
          }
        }

        return Response.json({ ok: true, due: schedules?.length ?? 0, completed });
      },
    },
  },
});
