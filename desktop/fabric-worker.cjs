"use strict";
// Makes this PC a real, reachable device: it checks in with MIRADGE every few seconds (so the phone sees it as online)
// and runs tasks the phone sends to it. Without this the PC app was paired but never "online" and never ran anything.
function createFabricWorker({ getToken, baseUrl, runGoal, fetchImpl = (...a) => fetch(...a), pollMs = 8000, onTask, onState }) {
  let timer = null;
  let busy = false;
  let state = "idle";
  const setState = (next) => { if (state !== next) { state = next; if (onState) onState(next); } };
  const call = async (method, path, body) => {
    const token = getToken();
    if (!token) { setState("signed-out"); return null; }
    const res = await fetchImpl(baseUrl + path, {
      method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { setState("signed-out"); return null; }
    if (!res.ok) { setState("error"); return null; }
    setState("online");
    return res.json().catch(() => ({}));
  };

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const list = await call("GET", "/api/agent/tasks?kind=desktop&status=pending");
      const task = list && Array.isArray(list.tasks) ? list.tasks.find((t) => t && t.instructions && typeof t.instructions.goal === "string" && t.instructions.goal.trim()) : null;
      if (!task) return;
      const claimed = await call("PATCH", "/api/agent/tasks", { taskId: task.id, status: "executing" });
      if (!claimed) return;
      const goal = task.instructions.goal.trim().slice(0, 4000);
      if (onTask) onTask(goal);
      try {
        const summary = String(await runGoal(goal, task.instructions.mode) || "Done.").slice(0, 1500);
        await call("PATCH", "/api/agent/tasks", { taskId: task.id, status: "completed", result: { summary } });
      } catch (error) {
        await call("PATCH", "/api/agent/tasks", { taskId: task.id, status: "failed", error: String(error && error.message || error).slice(0, 500) });
      }
    } catch { setState("error"); }
    finally { busy = false; }
  }

  return {
    tick,
    state: () => state,
    start() { if (!timer) { tick(); timer = setInterval(tick, pollMs); if (timer.unref) timer.unref(); } },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}
module.exports = { createFabricWorker };
