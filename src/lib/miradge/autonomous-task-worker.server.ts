import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sendPushToUser } from "@/lib/miradge/web-push.server";
import { autonomousRetryDelaySeconds, shouldRetryAutonomousTask, nextCreditResumeAt, CREDIT_RESUME_LABEL, MAX_CREDIT_DEFERRALS } from "@/lib/miradge/autonomous-task-contract";

type CreditResource = "cowork" | "research";
type CreditOutcome = {
  allowed: boolean;
  requestUsed?: boolean;
  resourceUsed?: boolean;
  message?: string;
};

export type AutonomousTaskDependencies = {
  consumeCredits: (userId: string, resource: CreditResource) => Promise<CreditOutcome>;
  refundCredits: (userId: string, resource: CreditResource) => Promise<void>;
  runGeneral: (goal: string) => Promise<string>;
  runDeepResearch: (goal: string) => Promise<{ report?: string }>;
};

type AutonomousTaskRow = {
  id: string;
  user_id: string;
  project_id: string | null;
  title: string;
  task_type: string;
  status: string;
  trigger_time: string;
  run_after: string;
  payload: Record<string, unknown>;
  attempt_count: number;
  max_retries: number;
  requires_approval: boolean;
  approved_at: string | null;
  lease_token: string | null;
  lease_expires_at: string | null;
  last_error: string | null;
  completed_at: string | null;
};

type WorkerSummary = {
  claimed: number;
  completed: number;
  retrying: number;
  failed: number;
  leaseLost: number;
  error?: string;
};

class PermanentTaskError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentTaskError";
  }
}

/** Credits ran out: the task waits for the daily 5:30 PM IST resume instead of failing. */
class CreditLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CreditLimitError";
  }
}

function normalizeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "Unknown autonomous task error.";
  return message.slice(0, 2000);
}

function classifyFailure(error: unknown): { message: string; permanent: boolean; leaseLost: boolean } {
  const message = normalizeError(error);
  const lower = message.toLowerCase();
  const providerUnavailableReason = typeof error === "object" && error !== null
    && "providerUnavailableReason" in error
    ? (error as { providerUnavailableReason?: unknown }).providerUnavailableReason
    : null;
  return {
    message,
    // Missing provider/vision configuration will not improve by retrying. A
    // configured provider failure can be transient (quota/rate-limit/network),
    // so it follows the normal bounded retry policy.
    permanent: error instanceof PermanentTaskError
      || providerUnavailableReason === "not-configured"
      || providerUnavailableReason === "vision-not-configured"
      || lower.includes("allowance exhausted")
      || lower.includes("usage accounting unavailable"),
    leaseLost: typeof error === "object" && error !== null && "code" in error
      && (error as { code?: unknown }).code === "40001",
  };
}

async function appendEvent(
  task: AutonomousTaskRow,
  eventType: string,
  message: string,
  data: Record<string, unknown> = {},
) {
  const { error } = await (supabaseAdmin as any).from("autonomous_task_events").insert({
    task_id: task.id,
    user_id: task.user_id,
    event_type: eventType,
    message: message.slice(0, 2000),
    data,
  });
  if (error) throw new Error("Could not record autonomous task progress: " + error.message);
}

async function terminalNotification(
  task: AutonomousTaskRow,
  outcome: "success" | "failure",
  message: string,
  artifactId?: string,
) {
  const notification = {
    user_id: task.user_id,
    schedule_id: null,
    title: (outcome === "success" ? "Task completed: " : "Task failed: ") + task.title.slice(0, 130),
    body: message.slice(0, 2000),
    kind: outcome === "success" ? "success" : "failure",
    href: artifactId ? "/workspace?tab=artifacts" : "/workspace",
    dedupe_key: "autonomous:" + task.id + ":" + outcome + ":" + task.attempt_count,
  };

  const { data, error } = await (supabaseAdmin as any)
    .from("user_notifications")
    .upsert(notification, { onConflict: "user_id,dedupe_key", ignoreDuplicates: true })
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("[MIRADGE autonomous notification]", error.code, error.message);
    return;
  }
  if (data?.id) {
    try {
      await sendPushToUser(task.user_id, {
        id: data.id,
        title: notification.title,
        body: notification.body,
        kind: notification.kind,
        href: notification.href,
      });
    } catch (error) {
      // In-app notifications are durable even when OS push isn't configured.
      console.error("[MIRADGE autonomous push]", normalizeError(error));
    }
  }
}

async function deferUntilCreditResume(
  task: AutonomousTaskRow,
  stepId: string | null,
  message: string,
  deferrals: number,
): Promise<"retrying" | "leaseLost"> {
  const resumeAt = nextCreditResumeAt().toISOString();
  const { data: updated, error: updateError } = await (supabaseAdmin as any)
    .from("autonomous_tasks")
    .update({
      status: "retrying",
      run_after: resumeAt,
      // A paused task has not really been attempted, so it keeps its retry budget.
      attempt_count: Math.max(0, task.attempt_count - 1),
      payload: { ...(task.payload ?? {}), creditDeferrals: deferrals },
      last_error: message,
      worker_id: null,
      lease_token: null,
      lease_expires_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", task.id)
    .eq("user_id", task.user_id)
    .eq("status", "executing")
    .eq("lease_token", task.lease_token)
    .select("id")
    .maybeSingle();
  if (updateError || !updated) return "leaseLost";

  if (stepId) {
    // The attempt number is reused on resume, so drop this unstarted step row (unique per attempt).
    await (supabaseAdmin as any).from("autonomous_task_steps").delete()
      .eq("id", stepId).eq("task_id", task.id).eq("user_id", task.user_id);
  }
  await appendEvent(task, "retrying", "Credit limit reached. The task will resume automatically at " + CREDIT_RESUME_LABEL + ".", {
    reason: "credit_limit", resumeAt, deferrals,
  });
  try {
    await (supabaseAdmin as any).from("user_notifications").upsert({
      user_id: task.user_id,
      schedule_id: null,
      title: "Limit reached - " + task.title.slice(0, 100),
      body: "Your credits ran out. MIRADGE saved this task and will continue it automatically at " + CREDIT_RESUME_LABEL + ".",
      kind: "info",
      href: "/workspace",
      dedupe_key: "autonomous:" + task.id + ":paused:" + deferrals,
    }, { onConflict: "user_id,dedupe_key", ignoreDuplicates: true });
  } catch (e) {
    console.error("[MIRADGE autonomous pause notice]", normalizeError(e));
  }
  return "retrying";
}

async function handleFailure(
  task: AutonomousTaskRow,
  stepId: string | null,
  resource: CreditResource,
  error: unknown,
  dependencies: AutonomousTaskDependencies,
  charged: boolean,
): Promise<"retrying" | "failed" | "leaseLost"> {
  const failure = classifyFailure(error);

  if (charged) {
    try {
      await dependencies.refundCredits(task.user_id, resource);
    } catch (refundError) {
      console.error("[MIRADGE autonomous refund]", task.id, normalizeError(refundError));
    }
  }

  if (failure.leaseLost) return "leaseLost";

  if (error instanceof CreditLimitError) {
    const deferrals = Number((task.payload as any)?.creditDeferrals ?? 0) + 1;
    if (deferrals <= MAX_CREDIT_DEFERRALS) {
      return await deferUntilCreditResume(task, stepId, failure.message, deferrals);
    }
  }

  const retryable = shouldRetryAutonomousTask({ attemptCount: task.attempt_count, maxRetries: task.max_retries, permanentFailure: failure.permanent });
  const terminal = !retryable;
  const status = terminal ? "failed" : "retrying";
  const retrySeconds = autonomousRetryDelaySeconds(task.attempt_count);
  const runAfter = new Date(Date.now() + retrySeconds * 1000).toISOString();

  const { data: updated, error: updateError } = await (supabaseAdmin as any)
    .from("autonomous_tasks")
    .update({
      status,
      run_after: terminal ? task.run_after : runAfter,
      last_error: failure.message,
      completed_at: terminal ? new Date().toISOString() : null,
      worker_id: null,
      lease_token: null,
      lease_expires_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", task.id)
    .eq("user_id", task.user_id)
    .eq("status", "executing")
    .eq("lease_token", task.lease_token)
    .select("id,status")
    .maybeSingle();

  // Another worker recovered or claimed the lease. Do not overwrite its state.
  if (updateError || !updated) return "leaseLost";

  if (stepId) {
    await (supabaseAdmin as any).from("autonomous_task_steps").update({
      status,
      error_message: failure.message,
      completed_at: terminal ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
      .eq("id", stepId)
      .eq("task_id", task.id)
      .eq("user_id", task.user_id)
      .eq("attempt_number", task.attempt_count);
  }

  await appendEvent(
    task,
    status,
    terminal ? "Task failed." : "Task failed on this attempt and will retry.",
    { attemptCount: task.attempt_count, maxRetries: task.max_retries, error: failure.message, runAfter: terminal ? null : runAfter },
  );

  if (terminal) {
    await terminalNotification(task, "failure", failure.message);
    return "failed";
  }
  return "retrying";
}

async function executeClaimedTask(
  task: AutonomousTaskRow,
  dependencies: AutonomousTaskDependencies,
): Promise<"completed" | "retrying" | "failed" | "leaseLost"> {
  let leaseLost = false;
  const leaseHeartbeat = setInterval(async () => {
    try {
      const { data, error } = await (supabaseAdmin as any).from("autonomous_tasks")
        .update({
          lease_expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", task.id)
        .eq("user_id", task.user_id)
        .eq("status", "executing")
        .eq("lease_token", task.lease_token)
        .select("id")
        .maybeSingle();
      if (error) {
        console.warn("[MIRADGE autonomous lease heartbeat]", task.id, error.code, error.message);
        return;
      }
      if (!data) leaseLost = true;
    } catch (error) {
      // A transient heartbeat transport error is not proof that the lease was
      // lost; the atomic completion RPC will make the final ownership decision.
      console.warn("[MIRADGE autonomous lease heartbeat]", task.id, normalizeError(error));
    }
  }, 45_000);

  let stepId: string | null = null;
  let resource: CreditResource = task.task_type === "deep_research" ? "research" : "cowork";
  let charged = false;

  try {
    if (!task.lease_token) throw new Error("The claimed task has no lease token.");
    if (!["ai_task", "deep_research"].includes(task.task_type)) {
      throw new PermanentTaskError("This task type has no registered server-side executor yet: " + task.task_type);
    }
    const goal = typeof task.payload?.goal === "string" ? task.payload.goal.trim() : "";
    if (!goal || goal.length > 16_000) {
      throw new PermanentTaskError("Task payload must contain a goal between 1 and 16,000 characters.");
    }

    const { data: step, error: stepError } = await (supabaseAdmin as any)
      .from("autonomous_task_steps")
      .insert({
        task_id: task.id,
        user_id: task.user_id,
        attempt_number: task.attempt_count,
        step_index: 0,
        action_type: task.task_type,
        status: "executing",
        input: { goal },
        started_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (stepError || !step) throw new Error("Could not create task execution step: " + (stepError?.message ?? "unknown error"));
    stepId = step.id;

    await appendEvent(task, "step_started", "Started " + (task.task_type === "deep_research" ? "deep research" : "AI task") + ".", {
      attemptCount: task.attempt_count,
      stepIndex: 0,
      taskType: task.task_type,
    });

    const credit = await dependencies.consumeCredits(task.user_id, resource);
    if (!credit.allowed) throw new CreditLimitError(credit.message ?? "Task credits are unavailable.");
    charged = true;

    await appendEvent(task, "progress", "MIRADGE is working on the task.", { attemptCount: task.attempt_count });

    const output = task.task_type === "deep_research"
      ? (await dependencies.runDeepResearch(goal)).report?.trim() ?? ""
      : (await dependencies.runGeneral(goal)).trim();

    if (!output) throw new Error("The task returned an empty result; no Artifact was saved.");
    if (leaseLost) throw Object.assign(new Error("Task lease was lost while the executor was running."), { code: "40001" });

    const taskResult = {
      taskType: task.task_type,
      attemptCount: task.attempt_count,
      completedAt: new Date().toISOString(),
      outputPreview: output.slice(0, 1000),
    };
    const { data: completed, error: completionError } = await (supabaseAdmin as any).rpc("complete_autonomous_task", {
      p_user_id: task.user_id,
      p_task_id: task.id,
      p_lease_token: task.lease_token,
      p_artifact_title: task.title,
      p_artifact_kind: task.task_type === "deep_research" ? "report" : "document",
      p_artifact_content: output,
      p_artifact_metadata: { taskType: task.task_type },
      p_task_result: taskResult,
    });
    if (completionError) throw Object.assign(new Error(completionError.message ?? "Could not commit task output."), { code: completionError.code });

    const completedRow = Array.isArray(completed) ? completed[0] : completed;
    const artifactId = completedRow?.artifact_id;
    if (!artifactId) throw new Error("Task completion returned no Artifact id.");

    await terminalNotification(
      task,
      "success",
      "MIRADGE finished the task and saved its output as an Artifact.",
      artifactId,
    );
    return "completed";
  } catch (error) {
    if (leaseLost) {
      if (charged) {
        try { await dependencies.refundCredits(task.user_id, resource); }
        catch (refundError) { console.error("[MIRADGE autonomous refund after lease loss]", task.id, normalizeError(refundError)); }
      }
      return "leaseLost";
    }
    return await handleFailure(task, stepId, resource, error, dependencies, charged);
  } finally {
    clearInterval(leaseHeartbeat);
  }
}

/**
 * Called by the existing authenticated one-minute /api/cron worker.
 * The database claim RPC uses SKIP LOCKED + lease tokens so overlapping cron
 * invocations cannot execute the same task concurrently.
 */
export async function processAutonomousTaskQueue(
  dependencies: AutonomousTaskDependencies,
  batchSize = 1,
): Promise<WorkerSummary> {
  const workerId = "vercel-cron:" + (process.env.VERCEL_REGION || "default") + ":" + randomUUID();
  const { data, error } = await (supabaseAdmin as any).rpc("claim_autonomous_tasks", {
    p_worker_id: workerId,
    p_lease_seconds: 600,
    p_batch_size: Math.min(5, Math.max(1, Math.floor(batchSize))),
  });

  if (error) {
    console.error("[MIRADGE autonomous claim]", error.code, error.message);
    return { claimed: 0, completed: 0, retrying: 0, failed: 0, leaseLost: 0, error: "Could not claim autonomous tasks." };
  }

  const returnedRows = (Array.isArray(data) ? data : []) as AutonomousTaskRow[];

  // The claim RPC also returns tasks that became terminally failed after an
  // expired lease, so their owners receive a durable notification instead of
  // only seeing a stale status on the next visit.
  const recoveredFailures = returnedRows.filter((task) => task.status === "failed" && !task.lease_token);
  for (const task of recoveredFailures) {
    await terminalNotification(
      task,
      "failure",
      task.last_error ?? "The previous task worker stopped and the retry budget was exhausted.",
    );
  }

  const claimed = returnedRows.filter((task) => task.status === "executing" && Boolean(task.lease_token));
  const outcomes = await Promise.all(claimed.map((task) => executeClaimedTask(task, dependencies)));
  return {
    claimed: claimed.length,
    completed: outcomes.filter((outcome) => outcome === "completed").length,
    retrying: outcomes.filter((outcome) => outcome === "retrying").length,
    failed: recoveredFailures.length + outcomes.filter((outcome) => outcome === "failed").length,
    leaseLost: outcomes.filter((outcome) => outcome === "leaseLost").length,
  };
}
