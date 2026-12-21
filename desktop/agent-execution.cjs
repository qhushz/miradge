"use strict";

const crypto = require("node:crypto");
const { withTimeout, clipOutput } = require("./agent-runtime.cjs");
const { RISK } = require("./agent-brain.cjs");

const SAFE_ID = /^[a-z][a-z0-9_]{1,48}$/;
const MODES = Object.freeze(["drive", "dry-run", "guide"]);

function normalizeMode(value) {
  const mode = String(value || "").toLowerCase();
  return MODES.includes(mode) ? mode : "guide";
}

function validatePlan(plan, tools, { maxSteps = 12 } = {}) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw new Error("Plan must be an object.");
  if (typeof plan.summary !== "string" || !plan.summary.trim() || plan.summary.length > 500) throw new Error("Plan needs a short summary.");
  if (!Array.isArray(plan.steps) || plan.steps.length < 1 || plan.steps.length > maxSteps) throw new Error("Plan must contain 1 to " + maxSteps + " steps.");
  const ids = new Set();
  const steps = plan.steps.map((step, index) => {
    if (!step || typeof step !== "object" || Array.isArray(step)) throw new Error("Invalid step " + (index + 1) + ".");
    const id = String(step.id || "step_" + (index + 1));
    if (!SAFE_ID.test(id) || ids.has(id)) throw new Error("Invalid or duplicate step id.");
    ids.add(id);
    if (typeof step.tool !== "string" || !tools[step.tool]) throw new Error("Unavailable tool in " + id + ".");
    if (!step.args || typeof step.args !== "object" || Array.isArray(step.args)) throw new Error("Arguments must be an object in " + id + ".");
    if (step.dependsOn !== undefined && (!Array.isArray(step.dependsOn) || step.dependsOn.some(x => typeof x !== "string"))) throw new Error("dependsOn must be a list.");
    return { id, tool: step.tool, args: step.args, reason: String(step.reason || "").slice(0, 300), dependsOn: step.dependsOn || [] };
  });
  const byId = new Map(steps.map(s => [s.id, s]));
  for (const step of steps) {
    if (step.dependsOn.includes(step.id) || step.dependsOn.some(id => !byId.has(id))) throw new Error("Unknown or self dependency in " + step.id + ".");
  }
  const visited = new Set(), visiting = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new Error("Plan contains a dependency cycle.");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dep of byId.get(id).dependsOn) visit(dep);
    visiting.delete(id); visited.add(id);
  }
  for (const step of steps) visit(step.id);
  return steps;
}

async function executeWithDeadline(tool, args, context, timeoutMs, parentSignal) {
  const controller = new AbortController();
  const relayAbort = () => controller.abort(parentSignal.reason || new Error("Task cancelled."));
  if (parentSignal?.aborted) relayAbort();
  else parentSignal?.addEventListener("abort", relayAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("Tool execution timed out after " + timeoutMs + "ms.")), timeoutMs);
  try {
    return await withTimeout(
      () => tool.execute(args, { ...context, signal: controller.signal }),
      timeoutMs + 50,
      "Execution",
      controller.signal
    );
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", relayAbort);
  }
}

function createExecutionEngine({ tools, requestApproval = async () => false, ledger = null, onEvent = () => {}, observe = null, releaseAll = () => {}, maxParallelReads = 3, stepTimeoutMs = 90000, clock = () => Date.now() }) {
  const registry = { ...(tools || {}) };
  let ledgerFailure = null;
  const emit = (event, details = {}) => {
    const payload = { event, at: clock(), ...details };
    try { ledger?.record("execution." + event, payload); }
    catch (error) {
      ledgerFailure = error;
      payload.ledgerError = String(error.message || error);
      try { onEvent(payload); } catch {}
      throw new Error("Execution ledger write failed: " + payload.ledgerError);
    }
    try { onEvent(payload); } catch {}
  };

  async function run(plan, { signal, mode = "drive", context = {} } = {}) {
    const steps = validatePlan(plan, registry);
    const executionMode = normalizeMode(mode);
    const started = clock();
    const states = new Map(steps.map(step => [step.id, { ...step, status: "queued", result: null, verification: "not-run", durationMs: 0 }]));
    emit("plan.accepted", { summary: plan.summary, mode: executionMode, steps: steps.map(s => ({ id: s.id, tool: s.tool, dependsOn: s.dependsOn })) });

    const stop = async (reason) => {
      try { await releaseAll(reason); } catch {}
      emit("run.cancelled", { reason });
      return { ok: false, cancelled: true, summary: plan.summary, steps: [...states.values()], durationMs: clock() - started };
    };

    const executeOne = async step => {
      const state = states.get(step.id);
      const tool = registry[step.tool];
      const risk = tool.risk || RISK.WRITE;
      const changesState = tool.changesState === true;
      state.status = "validating";
      emit("step.validating", { id: step.id, tool: step.tool, reason: step.reason });
      let args;
      try {
        args = typeof tool.validate === "function" ? await withTimeout(() => tool.validate(step.args, { ...context, signal, plan }), stepTimeoutMs, "Validation " + step.id, signal) : step.args;
      } catch (error) {
        state.status = "rejected"; state.error = String(error.message || error);
        emit("step.rejected", { id: step.id, tool: step.tool, error: state.error });
        return state;
      }
      if (signal?.aborted) return state;

      if (executionMode === "guide" || (executionMode === "dry-run" && (risk !== RISK.READ || changesState))) {
        state.status = executionMode === "guide" ? "guided" : "preview";
        emit("step." + state.status, { id: step.id, tool: step.tool, args, reason: step.reason });
        return state;
      }
      if (risk === RISK.BLOCKED) {
        state.status = "blocked"; state.error = "Tool is blocked by policy.";
        emit("step.blocked", { id: step.id, tool: step.tool, error: state.error });
        return state;
      }
      if (risk === RISK.WRITE || tool.requiresApproval === true) {
        state.status = "awaiting-approval";
        emit("step.awaiting-approval", { id: step.id, tool: step.tool, args, reason: step.reason });
        let approved = false;
        try { approved = await withTimeout(() => requestApproval({ plan: plan.summary, step: step.id, tool: step.tool, args, reason: step.reason, description: tool.description || "", signal }), stepTimeoutMs, "Approval " + step.id, signal); } catch {}
        if (signal?.aborted) return state;
        if (approved !== true) {
          state.status = "denied"; state.error = "User denied approval.";
          emit("step.denied", { id: step.id, tool: step.tool });
          return state;
        }
      }

      if (signal?.aborted) return state;
      state.status = "executing";
      const actionStarted = clock();
      let actionInvoked = false;
      try {
        emit("step.executing", { id: step.id, tool: step.tool, args });
        actionInvoked = true;
        const result = await executeWithDeadline(tool, args, { ...context, plan, step: step.id }, stepTimeoutMs, signal);
        state.result = clipOutput(result, 4000);
        state.durationMs = clock() - actionStarted;
        state.status = "executed";
        emit("step.executed", { id: step.id, tool: step.tool, durationMs: state.durationMs, resultHash: crypto.createHash("sha256").update(state.result).digest("hex"), resultChars: state.result.length });
        let observation = null;
        if (observe && (changesState || risk === RISK.WRITE)) {
          try { observation = await withTimeout(() => observe({ id: step.id, tool: step.tool, args, result, signal, context }), stepTimeoutMs, "Observation " + step.id, signal); }
          catch (error) { state.observationError = String(error.message || error); }
          if (observation) { state.evidence = observation; emit("step.observed", { id: step.id, tool: step.tool, evidence: observation }); }
        }
        if (typeof tool.verify === "function") {
          state.status = "verifying";
          try {
            const verification = await withTimeout(() => tool.verify(args, result, { ...context, signal, plan, step: step.id, observation }), stepTimeoutMs, "Verification " + step.id, signal);
            state.verification = verification === true || verification?.ok === true ? "verified" : "failed";
            state.evidence = clipOutput(verification, 2000);
            if (state.verification === "verified") state.status = "verified";
            else { state.status = "unverified"; state.error = "The post-action check did not confirm the expected state."; }
          } catch (error) {
            state.verification = "failed"; state.status = "unverified"; state.error = "Verification failed: " + String(error.message || error);
          }
          emit("step." + state.status, { id: step.id, tool: step.tool, verification: state.verification, evidence: state.evidence || "", error: state.error || "" });
        } else if (changesState || risk === RISK.WRITE) {
          state.status = "unverified";
          state.verification = "unavailable";
          emit("step.unverified", { id: step.id, tool: step.tool, reason: "No independent post-action verifier is registered." });
        } else {
          state.status = "executed";
          state.verification = "not-required";
          emit("step.read-complete", { id: step.id, tool: step.tool, durationMs: state.durationMs });
        }
      } catch (error) {
        state.durationMs = clock() - actionStarted;
        if (ledgerFailure) {
          state.status = actionInvoked ? "unverified" : "blocked";
          state.error = actionInvoked ? "Action may have executed, but the audit ledger failed to record its result." : "Action was prevented because the audit ledger could not record the execution event.";
        } else {
          state.status = signal?.aborted ? "cancelled" : "failed";
          state.error = String(error.message || error);
          emit("step." + state.status, { id: step.id, tool: step.tool, durationMs: state.durationMs, error: state.error });
        }
      }
      return state;
    };

    while ([...states.values()].some(s => s.status === "queued")) {
      if (ledgerFailure) {
        for (const state of states.values()) if (state.status === "queued") { state.status = "blocked"; state.error = "Stopped because the execution ledger failed."; }
        break;
      }
      if (signal?.aborted) return stop(signal.reason?.message || "Cancelled.");
      const pending = [...states.values()].filter(s => s.status === "queued");
      const ready = pending.filter(s => s.dependsOn.every(id => ["verified", "executed"].includes(states.get(id).status)));
      const blocked = pending.filter(s => s.dependsOn.some(id => ["failed", "unverified", "denied", "rejected", "blocked", "preview", "guided", "cancelled"].includes(states.get(id).status)));
      for (const state of blocked) {
        state.status = "blocked"; state.error = "A dependency did not execute.";
        emit("step.blocked", { id: state.id, tool: state.tool, error: state.error });
      }
      if (!ready.length) {
        if ([...states.values()].some(s => s.status === "queued")) {
          for (const state of states.values()) if (state.status === "queued") { state.status = "blocked"; state.error = "No executable dependency path."; }
        }
        break;
      }
      const isSafeRead = (step) => {
        const tool = registry[step.tool];
        return (tool.risk || RISK.WRITE) === RISK.READ && tool.changesState !== true && tool.requiresApproval !== true;
      };
      const independentReads = ready.filter(isSafeRead).slice(0, maxParallelReads);
      const batch = independentReads.length ? independentReads : [ready[0]];
      if (batch.length > 1) await Promise.all(batch.map(executeOne));
      else await executeOne(batch[0]);
    }

    if (signal?.aborted) return stop(signal.reason?.message || "Cancelled.");
    const finalSteps = [...states.values()];
    const failed = finalSteps.filter(s => ["failed", "denied", "rejected", "blocked", "guided", "preview", "cancelled"].includes(s.status));
    const unverified = finalSteps.filter(s => s.status === "unverified");
    const ok = failed.length === 0 && unverified.length === 0 && finalSteps.every(s => s.status === "verified" || s.status === "executed");
    const result = { ok, completed: failed.length === 0, verified: unverified.length === 0 && finalSteps.every(s => s.status === "verified" || s.status === "executed"), summary: plan.summary, steps: finalSteps.map(({ args, ...s }) => ({ ...s, args })), durationMs: clock() - started, failed: failed.length, unverified: unverified.length };
    if (!ledgerFailure) emit("plan.finished", { ok, durationMs: result.durationMs, failed: failed.length, unverified: unverified.length });
    else result.ledgerError = String(ledgerFailure.message || ledgerFailure);
    return result;
  }

  return { run, validate: plan => validatePlan(plan, registry), tools: () => Object.keys(registry) };
}

module.exports = { createExecutionEngine, validatePlan, normalizeMode, MODES };
