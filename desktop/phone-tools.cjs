"use strict";
// Lets the PC brain hand a job to the user's phone through the MIRADGE cloud (the phone polls for it).
const RISK = Object.freeze({ READ: "read", WRITE: "write", BLOCKED: "blocked" });

function createPhoneTools({ getToken, baseUrl, fetchImpl = (...a) => fetch(...a), sleep = (ms) => new Promise(r => setTimeout(r, ms)), waitMs = 180000, pollMs = 3000 }) {
  const call = async (method, path, body) => {
    const token = getToken();
    if (!token) throw new Error("sign in to MIRADGE on this PC first.");
    const res = await fetchImpl(baseUrl + path, { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "request failed (" + res.status + ")");
    return json;
  };
  return {
    phone_do: {
      risk: RISK.WRITE,
      description: "Send a task to the user's own phone (the MIRADGE Android app does it on screen) and wait for the result. Use for things only the phone can do: phone apps, calls, reminders, food orders. The phone must be on with MIRADGE phone control enabled.",
      parameters: { type: "object", properties: { goal: { type: "string", maxLength: 600 } }, required: ["goal"], additionalProperties: false },
      validate: (a) => {
        const goal = typeof a.goal === "string" ? a.goal.trim().slice(0, 600) : "";
        if (!goal) throw new Error("say what the phone should do.");
        return { goal };
      },
      async execute({ goal }) {
        const { devices = [] } = await call("GET", "/api/agent/fabric");
        const phones = devices.filter(d => d.platform === "android" && d.online);
        if (phones.length === 0) return "No phone is online. Open MIRADGE on the phone and turn phone control on.";
        if (phones.length > 1) return "More than one phone is online (" + phones.map(p => p.name).join(", ") + "). Ask which one to use.";
        const created = await call("POST", "/api/agent/fabric", { targetDeviceId: phones[0].id, goal, title: ("Phone: " + goal).slice(0, 200) });
        const id = created.task && created.task.id;
        if (!id) throw new Error("could not send the task to the phone.");
        const until = Date.now() + waitMs;
        while (Date.now() < until) {
          await sleep(pollMs);
          const { task: t } = await call("GET", "/api/agent/fabric?taskId=" + id);
          if (!t) continue;
          if (t.status === "completed") return "Phone finished: " + ((t.result && (t.result.summary || t.result.message)) || "done.");
          if (t.status === "failed" || t.status === "cancelled") return "The phone could not finish: " + (t.error || (t.result && (t.result.summary || t.result.message)) || t.status);
        }
        return "Sent to the phone, but it has not answered yet. Make sure the phone is on, online and MIRADGE phone control is running.";
      }
    }
  };
}

module.exports = { createPhoneTools };
