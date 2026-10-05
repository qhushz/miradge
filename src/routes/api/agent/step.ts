import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { streamMiradge, type ChatMsg } from "@/lib/miradge/driver.server";
import { requiresAgentApproval } from "@/lib/miradge/agent-intent";
import { LIMITS, badRequest, readJson } from "@/lib/miradge/validate.server";
import { MIRADGE_SYSTEM_PROMPT } from "@/lib/miradge/persona";

type Kind = "browser" | "desktop" | "code";

type Body = {
  taskId?: unknown;
  goal?: unknown;
  observations?: unknown;
};

type Step = {
  done: boolean;
  summary: string;
  actions: Array<Record<string, unknown>>;
};

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(value.trim())?.[1] ?? null;
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function authenticated(request: Request): Promise<{ userId: string; device: boolean } | null> {
  const token = bearer(request);
  if (!token) return null;

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (url && key) {
    const client = createClient<Database>(url, key, {
      global: { headers: { Authorization: \`Bearer \${token}\` } },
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

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validAction(kind: Kind, action: Record<string, unknown>): boolean {
  const name = String(action.action ?? "");
  if (kind === "browser") {
    if (name === "open") return typeof action.url === "string" && /^https?:\/\//i.test(action.url) && action.url.length <= 2000;
    if (["back", "reload", "inspect", "screenshot"].includes(name)) return true;
    if (name === "scroll") return typeof action.amount === "number" && Number.isFinite(action.amount) && action.amount >= -3000 && action.amount <= 3000;
    if (name === "click") return typeof action.selector === "string" && action.selector.length > 0 && action.selector.length <= 500;
    if (name === "type") return typeof action.selector === "string" && typeof action.text === "string" && action.selector.length <= 500 && action.text.length <= 10000;
    if (name === "press") return typeof action.key === "string" && action.key.length <= 50;
    return false;
  }

  if (kind === "desktop") {
    if (name === "open_app") return ["chrome", "notepad", "calculator", "explorer"].includes(String(action.app));
    if (name === "type") return typeof action.text === "string" && action.text.length <= 10000;
    if (name === "press") return typeof action.key === "string" && action.key.length <= 50;
    if (name === "click") return typeof action.x === "number" && typeof action.y === "number" && action.x >= 0 && action.y >= 0 && action.x <= 10000 && action.y <= 10000;
    if (name === "screenshot") return true;
    return false;
  }

  if (name === "shell") {
    return typeof action.command === "string" && action.command.trim().length > 0 && action.command.length <= 12000;
  }
  if (name === "tgpt") {
    return typeof action.prompt === "string" && action.prompt.trim().length > 0 && action.prompt.length <= 20000;
  }
  return false;
}

function extractStep(text: string, kind: Kind): Step | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as Partial<Step>;
    if (typeof parsed.done !== "boolean" || typeof parsed.summary !== "string" || !Array.isArray(parsed.actions)) return null;
    if (parsed.actions.length > 8) return null;

    const actions = parsed.actions
      .filter(isObject)
      .map((action) => action as Record<string, unknown>);

    if (actions.some((action) => !validAction(kind, action))) return null;

    return {
      done: parsed.done,
      summary: parsed.summary.slice(0, 1000),
      actions,
    };
  } catch {
    return null;
  }
}

const UNIFIED_AGENT_PROMPT = \`You are MIRADGE's unified computer agent. You control one real user environment through a local executor.

Return ONLY JSON:
{"done":false,"summary":"what you verified and why the next step is needed","actions":[...]}

When finished and verified:
{"done":true,"summary":"what was completed and how you verified it","actions":[]}

Current task kind: {{KIND}}

For browser tasks allowed actions:
{"action":"open","url":"https://..."}
{"action":"back"}
{"action":"reload"}
{"action":"click","selector":"..."}
{"action":"type","selector":"...","text":"..."}
{"action":"press","key":"..."}
{"action":"scroll","amount":500}
{"action":"inspect"}
{"action":"screenshot"}

For desktop tasks allowed actions:
{"action":"open_app","app":"chrome|notepad|calculator|explorer"}
{"action":"type","text":"..."}
{"action":"press","key":"ENTER"}
{"action":"click","x":100,"y":100}
{"action":"screenshot"}

For code tasks allowed actions:
{"action":"shell","command":"..."}
{"action":"tgpt","prompt":"..."}

Rules:
- Use observations from the real environment. Never invent selectors, coordinates, file paths, URLs, app state, or results.
- Take the smallest useful next action, then verify its effect.
- Prefer inspect/screenshot/read-only shell before consequential actions.
- Browser click/type/press and desktop click/type/press are consequential and require explicit user approval.
- Shell mutations, deletes, installs, credentials, submissions, messages, payments and other consequential actions require approval.
- Never claim something happened without subsequent evidence.
- Never output markdown, commentary, or code fences — JSON only.
- Do not use destructive git commands such as reset --hard, clean, force push, or history rewriting.
- Do not commit, push, merge, publish, deploy, or delete repositories unless explicitly requested.\`;

export const Route = createFileRoute("/api/agent/step")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const auth = await authenticated(request);
        if (!auth || !auth.device) {
          return Response.json({ error: "Only a paired MIRADGE Local Agent may request execution steps." }, { status: 401 });
        }

        const quota = await consumeQuota(request);
        if (!quota.allowed) return quotaResponse(quota);

        let body: Body;
        try {
          body = await readJson<Body>(request);
        } catch (err) {
          return badRequest(err);
        }

        const taskId = typeof body.taskId === "string" ? body.taskId.trim() : "";
        const suppliedGoal = typeof body.goal === "string" ? body.goal.trim().slice(0, LIMITS.messageChars) : "";
        const observations = Array.isArray(body.observations)
          ? body.observations.slice(-16).map((item) => String(item).slice(0, 8000))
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

        if (taskError || !task || !["browser", "desktop", "code"].includes(task.kind)) {
          return Response.json({ error: "Agent task not found." }, { status: 404 });
        }

        const kind = task.kind as Kind;
        const taskResult = task.result && typeof task.result === "object"
          ? task.result as { pendingActions?: unknown[]; observations?: unknown[] }
          : null;

        const approvedActions = Array.isArray(taskResult?.pendingActions)
          ? taskResult.pendingActions.filter((action) => isObject(action) && validAction(kind, action))
          : [];

        if (task.status === "pending" && approvedActions.length > 0) {
          const { data: claimed } = await supabaseAdmin
            .from("agent_tasks")
            .update({
              result: {
                ...(taskResult ?? {}),
                pendingActions: [],
              },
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
                actions: approvedActions as Array<Record<string, unknown>>,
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
            : suppliedGoal;

        const context = observations.length
          ? \`OBSERVATIONS FROM THE REAL ENVIRONMENT:\n\${observations.join("\n\n---\n\n")}\`
          : "No environment observations yet. Start with the safest useful inspection.";

        const messages: ChatMsg[] = [
          { role: "system", content: MIRADGE_SYSTEM_PROMPT },
          { role: "system", content: UNIFIED_AGENT_PROMPT.replace("{{KIND}}", kind) },
          { role: "user", content: \`TASK ID: \${taskId}\nGOAL: \${taskGoal}\n\n\${context}\` },
        ];

        const { stream } = await streamMiradge(messages, kind === "code" ? "smart" : "medium");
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

        const step = extractStep(output, kind);
        if (!step) {
          return Response.json({ error: "MIRADGE returned an invalid execution step." }, { status: 422 });
        }

        const requiresApproval = requiresAgentApproval({ actions: step.actions });
        if (!requiresApproval && step.actions.length > 0) {
          await supabaseAdmin
            .from("agent_tasks")
            .update({
              result: {
                summary: step.summary,
                observations,
                pendingActions: [],
              },
              updated_at: new Date().toISOString(),
            })
            .eq("id", taskId)
            .eq("user_id", auth.userId)
            .eq("status", "executing");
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
