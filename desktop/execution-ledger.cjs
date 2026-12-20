"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ZERO_HASH = "0".repeat(64);
const SECRET_KEY = /password|passcode|secret|token|api.?key|card|cvv|otp|pin|credential|text_to_type|authorization|cookie/i;
const SECRET_VALUE = /\b(?:sk-[A-Za-z0-9_-]{12,}|nvapi-[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9_-]{12,}|(?:password|passcode|otp|cvv|cvc|pin)\s*[:=]\s*\S+)/gi;

function sanitize(value, key = "", depth = 0) {
  if (SECRET_KEY.test(key)) return "(redacted)";
  if (depth > 5) return "(depth-limited)";
  if (typeof value === "string") return value.replace(SECRET_VALUE, "[redacted]").slice(0, 1000);
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.slice(0, 30).map(v => sanitize(v, "", depth + 1));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 40)) out[k] = sanitize(v, k, depth + 1);
    return out;
  }
  return String(value).slice(0, 200);
}

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  return JSON.stringify(value);
}

function digest(value) {
  return crypto.createHash("sha256").update(canonical(value)).digest("hex");
}

function createExecutionLedger({ file, now = () => Date.now(), maxRecords = 10000 } = {}) {
  if (!file) throw new Error("A ledger file path is required.");
  let records = [];
  let previousHash = ZERO_HASH;
  let integrity = true;
  let runId = null;

  function load() {
    records = [];
    previousHash = ZERO_HASH;
    integrity = true;
    try {
      const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
      for (const line of lines) {
        const record = JSON.parse(line);
        const { hash, ...body } = record;
        if (body.prevHash !== previousHash || digest(body) !== hash) { integrity = false; break; }
        records.push(record);
        previousHash = hash;
      }
    } catch (error) {
      if (error.code !== "ENOENT") integrity = false;
    }
  }

  function append(event, details = {}) {
    if (records.length >= maxRecords) throw new Error("Execution ledger reached its configured record limit.");
    if (!integrity) throw new Error("Execution ledger integrity check failed; refusing to append.");
    const body = {
      seq: records.length + 1,
      at: now(),
      runId,
      event: String(event).slice(0, 80),
      details: sanitize(details),
      prevHash: previousHash
    };
    const record = { ...body, hash: digest(body) };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(record) + "\n", { mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch {}
    records.push(record);
    previousHash = record.hash;
    return record;
  }

  load();

  return {
    startRun(goal, source = "text", metadata = {}) {
      runId = crypto.randomUUID();
      append("run.started", { goal, source, metadata });
      return runId;
    },
    record(event, details) { return append(event, details); },
    endRun(outcome = {}) {
      if (!runId) return null;
      const id = runId;
      append("run.finished", { outcome: outcome.ok === true ? "completed" : outcome.cancelled ? "cancelled" : "failed", reply: outcome.reply || "", durationMs: outcome.durationMs });
      runId = null;
      return id;
    },
    verify() {
      const prev = previousHash;
      const count = records.length;
      load();
      if (count > records.length || (count > 0 && prev !== previousHash)) integrity = false;
      return { ok: integrity, records: records.length, head: previousHash, previousHead: prev, tampered: !integrity };
    },
    recent(limit = 50) { return records.slice(-Math.max(1, Math.min(200, limit))).reverse(); },
    status() { return { integrity, records: records.length, head: previousHash }; },
    clear() {
      records = []; previousHash = ZERO_HASH; integrity = true; runId = null;
      fs.rmSync(file, { force: true });
    }
  };
}

module.exports = { createExecutionLedger, sanitize, canonical, digest, ZERO_HASH };
