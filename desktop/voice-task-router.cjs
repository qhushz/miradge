const CONFIRM = /^(?:yes|yeah|confirm|confirmed|do it|go ahead|run it|execute|proceed)$/i;
const CANCEL = /^(?:no|cancel|stop|don't|do not)$/i;

function createVoiceTaskRouter({ preview, run, chat, useBrain = () => false, fast = () => null }) {
  let pendingTask = null;

  async function handle(input) {
    const text = String(input || "").trim().slice(0, 4000);
    const normalized = text.replace(/[.!?]+$/g, "").trim();
    if (!text) return { kind: "empty", reply: "I didn't catch a command." };

    if (pendingTask && CONFIRM.test(normalized)) {
      const task = pendingTask;
      pendingTask = null;
      try {
        const result = await run(task, { confirmed: true });
        return { kind: "executed", task, result, reply: result.message || "Task completed." };
      } catch (error) {
        return { kind: "error", task, reply: String(error?.message || error).slice(0, 500) };
      }
    }
    if (pendingTask && CANCEL.test(normalized)) {
      pendingTask = null;
      return { kind: "cancelled", reply: "Okay. I cancelled that task." };
    }
    if (pendingTask) {
      return { kind: "awaiting-confirmation", reply: "I still need your confirmation. Say confirm to run it, or cancel to stop." };
    }

    // Instant lane: simple commands run immediately, no AI round trip.
    const quick = fast(text);
    if (quick) {
      try { const result = await run(quick, { confirmed: false }); return { kind: "executed", task: quick, result, reply: result.message || "Done." }; }
      catch (error) { return { kind: "error", task: quick, reply: String(error?.message || error).slice(0, 500) }; }
    }
    // With the user's own AI key, the brain plans everything; the phrase matcher is only the offline fallback.
    if (useBrain()) {
      try { const answer = await chat(text); return { kind: "chat", answer, reply: answer }; }
      catch (error) { return { kind: "error", reply: String(error?.message || error).slice(0, 500) }; }
    }
    let plan;
    try {
      plan = await preview(text);
    } catch {
      try {
        const answer = await chat(text);
        return { kind: "chat", answer, reply: answer };
      } catch (error) {
        return { kind: "error", reply: String(error?.message || error).slice(0, 500) };
      }
    }
    if (plan.requiresConfirmation) {
      pendingTask = text;
      return { kind: "confirmation-required", plan, reply: "I can do that. " + plan.summary + ". Say confirm to run it, or cancel to stop." };
    }
    try {
      const result = await run(text, { confirmed: false });
      return { kind: "executed", task: text, result, reply: result.message || "Task completed." };
    } catch (error) {
      return { kind: "error", task: text, reply: String(error?.message || error).slice(0, 500) };
    }
  }

  return {
    handle,
    cancel: () => { const hadPending = Boolean(pendingTask); pendingTask = null; return hadPending; },
    status: () => ({ awaitingConfirmation: Boolean(pendingTask) })
  };
}

module.exports = { createVoiceTaskRouter, CONFIRM, CANCEL };
