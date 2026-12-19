import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database, Json } from "@/integrations/supabase/types";
import { createUserSupabaseClient } from "@/lib/miradge/supabase-user.server";
import { requiresAgentApproval } from "@/lib/miradge/agent-intent";
import { consumeAgentCredit, refundCredit } from "@/lib/miradge/credits.server";
import { quotaResponse } from "@/lib/miradge/quota.server";
import { deviceMayCreate, isPhoneDevice, parseTarget, pollTargetFor } from "@/lib/miradge/agent-target";
import { deviceOwnsTask, withDeviceOwner, withoutDeviceOwner } from "@/lib/miradge/agent-device-lease";

type TaskStatus = "pending" | "planning" | "awaiting_user_approval" | "executing" | "completed" | "failed" | "cancelled";
type TaskKind = "browser" | "desktop" | "code";

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  const authorization = /^Bearer\s+(.+)$/i.exec(value.trim())?.[1];
  return authorization ?? request.headers.get("X-MIRADGE-AGENT-TOKEN")?.trim() ?? null;
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function authenticatedSupabase(request: Request) {
  const token = bearer(request);
  // Do not fall back to unqualified keys: those may belong to the retired project.
  if (!token) return null;
  try {
    return createUserSupabaseClient(token);
  } catch {
    return null;
  }
}

async function authContext(request: Request): Promise<{
  userId: string;
  client: SupabaseClient<Database>;
  device: boolean;
  deviceId?: string;
  deviceName?: string;
} | null> {
  const token = bearer(request);
  if (!token) return null;

  // Device pairing tokens are opaque random secrets, not Supabase JWTs.
  // Check them directly first to avoid an unnecessary Supabase Auth request on
  // every background poll (which can trigger auth/API rate limits).
  if (token.split(".").length !== 3) {
    const db = supabaseAdmin as any;
    const { data: device } = await db.from("agent_devices")
      .select("id,user_id,revoked_at,expires_at,name")
      .eq("token_hash", hash(token)).maybeSingle();
    if (!device || device.revoked_at || device.name === "MIRADGE Desktop · pending" || (device.expires_at && new Date(device.expires_at) <= new Date())) return null;
    return { userId: device.user_id, client: supabaseAdmin, device: true, deviceId: device.id, deviceName: device.name };
  }

  const client = authenticatedSupabase(request);
  if (client) {
    try {
      const { data } = await client.auth.getUser();
      if (data.user?.id) return { userId: data.user.id, client, device: false };
    } catch {
      // Fall through to device-token authentication.
    }
  }
  const db = supabaseAdmin as any;
  const { data: device } = await db.from("agent_devices")
    .select("id,user_id,revoked_at,expires_at,name")
    .eq("token_hash", hash(token)).maybeSingle();
  if (!device || device.revoked_at || device.name === "MIRADGE Desktop · pending" || (device.expires_at && new Date(device.expires_at) <= new Date())) return null;
  return { userId: device.user_id, client: supabaseAdmin, device: true, deviceId: device.id, deviceName: device.name };
}

export const Route = createFileRoute("/api/agent/tasks")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await authContext(request);
        if (!auth) return Response.json({ error: "Unauthorized" }, { status: 401 });
        if (auth.device && auth.deviceId) {
          const heartbeatBefore = new Date(Date.now() - 30_000).toISOString();
          await (supabaseAdmin as any).from("agent_devices")
            .update({ last_seen_at: new Date().toISOString() })
            .eq("id", auth.deviceId)
            .or("last_seen_at.is.null,last_seen_at.lt." + heartbeatBefore);
        }
        // Queue polling is a hot path. Paired devices only refresh their
        // heartbeat here; stale-task recovery runs on user-authenticated history
        // reads instead of repeating multiple database writes on every poll.
        if (!auth.device) {
          const now = new Date().toISOString();
          const staleBefore = new Date(Date.now() - 15 * 60 * 1000).toISOString();
          // Expire only tasks that were never claimed. A user approval refreshes
          // updated_at, so a legitimately resumed task receives a fresh pickup window.
          await (supabaseAdmin as any).from("agent_tasks").update({
            status: "cancelled",
            error: "Expired before an agent claimed this task. Submit it again to run it.",
            completed_at: now,
            updated_at: now,
          }).eq("user_id", auth.userId).in("status", ["pending", "planning"]).lt("updated_at", staleBefore);

          // Recover tasks whose paired executor disappeared while they were
          // executing. The conditional updated_at filter makes this a single
          // atomic transition; only the request that wins the update can refund.
          const staleExecutionBefore = new Date(Date.now() - 2 * 60 * 1000).toISOString();
          const { data: staleExecutingTasks, error: staleExecutionError } = await (supabaseAdmin as any)
            .from("agent_tasks")
            .update({
              status: "failed",
              error: "The paired agent stopped renewing its execution lease for over 2 minutes. Retry this task to continue.",
              completed_at: now,
              updated_at: now,
            })
            .eq("user_id", auth.userId)
            .eq("status", "executing")
            .lt("updated_at", staleExecutionBefore)
            .select("id,result");
          if (!staleExecutionError && Array.isArray(staleExecutingTasks)) {
            for (const staleTask of staleExecutingTasks) {
              const result = staleTask?.result && typeof staleTask.result === "object"
                ? staleTask.result as Record<string, unknown>
                : {};
              const billing = result.billing && typeof result.billing === "object"
                ? result.billing as Record<string, unknown>
                : {};
              if (billing.coworkCharged === true && billing.coworkPlan !== "byo") {
                await refundCredit(request, "cowork");
              }
            }
          }
        }

        const url = new URL(request.url);
        const requestedStatus = url.searchParams.get("status");
        const allowedStatuses: TaskStatus[] = ["pending", "planning", "awaiting_user_approval", "executing", "completed", "failed", "cancelled"];
        if (requestedStatus && !allowedStatuses.includes(requestedStatus as TaskStatus)) {
          return Response.json({ error: "Invalid task status filter" }, { status: 400 });
        }
        const status = requestedStatus as TaskStatus | null;
        const requestedKind = url.searchParams.get("kind");
        const requestedKinds = url.searchParams.get("kinds")?.split(",").filter(Boolean) ?? (requestedKind ? [requestedKind] : []);
        const allowedKinds: TaskKind[] = ["browser", "desktop", "code"];
        if (requestedKinds.some((value) => !allowedKinds.includes(value as TaskKind)) || new Set(requestedKinds).size !== requestedKinds.length || requestedKinds.length > allowedKinds.length) {
          return Response.json({ error: "Invalid task kind filter" }, { status: 400 });
        }
        const kinds = requestedKinds as TaskKind[];
        const cloudCodeWorker = auth.device && auth.deviceName === "MIRADGE Cloud Code Worker";
        if (cloudCodeWorker && kinds.some((kind) => kind !== "code")) {
          return Response.json({ error: "Cloud code workers may poll code tasks only." }, { status: 403 });
        }
        let query = auth.client
          .from("agent_tasks")
          .select("id,kind,status,title,instructions,result,error,created_at,started_at,completed_at,updated_at")
          .eq("user_id", auth.userId);
        // Paired executors order by last activity so a freshly approved older task
        // cannot be hidden behind newer rows. User history stays creation-ordered.
        if (auth.device) {
          query = query
            .gte("updated_at", new Date(Date.now() - 15 * 60 * 1000).toISOString())
            .order("updated_at", { ascending: false });
        } else {
          query = query.order("created_at", { ascending: false });
        }
        query = query.limit(20);
        if (cloudCodeWorker) query = query.eq("kind", "code");
        if (status) query = query.eq("status", status);
        if (kinds.length === 1) query = query.eq("kind", kinds[0]);
        else if (kinds.length > 1) query = query.in("kind", kinds);
        // Tasks carry a target device. Phones only see phone tasks; the PC and Chrome never see them.
        const wantTarget = auth.device ? pollTargetFor(auth.deviceName, url.searchParams.get("target")) : (url.searchParams.get("target") === "phone" || url.searchParams.get("target") === "pc" ? url.searchParams.get("target") : null);
        if (wantTarget === "phone") query = query.filter("instructions->>target", "eq", "phone");
        else if (wantTarget === "pc") query = query.or("instructions->>target.is.null,instructions->>target.neq.phone");

        const { data, error } = await query;
        if (error) return Response.json({ error: "Could not load tasks" }, { status: 500 });
        return Response.json({ tasks: data ?? [] });
      },

      POST: async ({ request }) => {
        const auth = await authContext(request);
        if (!auth) return Response.json({ error: "Unauthorized" }, { status: 401 });

        let body: { kind?: TaskKind; title?: string; instructions?: unknown };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return Response.json({ error: "Invalid JSON" }, { status: 400 });
        }

        const target = parseTarget((body.instructions as { target?: unknown } | undefined)?.target);
        if (!target) return Response.json({ error: "Invalid task target" }, { status: 400 });
        if (auth.device && !deviceMayCreate(auth.deviceName, body.kind, target)) return Response.json({ error: isPhoneDevice(auth.deviceName) ? "Phones may send desktop tasks to the PC only." : "Paired devices may create browser tasks, or desktop tasks for the phone." }, { status: 403 });
        if (!["browser", "desktop", "code"].includes(body.kind ?? "")) {
          return Response.json({ error: "Invalid task kind" }, { status: 400 });
        }
        const kind = body.kind as TaskKind;
        if (typeof body.title !== "string" || !body.title.trim() || body.title.length > 200) {
          return Response.json({ error: "Invalid task title" }, { status: 400 });
        }
        const title = body.title.trim();
        if (!body.instructions || typeof body.instructions !== "object" || Array.isArray(body.instructions)) {
          return Response.json({ error: "Task instructions required" }, { status: 400 });
        }

        const instructions = body.instructions as { actions?: unknown[]; goal?: unknown; pageContext?: unknown; tabId?: unknown; fileIds?: unknown; fileAttachments?: unknown; workflowId?: unknown; eventTriggerId?: unknown; eventId?: unknown; forceApproval?: unknown };
        if (instructions.workflowId !== undefined && (
          body.kind !== "browser" ||
          typeof instructions.workflowId !== "string" ||
          !/^[0-9a-f-]{36}$/i.test(instructions.workflowId)
        )) {
          return Response.json({ error: "Invalid saved workflow reference." }, { status: 400 });
        }
        const fileIds = instructions.fileIds;
        if (fileIds !== undefined && (
          body.kind !== "browser" ||
          !Array.isArray(fileIds) ||
          fileIds.length > 6 ||
          new Set(fileIds).size !== fileIds.length ||
          fileIds.some(id => typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id))
        )) {
          return Response.json({ error: "Browser attachments must be selected in the Chrome panel (up to 6 files)." }, { status: 400 });
        }
        if (fileIds !== undefined) {
          const metadata = instructions.fileAttachments;
          if (!Array.isArray(metadata) || metadata.length !== fileIds.length ||
            metadata.some((item) => {
              if (!item || typeof item !== "object" || Array.isArray(item)) return true;
              const attachment = item as Record<string, unknown>;
              return !fileIds.includes(attachment.id) ||
                typeof attachment.name !== "string" || attachment.name.length > 240 ||
                typeof attachment.type !== "string" || attachment.type.length > 120 ||
                !Number.isSafeInteger(attachment.size) ||
                Number(attachment.size) < 0 || Number(attachment.size) > 5 * 1024 * 1024;
            }) ||
            metadata.reduce((sum, item) => {
              if (!item || typeof item !== "object" || Array.isArray(item)) return sum;
              return sum + Number((item as Record<string, unknown>).size);
            }, 0) > 5 * 1024 * 1024
          ) {
            return Response.json({ error: "File attachment metadata is invalid or exceeds the 5 MB local limit." }, { status: 400 });
          }
        }
        if (auth.device) {
          if (typeof instructions.goal !== "string" || !instructions.goal.trim() || instructions.goal.length > 4000 || (instructions.actions?.length ?? 0) !== 0) {
            return Response.json({ error: "Paired device tasks require a goal of up to 4,000 characters and no direct actions." }, { status: 400 });
          }
          if (typeof instructions.pageContext === "string" && instructions.pageContext.length > 12000) return Response.json({ error: "Page context is too large." }, { status: 400 });
          if (instructions.tabId !== undefined && (!Number.isSafeInteger(instructions.tabId) || Number(instructions.tabId) <= 0)) return Response.json({ error: "Invalid active tab." }, { status: 400 });
        }
        const eventTriggerId = typeof instructions.eventTriggerId === "string" ? instructions.eventTriggerId : "";
        const eventId = typeof instructions.eventId === "string" ? instructions.eventId : "";
        const forceEventApproval = instructions.forceApproval === true;
        const isCloudCodeWorker = auth.device && auth.deviceName === "MIRADGE Cloud Code Worker";
        if (isCloudCodeWorker && (!forceEventApproval || !eventTriggerId || !eventId)) {
          return Response.json({ error: "Cloud code workers may create only approval-gated webhook tasks." }, { status: 403 });
        }
        if (forceEventApproval || eventTriggerId || eventId) {
          if (!auth.device || auth.deviceName !== "MIRADGE Cloud Code Worker" || kind !== "code" ||
            !forceEventApproval || !/^[a-z0-9_-]{3,64}$/i.test(eventTriggerId) ||
            !/^[A-Za-z0-9._:-]{1,128}$/.test(eventId)) {
            return Response.json({ error: "Only a paired cloud code worker may create approval-gated event tasks." }, { status: 403 });
          }
          const { data: existingEventTask, error: dedupeError } = await (supabaseAdmin as any)
            .from("agent_tasks")
            .select("id,status,title")
            .eq("user_id", auth.userId)
            .contains("instructions", { eventTriggerId, eventId })
            .maybeSingle();
          if (dedupeError) return Response.json({ error: "Could not verify event idempotency." }, { status: 503 });
          if (existingEventTask) return Response.json({ task: existingEventTask, duplicate: true });
        }

        const status: TaskStatus = forceEventApproval || requiresAgentApproval(instructions)
          ? "awaiting_user_approval"
          : "pending";

        const { data, error } = await auth.client
          .from("agent_tasks")
          .insert({
            user_id: auth.userId,
            kind,
            title,
            instructions: instructions as unknown as Json,
            status,
          })
          .select("id,kind,status,title,instructions,created_at")
          .single();

        if (error) return Response.json({ error: "Could not create task" }, { status: 500 });
        return Response.json({ task: data }, { status: 201 });
      },

      PATCH: async ({ request }) => {
        const auth = await authContext(request);
        if (!auth) return Response.json({ error: "Unauthorized" }, { status: 401 });

        let body: { taskId?: string; status?: TaskStatus; result?: unknown; error?: string; heartbeat?: boolean };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return Response.json({ error: "Invalid JSON" }, { status: 400 });
        }

        const validStatuses: TaskStatus[] = [
          "pending",
          "planning",
          "awaiting_user_approval",
          "executing",
          "completed",
          "failed",
          "cancelled",
        ];
        if (!body.taskId || !body.status || !validStatuses.includes(body.status)) {
          return Response.json({ error: "Valid taskId and status required" }, { status: 400 });
        }

        const currentResultQuery = auth.client
          .from("agent_tasks")
          .select("status,result,updated_at")
          .eq("id", body.taskId)
          .eq("user_id", auth.userId)
          .maybeSingle();
        const { data: currentTask } = await currentResultQuery;

        const currentResult =
          currentTask?.result && typeof currentTask.result === "object"
            ? (currentTask.result as Record<string, unknown>)
            : {};
        const billing =
          currentResult.billing && typeof currentResult.billing === "object"
            ? (currentResult.billing as Record<string, unknown>)
            : {};
        const coworkCharged = billing.coworkCharged === true;
        const coworkByo = billing.coworkPlan === "byo";
        let coworkPlan = "normal";
        const currentStatus = currentTask?.status as TaskStatus | undefined;

        if (!currentStatus) {
          return Response.json({ error: "Task not found" }, { status: 404 });
        }

        // A paired executor renews its lease independently of model/tool progress.
        // Heartbeats are owner-bound and cannot change task status or task output.
        if (body.heartbeat === true) {
          if (!auth.device || !auth.deviceId || currentStatus !== "executing" || !deviceOwnsTask(currentResult, auth.deviceId)) {
            return Response.json({ error: "Only the active paired executor can renew this task lease." }, { status: 409 });
          }
          const leaseResult = { ...currentResult, leaseHeartbeatAt: new Date().toISOString() };
          const { data: renewed, error: renewError } = await auth.client
            .from("agent_tasks")
            .update({ result: leaseResult as unknown as Json, updated_at: new Date().toISOString() })
            .eq("id", body.taskId)
            .eq("user_id", auth.userId)
            .eq("status", "executing")
            .contains("result", { executorDeviceId: auth.deviceId })
            .select("id,status,updated_at")
            .maybeSingle();
          if (renewError) return Response.json({ error: "Could not renew task lease." }, { status: 503 });
          if (!renewed) return Response.json({ error: "Task lease was lost or the task is no longer executing." }, { status: 409 });
          return Response.json({ task: renewed, heartbeat: true });
        }
        if (
          auth.device &&
          (!auth.deviceId || (currentStatus === "executing" && !deviceOwnsTask(currentResult, auth.deviceId)))
        ) {
          return Response.json(
            { error: "This task is assigned to a different paired device. Re-queue it from MIRADGE to transfer execution." },
            { status: 409 },
          );
        }

        // Never let a newly paired browser execute a task left pending from an
        // earlier session. Old tasks require the user to submit them again.
        if (
          auth.device &&
          currentTask?.updated_at &&
          Date.now() - new Date(currentTask.updated_at).getTime() > 15 * 60 * 1000
        ) {
          return Response.json(
            { error: "This task expired. Please submit it again from MIRADGE." },
            { status: 410 },
          );
        }

        const allowedTransitions: Record<TaskStatus, TaskStatus[]> = {
          pending: ["executing", "cancelled"],
          planning: ["pending", "executing", "awaiting_user_approval", "failed", "cancelled"],
          awaiting_user_approval: ["pending", "cancelled"],
          executing: ["executing", "completed", "failed", "cancelled"],
          completed: [],
          failed: [],
          cancelled: [],
        };

        if (!allowedTransitions[currentStatus].includes(body.status)) {
          return Response.json(
            { error: "Invalid task state transition" },
            { status: 409 },
          );
        }

        // A claim is the first executing transition and has no result payload.
        // Once a task is executing, only the active executor may write progress
        // (which always includes a result). Reject a second bare claim so a
        // second paired device cannot execute the same desktop task concurrently.
        if (body.status === "executing" && currentStatus === "executing" && body.result === undefined) {
          return Response.json({ error: "Task is already being executed by a paired agent." }, { status: 409 });
        }

        if (
          body.status === "executing" &&
          !coworkCharged &&
          (currentTask?.status === "pending" || currentTask?.status === "planning")
        ) {
          const cowork = await consumeAgentCredit(request, "cowork");
          if (!cowork.allowed) return quotaResponse({ ...cowork, resource: "cowork" });
          coworkPlan = cowork.plan === "byo" ? "byo" : "normal";
        }

        const update: Database["public"]["Tables"]["agent_tasks"]["Update"] = {
          status: body.status,
          updated_at: new Date().toISOString(),
        };

        if (body.status === "executing" && currentStatus !== "executing") {
          update.started_at = new Date().toISOString();
        }
        if (["completed", "failed", "cancelled"].includes(body.status)) {
          update.completed_at = new Date().toISOString();
        }
        const nextBilling =
          body.status === "executing" && !coworkCharged
            ? { ...billing, coworkCharged: true, coworkPlan }
            : billing;

        const incomingResult = body.result && typeof body.result === "object" && !Array.isArray(body.result)
          ? body.result as Record<string, unknown>
          : null;
        if (body.status === "pending" && currentStatus === "awaiting_user_approval" && !auth.device) {
          // Approval releases the previous device lease so another currently
          // paired executor can safely resume the task.
          update.result = withoutDeviceOwner(currentResult) as unknown as Json;
        } else if (incomingResult) {
          const nextResult = { ...incomingResult, billing: nextBilling };
          update.result = (auth.device && auth.deviceId
            ? withDeviceOwner(nextResult, auth.deviceId)
            : nextResult) as unknown as Json;
        } else if (body.status === "executing" && !coworkCharged) {
          const nextResult = { ...currentResult, billing: nextBilling };
          update.result = (auth.device && auth.deviceId
            ? withDeviceOwner(nextResult, auth.deviceId)
            : nextResult) as unknown as Json;
        } else if (coworkCharged && ["awaiting_user_approval", "executing", "completed"].includes(body.status)) {
          const nextResult = { ...currentResult, billing };
          update.result = (auth.device && auth.deviceId
            ? withDeviceOwner(nextResult, auth.deviceId)
            : nextResult) as unknown as Json;
        }
        if (body.error !== undefined) update.error = body.error.slice(0, 2000);

        let query = auth.client
          .from("agent_tasks")
          .update(update)
          .eq("id", body.taskId)
          .eq("user_id", auth.userId);

        if (body.status === "executing") {
          // A pending/planning -> executing update claims work; executing ->
          // executing writes an observed step result from the same executor.
          query = currentStatus === "executing"
            ? query.eq("status", "executing")
            : query.in("status", ["pending", "planning"]);
          if (auth.device && auth.deviceId && currentStatus === "executing") {
            query = query.contains("result", { executorDeviceId: auth.deviceId });
          }
        } else if (body.status === "pending") {
          if (auth.device) {
            return Response.json({ error: "Only the user can approve a task." }, { status: 403 });
          }
          query = query.eq("status", "awaiting_user_approval");
        } else if (auth.device) {
          query = query.in("status", ["executing"]);
          if (auth.deviceId) query = query.contains("result", { executorDeviceId: auth.deviceId });
        } else if (["completed", "failed"].includes(body.status)) {
          return Response.json({ error: "Only the local agent can finish execution." }, { status: 403 });
        }

        const { data, error } = await query.select("id,kind,status,title,instructions,result,error,created_at,started_at,completed_at,updated_at").maybeSingle();

        if (error) {
          if (body.status === "executing" && !coworkCharged && coworkPlan !== "byo") {
            await refundCredit(request, "cowork");
          }
          return Response.json(
            { error: body.status === "executing" ? "Task was already claimed or requires approval" : "Could not update task" },
            { status: body.status === "executing" ? 409 : 500 },
          );
        }

        if (!data) {
          if (body.status === "executing" && !coworkCharged && coworkPlan !== "byo") {
            await refundCredit(request, "cowork");
          }
          return Response.json(
            { error: body.status === "executing" ? "Task was already claimed or requires approval" : "Task state did not match the requested transition" },
            { status: 409 },
          );
        }

        if (["failed", "cancelled"].includes(body.status) && coworkCharged && !coworkByo) {
          await refundCredit(request, "cowork");
        }

        return Response.json({ task: data });
      },
    },
  },
});