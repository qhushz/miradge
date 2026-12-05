const DEFAULT_LIMITS = Object.freeze({
  maxSteps: 8,
  maxToolOutputChars: 12000,
  maxPlanChars: 4000,
  plannerTimeoutMs: 30000,
  stepTimeoutMs: 20000,
});

const SAFE_ID = /^[a-z][a-z0-9_]{1,48}$/;

function validatePlan(plan, limits = DEFAULT_LIMITS) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw new Error("Planner must return a structured plan.");
  if (typeof plan.summary !== "string" || !plan.summary.trim() || plan.summary.length > limits.maxPlanChars) {
    throw new Error("Plan summary is missing or too long.");
  }
  if (!Array.isArray(plan.steps) || plan.steps.length < 1 || plan.steps.length > limits.maxSteps) {
    throw new Error("Plan must contain 1 to " + limits.maxSteps + " steps.");
  }
  let serialized;
  try { serialized = JSON.stringify(plan); } catch { throw new Error("Plan is not serializable."); }
  if (serialized.length > limits.maxPlanChars * 2) throw new Error("Plan payload is too large.");
  return plan.steps.map((step, index) => {
    if (!step || typeof step !== "object" || Array.isArray(step)) throw new Error("Invalid plan step " + (index + 1) + ".");
    if (typeof step.tool !== "string" || !SAFE_ID.test(step.tool)) throw new Error("Invalid tool name in step " + (index + 1) + ".");
    if (!step.args || typeof step.args !== "object" || Array.isArray(step.args)) throw new Error("Tool arguments must be an object.");
    if (typeof step.reason !== "string" || step.reason.length > 500) throw new Error("Each step needs a short explanation.");
    return { tool: step.tool, args: step.args, reason: step.reason };
  });
}

function clipOutput(value, maxChars) {
  let text;
  try { text = typeof value === "string" ? value : JSON.stringify(value); }
  catch { text = String(value); }
  if (typeof text !== "string") text = String(value);
  return text.length > maxChars ? text.slice(0, maxChars) + "\n[output clipped]" : text;
}

function withTimeout(operation, timeoutMs, label, signal) {
  if (signal?.aborted) return Promise.reject(signal.reason || new Error("Task cancelled."));
  let timer;
  let abortHandler;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label + " timed out after " + timeoutMs + "ms.")), timeoutMs);
    if (signal) {
      abortHandler = () => reject(signal.reason || new Error("Task cancelled."));
      signal.addEventListener("abort", abortHandler, { once: true });
    }
  });
  return Promise.race([Promise.resolve().then(operation), timeout]).finally(() => {
    clearTimeout(timer);
    if (signal && abortHandler) signal.removeEventListener("abort", abortHandler);
  });
}

class AgentRuntime {
  constructor({ planner, tools, onProgress = () => {}, requestApproval = async () => false, limits = {}, clock = () => Date.now() }) {
    if (typeof planner !== "function") throw new Error("A planner function is required.");
    this.planner = planner;
    this.tools = new Map(Object.entries(tools || {}));
    this.onProgress = onProgress;
    this.requestApproval = requestApproval;
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    this.clock = clock;
  }

  run(task, options = {}) {
    const signal = options.signal;
    return this._run(task, options).catch(error => {
      if (signal?.aborted) {
        return { ok: false, cancelled: true, summary: "", history: [] };
      }
      throw error;
    });
  }

  async _run(task, { signal, context = {} } = {}) {
    if (typeof task !== "string" || !task.trim() || task.length > 8000) throw new Error("Enter a task up to 8,000 characters.");
    if (signal?.aborted) return { ok: false, cancelled: true, summary: "", history: [] };
    const history = [];
    const startedAt = this.clock();
    this.onProgress({ state: "planning", task });
    const plan = await withTimeout(
      () => this.planner({ task, context, history, signal, step: 0 }),
      this.limits.plannerTimeoutMs,
      "Planning",
      signal
    );
    if (signal?.aborted) return { ok: false, cancelled: true, summary: "", history };
    const steps = validatePlan(plan, this.limits);
    this.onProgress({ state: "planned", summary: plan.summary, total: steps.length });
    for (let index = 0; index < steps.length; index += 1) {
      if (signal?.aborted) return { ok: false, cancelled: true, summary: plan.summary, history };
      const step = steps[index];
      const tool = this.tools.get(step.tool);
      if (!tool) throw new Error("Planner requested unavailable tool: " + step.tool);
      if (typeof tool.execute !== "function" || typeof tool.validate !== "function") throw new Error("Tool " + step.tool + " must provide validate() and execute().");
      const args = await withTimeout(
        () => tool.validate(step.args, { task, context, history }),
        this.limits.stepTimeoutMs,
        "Tool validation (" + step.tool + ")",
        signal
      );
      if (signal?.aborted) return { ok: false, cancelled: true, summary: plan.summary, history };
      if (tool.requiresApproval) {
        const approved = await withTimeout(
          () => this.requestApproval({ task, plan: plan.summary, step: index + 1, total: steps.length, tool: step.tool, reason: step.reason, args, signal }),
          this.limits.stepTimeoutMs,
          "Approval",
          signal
        );
        if (signal?.aborted) return { ok: false, cancelled: true, summary: plan.summary, history };
        if (!approved) {
          history.push({ step: index + 1, tool: step.tool, status: "denied", reason: "User declined approval." });
          this.onProgress({ state: "approval-denied", step: index + 1, tool: step.tool });
          return { ok: false, cancelled: true, summary: plan.summary, history };
        }
      }
      this.onProgress({ state: "executing", step: index + 1, total: steps.length, tool: step.tool, reason: step.reason });
      const result = await withTimeout(
        () => tool.execute(args, { signal, task, context, history }),
        this.limits.stepTimeoutMs,
        "Tool (" + step.tool + ")",
        signal
      );
      if (signal?.aborted) return { ok: false, cancelled: true, summary: plan.summary, history };
      const observation = clipOutput(result, this.limits.maxToolOutputChars);
      history.push({ step: index + 1, tool: step.tool, status: "success", observation });
      this.onProgress({ state: "observed", step: index + 1, total: steps.length, tool: step.tool, observation });
    }
    const result = { ok: true, summary: plan.summary, history, elapsedMs: this.clock() - startedAt };
    this.onProgress({ state: "completed", ...result });
    return result;
  }
}

module.exports = { AgentRuntime, validatePlan, clipOutput, withTimeout, DEFAULT_LIMITS };
