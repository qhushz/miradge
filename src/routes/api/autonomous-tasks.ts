import { createFileRoute } from "@tanstack/react-router";
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { LIMITS } from "@/lib/miradge/validate.server";
import { isSupportedAutonomousTaskType } from "@/lib/miradge/autonomous-task-contract";

type AutonomousTaskType = "ai_task" | "deep_research";

const TASK_SELECT = "id,user_id,project_id,title,task_type,status,trigger_time,run_after,payload,payload_version,result,attempt_count,max_retries,idempotency_key,requires_approval,approved_at,approved_by,last_error,started_at,completed_at,cancelled_at,created_at,updated_at";

function bearer(request: Request): string | null {
  return /^Bearer\s+(.+)$/i.exec((request.headers.get("authorization") ?? "").trim())?.[1] ?? null;
}

async function authenticatedUserId(request: Request): Promise<string | null> {
  const token = bearer(request);
  if (!token) return null;
  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    return error || !data.user?.id ? null : data.user.id;
  } catch {
    return null;
  }
}

async function insertEvent(
  db: any,
  userId: string,
  taskId: string,
  eventType: string,
  message: string,
  data: Record<string, unknown> = {},
) {
  const { error } = await db.from("autonomous_task_events").insert({
    task_id: taskId,
    user_id: userId,
    event_type: eventType,
    message,
    data,
  });
  if (error) console.error("[MIRADGE autonomous task event]", error.code, error.message);
}

export const Route = createFileRoute("/api/autonomous-tasks")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const userId = await authenticatedUserId(request);
        if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });
        const db = supabaseAdmin as any;
        const url = new URL(request.url);
        const taskId = url.searchParams.get("id")?.trim();

        if (taskId) {
          const { data: task, error } = await db.from("autonomous_tasks")
            .select(TASK_SELECT)
            .eq("id", taskId)
            .eq("user_id", userId)
            .maybeSingle();
          if (error) return Response.json({ error: "Could not load autonomous task." }, { status: 500 });
          if (!task) return Response.json({ error: "Task not found." }, { status: 404 });

          const [stepsResult, eventsResult] = await Promise.all([
            db.from("autonomous_task_steps")
              .select("id,attempt_number,step_index,action_type,status,input,output,error_message,started_at,completed_at,created_at,updated_at")
              .eq("task_id", taskId)
              .eq("user_id", userId)
              .order("attempt_number", { ascending: true })
              .order("step_index", { ascending: true })
              .limit(100),
            db.from("autonomous_task_events")
              .select("id,event_type,message,data,created_at")
              .eq("task_id", taskId)
              .eq("user_id", userId)
              .order("id", { ascending: true })
              .limit(200),
          ]);
          if (stepsResult.error || eventsResult.error) {
            return Response.json({ error: "Task loaded, but its progress history could not be loaded." }, { status: 500 });
          }
          return Response.json({ task, steps: stepsResult.data ?? [], events: eventsResult.data ?? [] }, {
            headers: { "Cache-Control": "no-store" },
          });
        }

        const { data, error } = await db.from("autonomous_tasks")
          .select(TASK_SELECT)
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(50);
        if (error) return Response.json({ error: "Could not load autonomous tasks." }, { status: 500 });
        return Response.json({ tasks: data ?? [] }, {
          headers: { "Cache-Control": "no-store" },
        });
      },

      POST: async ({ request }) => {
        const userId = await authenticatedUserId(request);
        if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

        let body: {
          title?: unknown;
          taskType?: unknown;
          goal?: unknown;
          triggerTime?: unknown;
          projectId?: unknown;
          requiresApproval?: unknown;
          maxRetries?: unknown;
          idempotencyKey?: unknown;
        };
        try {
          body = await request.json() as typeof body;
        } catch {
          return Response.json({ error: "Invalid JSON body." }, { status: 400 });
        }

        const title = typeof body.title === "string" ? body.title.trim() : "";
        const goal = typeof body.goal === "string" ? body.goal.trim() : "";
        const taskType = body.taskType as AutonomousTaskType;
        if (!title || title.length > 200) return Response.json({ error: "Task title must be 1–200 characters." }, { status: 400 });
        if (!goal || goal.length > Math.min(LIMITS.messageChars, 16_000)) {
          return Response.json({ error: "Task instructions must be 1–16,000 characters." }, { status: 400 });
        }
        if (!isSupportedAutonomousTaskType(taskType)) {
          return Response.json({ error: "This worker currently supports AI tasks and deep-research tasks only. Browser/desktop/Gmail actions need their dedicated executor." }, { status: 400 });
        }

        const hasRequestedTriggerTime = body.triggerTime !== undefined && body.triggerTime !== null && body.triggerTime !== "";
        let triggerTime = new Date().toISOString();
        if (hasRequestedTriggerTime) {
          if (typeof body.triggerTime !== "string") return Response.json({ error: "triggerTime must be a valid ISO date." }, { status: 400 });
          const parsed = new Date(body.triggerTime);
          if (!Number.isFinite(parsed.getTime())) return Response.json({ error: "triggerTime must be a valid ISO date." }, { status: 400 });
          if (parsed.getTime() < Date.now() - 30_000) return Response.json({ error: "Choose a future time, or omit it to run as soon as possible." }, { status: 400 });
          triggerTime = new Date(Math.max(Date.now(), parsed.getTime())).toISOString();
        }

        const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
        const db = supabaseAdmin as any;
        if (projectId) {
          const { data: project, error } = await db.from("projects")
            .select("id")
            .eq("id", projectId)
            .eq("user_id", userId)
            .maybeSingle();
          if (error) return Response.json({ error: "Could not verify the selected project." }, { status: 500 });
          if (!project) return Response.json({ error: "Project not found." }, { status: 404 });
        }

        const requiresApproval = body.requiresApproval === true;
        const maxRetries = body.maxRetries === undefined ? 3 : Number(body.maxRetries);
        if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 5) {
          return Response.json({ error: "maxRetries must be an integer from 0 to 5." }, { status: 400 });
        }
        const idempotencyKey = typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()
          ? body.idempotencyKey.trim().slice(0, 200)
          : randomUUID();

        const { data, error } = await db.from("autonomous_tasks").insert({
          user_id: userId,
          project_id: projectId || null,
          title,
          task_type: taskType,
          status: requiresApproval ? "awaiting_approval" : "queued",
          trigger_time: triggerTime,
          run_after: triggerTime,
          payload_version: 1,
          payload: { goal, outputKind: taskType === "deep_research" ? "report" : "document" },
          attempt_count: 0,
          max_retries: maxRetries,
          idempotency_key: idempotencyKey,
          requires_approval: requiresApproval,
          approved_at: null,
          approved_by: null,
        }).select(TASK_SELECT).single();

        if (error) {
          if (error.code === "23505") {
            const { data: existing, error: existingError } = await db.from("autonomous_tasks")
              .select(TASK_SELECT)
              .eq("user_id", userId)
              .eq("idempotency_key", idempotencyKey)
              .maybeSingle();
            if (existingError) return Response.json({ error: "Could not verify the existing idempotent task." }, { status: 500 });
            if (existing) {
              const sameRequest =
                existing.title === title &&
                existing.task_type === taskType &&
                existing.project_id === (projectId || null) &&
                existing.payload?.goal === goal &&
                (!hasRequestedTriggerTime || existing.trigger_time === triggerTime) &&
                existing.requires_approval === requiresApproval;
              if (!sameRequest) {
                return Response.json({ error: "This idempotency key already belongs to a different task request.", code: "IDEMPOTENCY_KEY_CONFLICT" }, { status: 409 });
              }
              return Response.json({ task: existing, deduplicated: true }, { status: 200 });
            }
          }
          console.error("[MIRADGE autonomous task create]", error.code, error.message);
          return Response.json({ error: "Could not create autonomous task." }, { status: 500 });
        }

        await insertEvent(
          db,
          userId,
          data.id,
          requiresApproval ? "approval_requested" : "queued",
          requiresApproval ? "Task is waiting for your approval before it can run." : "Task added to the autonomous queue.",
          { taskType, triggerTime, requiresApproval },
        );
        return Response.json({ task: data }, { status: 201 });
      },

      PATCH: async ({ request }) => {
        const userId = await authenticatedUserId(request);
        if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

        let body: { taskId?: unknown; action?: unknown };
        try {
          body = await request.json() as typeof body;
        } catch {
          return Response.json({ error: "Invalid JSON body." }, { status: 400 });
        }
        const taskId = typeof body.taskId === "string" ? body.taskId.trim() : "";
        const action = typeof body.action === "string" ? body.action : "";
        if (!taskId || !["approve", "cancel", "retry"].includes(action)) {
          return Response.json({ error: "A taskId and action (approve, cancel, retry) are required." }, { status: 400 });
        }

        const db = supabaseAdmin as any;
        const { data: task, error: taskError } = await db.from("autonomous_tasks")
          .select("id,user_id,status,requires_approval,approved_at,attempt_count,max_retries")
          .eq("id", taskId)
          .eq("user_id", userId)
          .maybeSingle();
        if (taskError) return Response.json({ error: "Could not load autonomous task." }, { status: 500 });
        if (!task) return Response.json({ error: "Task not found." }, { status: 404 });

        let update: Record<string, unknown>;
        let allowedStatuses: string[];
        let eventType: string;
        let message: string;

        if (action === "approve") {
          if (task.status !== "awaiting_approval") return Response.json({ error: "Only tasks awaiting approval can be approved." }, { status: 409 });
          update = { status: "queued", approved_at: new Date().toISOString(), approved_by: userId, updated_at: new Date().toISOString() };
          allowedStatuses = ["awaiting_approval"];
          eventType = "approved";
          message = "You approved this task to run.";
        } else if (action === "cancel") {
          if (!["queued", "retrying", "awaiting_approval"].includes(task.status)) {
            return Response.json({ error: "A task can only be cancelled before a worker begins executing it." }, { status: 409 });
          }
          update = { status: "cancelled", cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() };
          allowedStatuses = [task.status];
          eventType = "cancelled";
          message = "Task cancelled by the user.";
        } else {
          if (task.status !== "failed") return Response.json({ error: "Only failed tasks can be retried manually." }, { status: 409 });
          if (task.attempt_count >= 10) return Response.json({ error: "This task has reached the database retry limit. Create a new task to try again." }, { status: 409 });
          const mustReapprove = task.requires_approval && !task.approved_at;
          const nextRetryBudget = Math.min(10, Math.max(task.max_retries, task.attempt_count + 3));
          update = {
            status: mustReapprove ? "awaiting_approval" : "queued",
            run_after: new Date().toISOString(),
            max_retries: nextRetryBudget,
            last_error: null,
            completed_at: null,
            cancelled_at: null,
            updated_at: new Date().toISOString(),
          };
          allowedStatuses = ["failed"];
          eventType = mustReapprove ? "approval_requested" : "queued";
          message = mustReapprove ? "Task was retried and is waiting for your approval." : "Task was queued for a manual retry.";
        }

        const { data: updated, error: updateError } = await db.from("autonomous_tasks")
          .update(update)
          .eq("id", taskId)
          .eq("user_id", userId)
          .in("status", allowedStatuses)
          .select(TASK_SELECT)
          .maybeSingle();
        if (updateError) return Response.json({ error: "Could not update autonomous task." }, { status: 500 });
        if (!updated) return Response.json({ error: "Task state changed. Reload it and try again." }, { status: 409 });

        await insertEvent(db, userId, taskId, eventType, message, { action });
        return Response.json({ task: updated });
      },
    },
  },
});
