const CONFIRM = /^(?:yes|yeah|confirm|confirmed|do it|go ahead|run it|execute|proceed)$/i;
const CANCEL = /^(?:no|cancel|stop|don't|do not)$/i;

function createVoiceTaskRouter({ preview, run, chat }) {
  let pendingTask = null;

  async function handle(input) {
    const text = String(input || "").trim().slice(0, 4000);
    if (!text) return { kind: "empty", reply: "I didn't catch a command." };

    if (pendingTask && CONFIRM.test(text)) {
      const task = pendingTask;
      pendingTask = null;
      const result = await run(task, { confirmed: true });
      return { kind: "executed", task, result, reply: result.message || "Task completed." };
    }
    if (pendingTask && CANCEL.test(text)) {
      pendingTask = null;
      return { kind: "cancelled", reply: "Okay. I cancelled that task." };
    }
    if (pendingTask) {
      return { kind: "awaiting-confirmation", reply: "I still need your confirmation. Say confirm to run it, or cancel to stop." };
    }

    try {
      const plan = await preview(text);
      if (plan.requiresConfirmation) {
        pendingTask = text;
        return { kind: "confirmation-required", plan, reply: "I can do that. " + plan.summary + ". Say confirm to run it, or cancel to stop." };
      }
      const result = await run(text, { confirmed: false });
      return { kind: "executed", task: text, result, reply: result.message || "Task completed." };
    } catch (error) {
      // A command outside the local action grammar is handled as a normal local chat turn.
      if (/needs your explicit confirmation|explicit confirmation/i.test(String(error?.message || error))) {
        pendingTask = text;
        return { kind: "confirmation-required", plan: await preview(text), reply: "This task needs your confirmation before I run it. Say confirm or cancel." };
      }
      const answer = await chat(text);
      return { kind: "chat", answer, reply: answer };
    }
  }

  return {
    handle,
    cancel: () => { const hadPending = Boolean(pendingTask); pendingTask = null; return hadPending; },
    status: () => ({ awaitingConfirmation: Boolean(pendingTask) })
  };
}

module.exports = { createVoiceTaskRouter, CONFIRM, CANCEL };
