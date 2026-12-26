import { createHash } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { runDeepResearch } from "@/lib/miradge/research.server";
import { streamMiradge, type ChatMsg } from "@/lib/miradge/driver.server";
import { providerUnavailableError } from "@/lib/miradge/provider-status";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { processScheduledGmailSends } from "@/lib/miradge/scheduled-gmail.server";
import { nextScheduledRun, type ScheduleFrequency } from "@/lib/miradge/scheduling";
import { buildReminderCopy, buildScheduleNotification, type ScheduleOutcome } from "@/lib/miradge/scheduled-notifications";
import { sendPushToUser } from "@/lib/miradge/web-push.server";
import { processAutonomousTaskQueue } from "@/lib/miradge/autonomous-task-worker.server";

type ScheduledAgentRow = {
  id: string;
  user_id: string;
  name: string;
  goal: string;
  task_kind: string;
  target_platform?: string | null;
  schedule_type: string;
  schedule_time: string | null;
  schedule_timezone: string | null;
  schedule_day: number | null;
  next_run_at: string;
};

function scheduleNext(schedule: ScheduledAgentRow, from = new Date()): string {
  if (schedule.schedule_type === "once") return schedule.next_run_at;
  return nextScheduledRun({
    type: schedule.schedule_type as ScheduleFrequency,
    time: schedule.schedule_time || "00:00",
    timeZone: schedule.schedule_timezone || "UTC",
    dayOfWeek: schedule.schedule_day,
  }, from);
}

async function notifyScheduledRun(
  schedule: ScheduledAgentRow,
  outcome: ScheduleOutcome,
  errorMessage?: string | null,
) {
  try {
    const notification = buildScheduleNotification(
      schedule.name,
      schedule.goal,
      outcome,
      errorMessage,
    );
    const { data: savedNotification, error } = await supabaseAdmin.from("user_notifications").upsert({
      user_id: schedule.user_id,
      schedule_id: schedule.id,
      title: notification.title,
      body: notification.body,
      kind: notification.kind,
      href: notification.href,
      dedupe_key: "schedule:" + schedule.id + ":" + schedule.next_run_at,
    }, { onConflict: "user_id,dedupe_key", ignoreDuplicates: true })
      .select("id")
      .maybeSingle();
    if (error) {
      console.error("[MIRADGE schedule notification]", error.message);
      return;
    }
    // Only push a newly inserted notification. Repeated cron invocations are idempotent.
    if (savedNotification?.id) {
      try {
        await sendPushToUser(schedule.user_id, {
          id: savedNotification.id,
          title: notification.title,
          body: notification.body,
          kind: notification.kind,
          href: notification.href,
        });
      } catch (pushError) {
        console.error("[MIRADGE schedule push]", pushError instanceof Error ? pushError.message : pushError);
      }
    }
  } catch (error) {
    // A notification failure must never roll back or duplicate the scheduled task.
    console.error("[MIRADGE schedule notification]", error instanceof Error ? error.message : error);
  }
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
  const { stream, provider, unavailableReason } = await streamMiradge(messages, "smart");
  if (provider === "unavailable") throw providerUnavailableError(unavailableReason);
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
          .select("id,user_id,name,goal,task_kind,target_platform,schedule_type,schedule_time,schedule_timezone,schedule_day,next_run_at")
          .eq("enabled", true)
          .lte("next_run_at", now.toISOString())
          .order("next_run_at", { ascending: true })
          .limit(25);

        if (error) return Response.json({ error: "Could not load scheduled agents" }, { status: 500 });

        let completed = 0;
        for (const schedule of schedules ?? []) {
          let reservedResource: "cowork" | "research" | null = null;
          try {
            // Claim this run atomically so overlapping cron invocations cannot
            // execute the same schedule twice.
            const claimedNextRun = scheduleNext(schedule, now);
            const { data: claimed } = await supabaseAdmin
              .from("scheduled_agents")
              .update({
                enabled: schedule.schedule_type === "once" ? false : true,
                next_run_at: claimedNextRun,
                last_run_status: "running",
                last_run_error: null,
                updated_at: now.toISOString(),
              })
              .eq("id", schedule.id)
              .eq("user_id", schedule.user_id)
              .eq("enabled", true)
              .eq("next_run_at", schedule.next_run_at)
              .select("id")
              .maybeSingle();

            if (!claimed) continue;

            // Reminder schedules are alarms, not AI generation jobs. Deliver them
            // without spending user credits or generating an irrelevant report.
            if ((schedule as typeof schedule & { task_kind?: string }).task_kind === "reminder" || (!(schedule as typeof schedule & { task_kind?: string }).task_kind && buildReminderCopy(schedule.name, schedule.goal))) {
              const { error: reminderStatusError } = await supabaseAdmin
                .from("scheduled_agents")
                .update({
                  last_run_at: now.toISOString(),
                  last_run_status: "completed",
                  last_run_error: null,
                  updated_at: now.toISOString(),
                })
                .eq("id", schedule.id)
                .eq("user_id", schedule.user_id);
              if (reminderStatusError) {
                console.error("[MIRADGE reminder status]", reminderStatusError.message);
              }

              await notifyScheduledRun(schedule, "reminder");
              await supabaseAdmin.from("activity_log").insert({
                user_id: schedule.user_id,
                category: "schedule",
                action: "reminder_delivered",
                summary: "Scheduled reminder delivered: " + schedule.name,
                metadata: { scheduleId: schedule.id },
              });
              completed += 1;
              continue;
            }

            // Device schedules hand the command to the phone or PC. The credit is charged when the device
            // claims the task (same as a command sent by hand), so nothing is reserved here.
            if (schedule.task_kind === "device") {
              const platform = schedule.target_platform === "android" ? "android" : "desktop";
              const { data: devices } = await supabaseAdmin.from("agent_devices")
                .select("id,platform,last_seen_at,expires_at,revoked_at")
                .eq("user_id", schedule.user_id).eq("platform", platform).is("revoked_at", null)
                .order("last_seen_at", { ascending: false, nullsFirst: false }).limit(5);
              const device = (devices ?? []).find((d) => d.last_seen_at && now.getTime() - Date.parse(d.last_seen_at) < 90_000 && (!d.expires_at || Date.parse(d.expires_at) > now.getTime()));
              if (!device) {
                await supabaseAdmin.from("scheduled_agents").update({
                  last_run_at: now.toISOString(), last_run_status: "skipped",
                  last_run_error: "Your " + (platform === "android" ? "phone" : "PC") + " was offline, so this run was skipped.",
                  updated_at: now.toISOString(),
                }).eq("id", schedule.id).eq("user_id", schedule.user_id);
                await notifyScheduledRun(schedule, "skipped", "Your " + (platform === "android" ? "phone" : "PC") + " was offline.");
                continue;
              }
              const { error: dispatchError } = await supabaseAdmin.from("agent_tasks").insert({
                user_id: schedule.user_id,
                kind: "desktop",
                title: ("Scheduled: " + schedule.name).slice(0, 200),
                status: "pending",
                target_device_id: device.id,
                instructions: { goal: schedule.goal.slice(0, 4000), actions: [], mode: "auto", dispatch: { mode: "paired_device", targetDeviceId: device.id, targetPlatform: platform, dispatchedAt: now.toISOString(), scheduleId: schedule.id } },
              });
              if (dispatchError) throw new Error("Could not hand the task to your device.");
              await supabaseAdmin.from("scheduled_agents").update({
                last_run_at: now.toISOString(), last_run_status: "completed", last_run_error: null, updated_at: now.toISOString(),
              }).eq("id", schedule.id).eq("user_id", schedule.user_id);
              await supabaseAdmin.from("activity_log").insert({
                user_id: schedule.user_id, category: "schedule", action: "dispatched",
                summary: "Scheduled command sent to your " + (platform === "android" ? "phone" : "PC") + ": " + schedule.name,
                metadata: { scheduleId: schedule.id, deviceId: device.id },
              });
              completed += 1;
              continue;
            }

            const lower = schedule.goal.toLowerCase();
            const isResearch = /\b(research|investigate|latest|news|compare|market|report|sources?)\b/i.test(lower);
            const resource = isResearch ? "research" : "cowork";
            const credit = await consumeScheduledCredits(schedule.user_id, resource);
            if (!credit.allowed) {
              await supabaseAdmin.from("scheduled_agents")
                .update({
                  last_run_at: now.toISOString(),
                  last_run_status: "skipped",
                  last_run_error: credit.message ?? "Credits unavailable.",
                  next_run_at: scheduleNext(schedule, now),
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
              await notifyScheduledRun(schedule, "skipped", credit.message ?? "Credits unavailable.");
              continue;
            }

            reservedResource = resource;
            const result = isResearch
              ? await runDeepResearch(schedule.goal)
              : { report: await runGeneral(schedule.goal) };
            if (!result.report?.trim()) {
              throw new Error("The scheduled task returned an empty result. No artifact was saved.");
            }
            const { error: artifactError } = await supabaseAdmin.from("artifacts").insert({
              user_id: schedule.user_id,
              title: "Scheduled · " + schedule.name,
              kind: isResearch ? "report" : "document",
              content: result.report,
            });
            if (artifactError) throw new Error("Could not save scheduled output: " + artifactError.message);
            await supabaseAdmin.from("scheduled_agents")
              .update({
                last_run_at: now.toISOString(),
                last_run_status: "completed",
                last_run_error: null,
                next_run_at: scheduleNext(schedule, now),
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
            await notifyScheduledRun(schedule, "success");
            completed += 1;
          } catch (error) {
            try {
              if (reservedResource) {
                await refundScheduledCredits(schedule.user_id, reservedResource);
              }
            } catch {
              // Keep scheduled-job failure handling independent from best-effort refunds.
            }
            await supabaseAdmin.from("scheduled_agents")
              .update({
                last_run_at: now.toISOString(),
                last_run_status: "failed",
                last_run_error: error instanceof Error ? error.message.slice(0, 500) : "Unknown scheduled-agent error.",
                next_run_at: scheduleNext(schedule, now),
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
            await notifyScheduledRun(
              schedule,
              "failure",
              error instanceof Error ? error.message : "Unknown scheduled-agent error.",
            );
          }
        }

        let autonomousTasks: Awaited<ReturnType<typeof processAutonomousTaskQueue>>;
        try {
          autonomousTasks = await processAutonomousTaskQueue({
            consumeCredits: consumeScheduledCredits,
            refundCredits: refundScheduledCredits,
            runGeneral,
            runDeepResearch,
          }, 3);
        } catch (error) {
          console.error("[MIRADGE autonomous task queue]", error instanceof Error ? error.message : error);
          autonomousTasks = {
            claimed: 0,
            completed: 0,
            retrying: 0,
            failed: 0,
            leaseLost: 0,
            error: "The autonomous task worker could not finish this poll.",
          };
        }

        return Response.json({
          ok: true,
          due: schedules?.length ?? 0,
          completed,
          scheduledEmails,
          scheduledEmailError,
          autonomousTasks,
        });
      },
    },
  },
});
