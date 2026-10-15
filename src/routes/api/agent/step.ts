import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { streamMiradge, type ChatMsg } from "@/lib/miradge/driver.server";
import { requiresAgentApproval } from "@/lib/miradge/agent-intent";
import { LIMITS, badRequest, readJson } from "@/lib/miradge/validate.server";
import { MIRADGE_SYSTEM_PROMPT } from "@/lib/miradge/persona";

type Body = {
  taskId?: unknown;
  goal?: unknown;
  observations?: unknown;
  screenshotData?: unknown;
};

type Step = {
  done: boolean;
  summary: string;
  actions: Array<Record<string, unknown>>;
};

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(value.trim())?.[1] ??
    request.headers.get("X-MIRADGE-AGENT-TOKEN")?.trim() ?? null;
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function authenticated(request: Request): Promise<{ userId: string; device: boolean } | null> {
  const token = bearer(request);
  if (!token) return null;

  const expectedUrl = "https://nuqiqssnkbyfaefpbufg.supabase.co";
  const configuredUrl = process.env.SUPABASE_URL_2 || process.env.SUPABASE_URL;
  const url = configuredUrl?.replace(/\/$/, "") === expectedUrl ? expectedUrl : expectedUrl;
  const key =
    process.env.SUPABASE_PUBLISHABLE_KEY_2 ||
    process.env.SUPABASE_ANON_KEY_2 ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY;
  if (url.replace(/\/$/, "") === expectedUrl && key) {
    const client = createClient<Database>(url, key, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    try {
      const { data } = await client.auth.getUser();
      if (data.user?.id) return { userId: data.user.id, device: false };
    } catch {
      // Fall through to device authentication.
    }
  }

  const db = supabaseAdmin as any;
  const { data: device } = await db
    .from("agent_devices")
    .select("user_id,revoked_at,expires_at")
    .eq("token_hash", hash(token))
    .maybeSingle();

  if (!device || device.revoked_at || (device.expires_at && new Date(device.expires_at) <= new Date())) return null;
  return { userId: device.user_id, device: true };
}

function extractStep(text: string): Step | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as Partial<Step>;
    if (typeof parsed.done !== "boolean" || typeof parsed.summary !== "string" || !Array.isArray(parsed.actions)) {
      return null;
    }
    if (parsed.actions.length > 8) return null;
    const actions = parsed.actions
      .filter((action) => action && typeof action === "object")
      .map((action) => action as Record<string, unknown>);
    if (actions.some((action) => action.action !== "shell" || typeof action.command !== "string" || action.command.trim().length === 0 || action.command.length > 12000)) {
      return null;
    }
    return {
      done: parsed.done,
      summary: parsed.summary.slice(0, 1000),
      actions,
    };
  } catch {
    return null;
  }
}

const CODE_AGENT_PROMPT = `You are MIRADGE CODE, an iterative software-engineering agent.

You operate against a real repository workspace through a local execution agent. You MUST reason from observed command output instead of guessing repository contents.

Return ONLY JSON:
{"done":false,"summary":"what you learned / why this step is next","actions":[{"action":"shell","command":"..."}]}

When finished:
{"done":true,"summary":"what was completed and verified","actions":[]}

Available action:
{"action":"shell","command":"..."}

Rules:
- Inspect before editing.
- Use real shell commands to inspect files, git status, package scripts, tests, and build output.
- For requested fixes, make real file changes in the workspace.
- Prefer small targeted edits.
- After edits, run the most relevant tests/typecheck/build.
- If a command fails, diagnose from its actual output and choose the next command.
- Never claim success without command evidence.
- Never use destructive git commands such as reset --hard, clean, force push, or history rewriting.
- Do not commit, push, merge, publish, deploy, delete the repository, or expose secrets unless the user explicitly asks and the action has been approved.
- Keep commands bounded and understandable.
- If no further action is needed, set done=true.
- The local executor will apply an approval gate to mutating shell commands.`;

export const Route = createFileRoute("/api/agent/step")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await authenticated(request);
        if (!auth || !auth.device) {
          return Response.json({ error: "Only a paired MIRADGE Local Agent may request execution steps." }, { status: 401 });
        }

        let body: Body;
        try {
          body = await readJson<Body>(request);
        } catch (err) {
          return badRequest(err);
        }

        const taskId = typeof body.taskId === "string" ? body.taskId.trim() : "";
        const suppliedGoal = typeof body.goal === "string" ? body.goal.trim().slice(0, LIMITS.messageChars) : "";
        const observations = Array.isArray(body.observations)
          ? body.observations.slice(-12).map((item) => String(item).slice(0, 8000))
          : [];

        if (!taskId || !suppliedGoal) {
          return Response.json({ error: "taskId and goal required" }, { status: 400 });
        }

        const { data: task, error: taskError } = await supabaseAdmin
          .from("agent_tasks")
          .select("id,kind,status,title,instructions,result")
          .eq("id", taskId)
          .eq("user_id", auth.userId)
          .maybeSingle();

        if (taskError || !task || task.kind !== "code") {
          return Response.json({ error: "Coding task not found." }, { status: 404 });
        }

        const taskResult =
          task.result && typeof task.result === "object"
            ? (task.result as { pendingActions?: unknown[]; stepCount?: number })
            : null;

        const stepCount = Number(taskResult?.stepCount ?? 0);
        if (stepCount >= 24) {
          return Response.json(
            { error: "MIRADGE CODE reached the maximum verified execution steps for this task." },
            { status: 409 },
          );
        }
        const approvedActions = Array.isArray(taskResult?.pendingActions) ? taskResult.pendingActions : [];
        const canExecuteApproved = task.status === "pending" && approvedActions.length > 0;
        if (task.status !== "executing" && !canExecuteApproved) {
          return Response.json(
            {
              error:
                task.status === "awaiting_user_approval"
                  ? "This coding task is waiting for user approval."
                  : "This coding task is not currently executable.",
            },
            { status: 409 },
          );
        }

        if (canExecuteApproved) {
          // Atomically claim the approval and move the task into executing.
          // Keeping it pending allowed concurrent paired-agent requests to
          // execute the same approved action twice.
          const { data: claimed } = await supabaseAdmin
            .from("agent_tasks")
            .update({
              status: "executing",
              result: {
                ...(taskResult ?? {}),
                pendingActions: [],
                stepCount: stepCount + 1,
              },
              started_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq("id", taskId)
            .eq("user_id", auth.userId)
            .eq("status", "pending")
            .select("id")
            .maybeSingle();

          if (claimed) {
            return Response.json({
              step: {
                done: false,
                summary: "Executing the exact action you approved. I will verify its result next.",
                actions: approvedActions.filter((action) => action && typeof action === "object"),
                requiresApproval: false,
              },
            });
          }
        }

        const taskGoal =
          task.instructions &&
          typeof task.instructions === "object" &&
          typeof (task.instructions as { goal?: unknown }).goal === "string"
            ? String((task.instructions as { goal: string }).goal).slice(0, LIMITS.messageChars)
            : task.title;

        const context = observations.length
          ? `OBSERVATIONS FROM THE REAL WORKSPACE:\n${observations.join("\n\n---\n\n")}`
          : "No workspace observations yet. Start by inspecting the repository.";

        const messages: ChatMsg[] = [
          { role: "system", content: MIRADGE_SYSTEM_PROMPT },
          { role: "system", content: CODE_AGENT_PROMPT },
          { role: "user", content: `TASK ID: ${taskId}\nGOAL: ${taskGoal}\n\n${context}` },
        ];

        const { stream } = await streamMiradge(messages);
        const reader = stream.getReader();
        const decoder = new TextDecoder();
        let output = "";

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            output += decoder.decode(value, { stream: true });
            if (output.length > 30000) break;
          }
        } finally {
          reader.releaseLock();
        }

        const step = extractStep(output);
        if (!step) {
          return Response.json({ error: "MIRADGE CODE returned an invalid execution step." }, { status: 422 });
        }

        const requiresApproval = requiresAgentApproval({ actions: step.actions });
        const nextStatus = requiresApproval ? "awaiting_user_approval" : step.done ? "completed" : "executing";
        const nextResult = {
          summary: step.summary,
          observations,
          pendingActions: requiresApproval ? step.actions : [],
          stepCount: stepCount + 1,
        };
        const { data: persisted, error: persistError } = await supabaseAdmin
          .from("agent_tasks")
          .update({
            status: nextStatus,
            result: nextResult,
            updated_at: new Date().toISOString(),
            ...(step.done ? { completed_at: new Date().toISOString() } : {}),
          })
          .eq("id", taskId)
          .eq("user_id", auth.userId)
          .eq("status", "executing")
          .select("id")
          .maybeSingle();

        if (persistError || !persisted) {
          return Response.json({ error: "Could not persist the execution step safely." }, { status: 500 });
        }

        return Response.json({
          step: {
            ...step,
            requiresApproval,
          },
        });
      },
    },
  },
});
