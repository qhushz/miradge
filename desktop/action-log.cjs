"use strict";
// Local, append-only record of what the agent was asked and what it did, so a user (and we) can see
// exactly why something worked or failed. Stays on this PC. Typed text, passwords and keys are never stored.
const fs = require("node:fs");
const path = require("node:path");

const SECRET_KEYS = /pass(word)?|secret|token|api.?key|card|cvv|otp|value|text_to_type|content|body/i;

function safeArgs(args) {
  if (!args || typeof args !== "object") return {};
  const out = {};
  for (const [key, value] of Object.entries(args).slice(0, 8)) {
    if (SECRET_KEYS.test(key)) { out[key] = "(hidden)"; continue; }
    out[key] = typeof value === "string" ? value.slice(0, 120) : typeof value === "number" || typeof value === "boolean" ? value : "(object)";
  }
  return out;
}

function createActionLog({ file, maxRuns = 300, now = () => Date.now() }) {
  let runs = [];
  let current = null;
  try {
    runs = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).slice(-maxRuns);
  } catch { runs = []; }

  const persist = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, runs.map((r) => JSON.stringify(r)).join("\n") + "\n", { mode: 0o600 });
    } catch { /* logging must never break the agent */ }
  };

  return {
    startRun(goal, source = "text") {
      current = { id: String(now()), at: now(), goal: String(goal || "").slice(0, 300), source, steps: [], ok: null, reply: "", ms: 0 };
      runs.push(current);
      if (runs.length > maxRuns) runs = runs.slice(-maxRuns);
      return current.id;
    },
    event(event) {
      if (!current || !event || !event.state || event.state === "thinking" || event.state === "finished") return;
      current.steps.push({ t: now() - current.at, state: String(event.state), tool: event.tool || "", args: event.args ? safeArgs(event.args) : undefined, say: String(event.say || "").slice(0, 160), detail: String(event.detail || "").slice(0, 200) });
      if (current.steps.length > 60) current.steps.shift();
    },
    endRun(result) {
      if (!current) return;
      current.ok = result?.ok === true;
      current.reply = String(result?.reply || result?.answer || "").slice(0, 400);
      current.ms = now() - current.at;
      current = null;
      persist();
    },
    recent(limit = 30) { return runs.slice(-Math.max(1, Math.min(limit, 100))).reverse(); },
    clear() { runs = []; current = null; try { fs.rmSync(file, { force: true }); } catch {} }
  };
}

module.exports = { createActionLog, safeArgs };
