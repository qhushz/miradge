"use strict";

// Execution modes adapted for MIRADGE's existing approval-first desktop agent.
// Unknown modes fail closed to guide-only behavior.
const EXECUTION_MODES = Object.freeze(["drive", "dry-run", "guide"]);

function normalizeExecutionMode(value) {
  const mode = String(value || "").trim().toLowerCase();
  return EXECUTION_MODES.includes(mode) ? mode : "guide";
}

function gateToolExecution(modeValue, riskValue) {
  const mode = normalizeExecutionMode(modeValue);
  const risk = String(riskValue || "write").toLowerCase();
  if (mode === "guide") {
    return { allowed: false, status: "guided", mode, reason: "Guide mode is active. No tool action was executed." };
  }
  if (mode === "dry-run" && risk !== "read") {
    return { allowed: false, status: "preview", mode, reason: "Dry-run mode is active. This action was previewed but not executed." };
  }
  return { allowed: true, status: "allowed", mode, reason: "" };
}

module.exports = { EXECUTION_MODES, normalizeExecutionMode, gateToolExecution };
