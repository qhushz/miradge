/**
 * MIRADGE shared agent core.
 *
 * Platform adapters provide observe/perform/verify primitives. The core owns the
 * fast speech preflight, bounded plan loop, cancellation and honest outcomes.
 * No network, model SDK, Electron or Android dependency lives in this module.
 */

export type Platform = "chrome" | "desktop" | "android" | "web";
export type AgentOutcomeStatus = "succeeded" | "failed" | "blocked" | "cancelled";

export type AgentAction = {
  type: string;
  [key: string]: unknown;
};

export type AgentObservation = unknown;

export type AgentAdapter = {
  /** Launch only an allowlisted app. Must be idempotent when possible. */
  launchApp?: (app: string, context: { sessionId: string; signal?: AbortSignal }) => Promise<unknown>;
  /** Resolve a spoken contact name. Return every plausible match, not a guessed first match. */
  resolveContact?: (name: string, context: { channel: "whatsapp" | "phone"; signal?: AbortSignal }) => Promise<Array<{ id: string; name: string }>>;
  /** Explicit, complete user request to call one uniquely resolved contact. */
  callContact?: (contact: { id: string; name: string }, context: { channel: "whatsapp" | "phone"; signal?: AbortSignal }) => Promise<{ ok: boolean; detail?: string }>;
  observe?: (context: { signal?: AbortSignal }) => Promise<AgentObservation>;
  perform?: (action: AgentAction, context: { signal?: AbortSignal }) => Promise<unknown>;
  verifyGoal?: (context: { goal: string; observation: AgentObservation; history: unknown[]; signal?: AbortSignal }) => Promise<{ verified: boolean; detail?: string }>;
};

export type Planner = (input: {
  platform: Platform;
  goal: string;
  observation: AgentObservation;
  history: unknown[];
  signal?: AbortSignal;
}) => Promise<{ action?: AgentAction | null; done?: boolean; summary?: string }>;

const FAST_OPEN_APPS: Readonly<Record<string, string>> = Object.freeze({
  whatsapp: "whatsapp",
  chrome: "chrome",
  calculator: "calculator",
  settings: "settings",
  camera: "camera",
  maps: "maps",
  telegram: "telegram",
  messages: "messages",
  phone: "phone",
  notepad: "notepad",
  explorer: "explorer",
});

const APPROVAL_ACTIONS = new Set([
  "send_message", "submit_form", "purchase", "pay", "delete", "remove", "call_contact",
  "install", "uninstall", "publish", "post", "transfer", "share", "upload",
  "change_security_setting", "grant_permission",
]);

function normalizeSpeech(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 2000);
}

/**
 * Extract only a reversible app launch from a partial transcript.
 * Example: "open WhatsApp and call..." launches WhatsApp immediately, but never
 * calls anyone until the utterance is final and a unique contact is resolved.
 */
export function extractSpeculativeOpen(transcript: string): string | null {
  const text = normalizeSpeech(transcript);
  const match = /(?:^|\b)(?:(?:hey|okay|ok|miradge|mirage|miraj|jarvis)\s*[,!.]?\s*)*(?:please\s+)?(?:open|launch|start)\s+(whatsapp|chrome|calculator|settings|camera|maps|telegram|messages|phone|notepad|explorer)\b/i.exec(text);
  if (!match) return null;
  return FAST_OPEN_APPS[match[1].toLowerCase()] ?? null;
}

function extractExplicitCall(transcript: string): { channel: "whatsapp" | "phone"; name: string } | null {
  const text = normalizeSpeech(transcript).replace(/[.!?]+$/, "").trim();
  const match = /^(?:(?:hey|okay|ok|miradge|mirage|miraj|jarvis)\s*[,!.]?\s*)*(?:please\s+)?(?:open\s+whatsapp\s+and\s+)?(?:call|phone)\s+(.+?)(?:\s+(?:on|using)\s+(whatsapp|phone))?$/i.exec(text);
  if (!match) return null;
  const name = String(match[1] ?? "").trim().replace(/^(?:the\s+)?contact\s+/i, "");
  if (!name || /^(?:someone|him|her|them|that person|a person)$/i.test(name)) return null;
  return { channel: (match[2]?.toLowerCase() === "phone" ? "phone" : "whatsapp"), name: name.slice(0, 100) };
}

function isAbort(signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted);
}

function isApprovalRequired(action: AgentAction): boolean {
  return APPROVAL_ACTIONS.has(String(action.type || "").toLowerCase());
}

export function createMiradgeAgentCore({
  adapters,
  planner,
  onEvent = () => {},
  maxSteps = 16,
  clock = () => Date.now(),
}: {
  adapters: Partial<Record<Platform, AgentAdapter>>;
  planner?: Planner;
  onEvent?: (event: Record<string, unknown>) => void;
  maxSteps?: number;
  clock?: () => number;
}) {
  const speculative = new Map<string, string>();

  function emit(type: string, data: Record<string, unknown> = {}) {
    try { onEvent({ type, at: clock(), ...data }); } catch { /* UI observers must not break execution. */ }
  }

  async function acceptSpeech({
    platform,
    sessionId,
    transcript,
    isFinal = false,
    signal,
  }: {
    platform: Platform;
    sessionId: string;
    transcript: string;
    isFinal?: boolean;
    signal?: AbortSignal;
  }) {
    const adapter = adapters[platform];
    const text = normalizeSpeech(transcript);
    if (!adapter || !sessionId || !text) return { status: "ignored" as const };

    if (!isFinal) {
      const app = extractSpeculativeOpen(text);
      if (!app || speculative.get(sessionId) === app || !adapter.launchApp || isAbort(signal)) {
        return { status: "listening" as const };
      }
      speculative.set(sessionId, app);
      emit("speculation_started", { platform, sessionId, action: "open_app", app });
      try {
        await adapter.launchApp(app, { sessionId, signal });
        emit("speculation_completed", { platform, sessionId, action: "open_app", app });
        return { status: "speculated" as const, app };
      } catch (error) {
        speculative.delete(sessionId);
        emit("speculation_failed", { platform, sessionId, app, detail: String((error as Error)?.message || error) });
        return { status: "listening" as const };
      }
    }

    const preopenedApp = speculative.get(sessionId);
    speculative.delete(sessionId);
    const call = extractExplicitCall(text);
    if (call && adapter.resolveContact && adapter.callContact) {
      if (isAbort(signal)) return { status: "cancelled" as const };
      const matches = await adapter.resolveContact(call.name, { channel: call.channel, signal });
      if (matches.length !== 1) {
        emit("clarification_required", { platform, sessionId, reason: matches.length ? "ambiguous_contact" : "contact_not_found", count: matches.length });
        return { status: "needs_clarification" as const, reason: matches.length ? "ambiguous_contact" as const : "contact_not_found" as const, matches };
      }
      if (isAbort(signal)) return { status: "cancelled" as const };
      // The final, complete spoken instruction is the user's authorization to place this call.
      // Partial transcripts can launch the app, but can never initiate the call.
      const result = await adapter.callContact(matches[0], { channel: call.channel, signal });
      emit("explicit_call_requested", { platform, sessionId, contactId: matches[0].id, ok: result.ok });
      return { status: result.ok ? "action_dispatched" as const : "failed" as const, action: "call_contact", detail: result.detail, preopenedApp };
    }
    return { status: "final_transcript" as const, transcript: text, preopenedApp };
  }

  async function run({
    platform,
    goal,
    signal,
    approve = async () => false,
  }: {
    platform: Platform;
    goal: string;
    signal?: AbortSignal;
    approve?: (action: AgentAction) => Promise<boolean>;
  }): Promise<{ status: AgentOutcomeStatus; steps: number; detail: string; history: unknown[] }> {
    const adapter = adapters[platform];
    if (!adapter?.observe || !adapter.perform || !adapter.verifyGoal || !planner) {
      return { status: "failed", steps: 0, detail: "This platform adapter is not fully configured.", history: [] };
    }
    const history: unknown[] = [];
    const started = clock();
    emit("task_started", { platform, goal });
    for (let step = 0; step < Math.max(1, Math.min(40, Math.floor(maxSteps))); step += 1) {
      if (isAbort(signal)) {
        emit("task_finished", { platform, status: "cancelled", steps: step });
        return { status: "cancelled", steps: step, detail: "Stopped by the user.", history };
      }
      let observation: AgentObservation;
      try {
        observation = await adapter.observe({ signal });
      } catch (error) {
        return { status: "failed", steps: step, detail: "Could not observe the current screen: " + String((error as Error)?.message || error), history };
      }
      let next: Awaited<ReturnType<Planner>>;
      try {
        next = await planner({ platform, goal, observation, history, signal });
      } catch (error) {
        return { status: "failed", steps: step, detail: "Planning failed: " + String((error as Error)?.message || error), history };
      }
      if (next.done) {
        try {
          const verification = await adapter.verifyGoal({ goal, observation, history, signal });
          const status: AgentOutcomeStatus = verification.verified ? "succeeded" : "failed";
          const detail = verification.detail || (verification.verified ? "Goal independently verified." : "The planner stopped, but the goal was not independently verified.");
          emit("task_finished", { platform, status, steps: step, elapsedMs: clock() - started });
          return { status, steps: step, detail, history };
        } catch (error) {
          const detail = "Independent verification failed: " + String((error as Error)?.message || error);
          emit("task_finished", { platform, status: "failed", steps: step, elapsedMs: clock() - started });
          return { status: "failed", steps: step, detail, history };
        }
      }
      if (!next.action || typeof next.action.type !== "string") {
        history.push({ step: step + 1, outcome: "planner_returned_no_action", summary: next.summary || "" });
        continue;
      }
      if (isApprovalRequired(next.action)) {
        let allowed = false;
        try { allowed = await approve(next.action); } catch { allowed = false; }
        if (!allowed) {
          emit("task_finished", { platform, status: "blocked", steps: step });
          return { status: "blocked", steps: step, detail: "Waiting for your approval before " + next.action.type + ".", history };
        }
      }
      if (isAbort(signal)) return { status: "cancelled", steps: step, detail: "Stopped by the user.", history };
      try {
        const result = await adapter.perform(next.action, { signal });
        history.push({ step: step + 1, summary: next.summary || "", action: next.action.type, result });
        emit("step_completed", { platform, step: step + 1, action: next.action.type });
      } catch (error) {
        history.push({ step: step + 1, action: next.action.type, error: String((error as Error)?.message || error) });
      }
    }
    emit("task_finished", { platform, status: "failed", steps: history.length });
    return { status: "failed", steps: history.length, detail: "Stopped at the safe step limit; the goal was not verified.", history };
  }

  return { acceptSpeech, run };
}
