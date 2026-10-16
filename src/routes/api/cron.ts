import { createHash } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { runDeepResearch } from "@/lib/miradge/research.server";
import { streamMiradge, type ChatMsg } from "@/lib/miradge/driver.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { processScheduledGmailSends } from "@/lib/miradge/scheduled-gmail.server";

function scheduleNext(type: string, from = new Date()): string {
  const next = new Date(from);
  if (type === "hourly") {
    next.setUTCMinutes(0, 0, 0);
    next.setUTCHours(next.getUTCHours() + 1);
  } else {
    // Keep due times on the configured daily cron boundary (00:00 UTC).
    next.setUTCHours(0, 0, 0, 0);
    next.setUTCDate(next.getUTCDate() + (type === "weekly" ? 7 : 1));
  }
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

async function consumeScheduledCredits(
  userId: string,
  resource: "cowork" | "research",
): Promise<{ allowed: boolean; requestUsed: boolean; resourceUsed: boolean; message?: string }> {
  try {
    const subject = "user:" + userId;
    const requestResult = await (supabaseAdmin as any).rpc("miradge_consume_credit", {
      _subject: subject,
      _user_id: userId,
      _resource: "requests",
      _units: 1,
    });
    if (requestResult.error || !requestResult.data?.allowed) {
      return { allowed: false, requestUsed: false, resourceUsed: false, message: "Request allowance exhausted." };
    }

    const resourceResult = await (supabaseAdmin as any).rpc("miradge_consume_credit", {
      _subject: subject,
      _user_id: userId,
      _resource: resource,
      _units: 1,
    });
    if (resourceResult.error || !resourceResult.data?.allowed) {
      await (supabaseAdmin as any).rpc("miradge_refund_credit", {
        _subject: subject,
        _user_id: userId,
        _resource: "requests",
        _units: 1,
      });
      return { allowed: false, requestUsed: false, resourceUsed: false, message: resourceResult.data?.reason === "credit_exhausted" ? resource + " allowance exhausted." : "Usage accounting unavailable." };
    }

    return { allowed: true, requestUsed: true, resourceUsed: true };
  } catch {
    return { allowed: false, requestUsed: false, resourceUsed: false, message: "Usage accounting unavailable." };
  }
}

async function refundScheduledCredits(userId: string, resource: "cowork" | "research") {
  const subject = "user:" + userId;
  await Promise.allSettled([
    (supabaseAdmin as any).rpc("miradge_refund_credit", {
      _subject: subject,
      _user_id: userId,
      _resource: "requests",
      _units: 1,
    }),
    (supabaseAdmin as any).rpc("miradge_refund_credit", {
      _subject: subject,
      _user_id: userId,
      _resource: resource,
      _units: 1,
    }),
  ]);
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
        let authorized = Boolean(secret && authorization === `Bearer ${secret}`);
        if (!authorized) {
          const suppliedToken = /^Bearer\s+(.+)$/i.exec((authorization ?? "").trim())?.[1];
          if (suppliedToken) {
            const tokenHash = createHash("sha256").update(suppliedToken).digest("hex");
            const { data: internalToken, error: tokenError } = await (supabaseAdmin as any)
              .from("miradge_internal_cron_tokens")
              .select("id")
              .eq("token_hash", tokenHash)
              .eq("enabled", true)
              .maybeSingle();
            authorized = Boolean(internalToken && !tokenError);
          }
        }
        if (!authorized) return new Response("Unauthorized", { status: 401 });

        const now = new Date();
        let scheduledEmails: { due: number; sent: number; failed: number } = { due: 0, sent: 0, failed: 0 };
        let scheduledEmailError: string | null = null;
        try {
          scheduledEmails = await processScheduledGmailSends(now);
        } catch (error) {
          scheduledEmailError = error instanceof Error ? error.message : "Scheduled Gmail queue failed.";
          console.error("[MIRADGE scheduled Gmail queue]", scheduledEmailError);
        }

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
            // Claim this run atomically so overlapping cron invocations cannot
            // execute the same schedule twice.
            const claimedNextRun = scheduleNext(schedule.schedule_type, now);
            const { data: claimed } = await supabaseAdmin
              .from("scheduled_agents")
              .update({
                next_run_at: claimedNextRun,
                updated_at: now.toISOString(),
              })
              .eq("id", schedule.id)
              .eq("user_id", schedule.user_id)
              .eq("enabled", true)
              .eq("next_run_at", schedule.next_run_at)
              .select("id")
              .maybeSingle();

            if (!claimed) continue;

            const lower = schedule.goal.toLowerCase();
            const isResearch = /\b(research|investigate|latest|news|compare|market|report|sources?)\b/i.test(lower);
            const resource = isResearch ? "research" : "cowork";
            const credit = await consumeScheduledCredits(schedule.user_id, resource);
            if (!credit.allowed) {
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
                action: "skipped",
                summary: "Scheduled agent skipped: " + schedule.name,
                metadata: { scheduleId: schedule.id, reason: credit.message ?? "credits unavailable" },
              });
              continue;
            }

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
            try {
              const lower = schedule.goal.toLowerCase();
              const isResearch = /\b(research|investigate|latest|news|compare|market|report|sources?)\b/i.test(lower);
              await refundScheduledCredits(schedule.user_id, isResearch ? "research" : "cowork");
            } catch {
              // Keep scheduled-job failure handling independent from best-effort refunds.
            }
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

        return Response.json({ ok: true, due: schedules?.length ?? 0, completed, scheduledEmails, scheduledEmailError });
      },
    },
  },
});
