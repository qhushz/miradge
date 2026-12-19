"use strict";

// Encrypted task journal. Recovery never replays a tool call: an interrupted
// side effect is marked needs-review so a person can decide what happened.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ACTIVE = new Set(["running", "executing", "awaiting-approval"]);
const STATES = new Set(["running", "executing", "awaiting-approval", "needs-review", "completed", "failed", "cancelled"]);

class TaskCheckpointStore {
  constructor(file, { encrypt, decrypt, clock = () => new Date().toISOString() } = {}) {
    if (typeof encrypt !== "function" || typeof decrypt !== "function") {
      throw new Error("Task checkpoints require OS-backed encryption.");
    }
    this.file = file;
    this.encrypt = encrypt;
    this.decrypt = decrypt;
    this.clock = clock;
    this.state = this.load();
    this.recover();
  }
  load() {
    try {
      const raw = fs.readFileSync(this.file);
      const decoded = JSON.parse(this.decrypt(raw));
      if (decoded?.version !== 1 || !Array.isArray(decoded.tasks)) return { version: 1, tasks: [] };
      return { version: 1, tasks: decoded.tasks.filter(t => t && typeof t.id === "string" && STATES.has(t.state)) };
    } catch { return { version: 1, tasks: [] }; }
  }
  persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + "." + process.pid + ".tmp";
    try {
      fs.writeFileSync(temp, this.encrypt(JSON.stringify(this.state)), { mode: 0o600 });
      fs.renameSync(temp, this.file);
    } catch (error) {
      try { fs.rmSync(temp, { force: true }); } catch {}
      throw error;
    }
  }
  recover() {
    let changed = false;
    for (const task of this.state.tasks) {
      if (ACTIVE.has(task.state) && task.state !== "awaiting-approval") {
        task.state = "needs-review";
        task.updatedAt = this.clock();
        task.recoveryNote = "MIRADGE stopped before confirming the last action. Review before continuing; no action was replayed.";
        changed = true;
      }
    }
    if (changed) this.persist();
    return this.list();
  }
  start(goal) {
    if (typeof goal !== "string" || !goal.trim() || goal.length > 4000) throw new Error("Invalid task goal.");
    const task = {
      id: crypto.randomUUID(),
      goal,
      state: "running",
      createdAt: this.clock(),
      updatedAt: this.clock(),
      lastEvent: "started"
    };
    this.state.tasks.push(task);
    this.state.tasks = this.state.tasks.slice(-50);
    this.persist();
    return task.id;
  }
  update(id, event = {}) {
    const task = this.state.tasks.find(item => item.id === id);
    if (!task || !ACTIVE.has(task.state)) return false;
    const next = STATES.has(event.state) ? event.state : task.state;
    task.state = next;
    task.updatedAt = this.clock();
    task.lastEvent = String(event.state || "progress").slice(0, 40);
    if (typeof event.tool === "string") task.lastTool = event.tool.slice(0, 50);
    if (Number.isInteger(event.turn)) task.turn = event.turn;
    // Never persist tool arguments, observations, model messages, or credentials.
    this.persist();
    return true;
  }
  finish(id, outcome = {}) {
    const task = this.state.tasks.find(item => item.id === id);
    if (!task) return false;
    task.state = outcome.cancelled ? "cancelled" : outcome.ok ? "completed" : "failed";
    task.updatedAt = this.clock();
    task.lastEvent = task.state;
    delete task.recoveryNote;
    this.persist();
    return true;
  }
  list() {
    return this.state.tasks.map(({ id, state, createdAt, updatedAt, lastEvent, lastTool, turn, recoveryNote }) => ({
      id, goal: task.goal, state, createdAt, updatedAt, lastEvent, ...(lastTool ? { lastTool } : {}),
      ...(Number.isInteger(turn) ? { turn } : {}), ...(recoveryNote ? { recoveryNote } : {})
    }));
  }
  discard(id) {
    const before = this.state.tasks.length;
    this.state.tasks = this.state.tasks.filter(task => task.id !== id);
    if (before !== this.state.tasks.length) this.persist();
    return before !== this.state.tasks.length;
  }
}
function createTaskCheckpointStore(file, options) { return new TaskCheckpointStore(file, options); }
module.exports = { TaskCheckpointStore, createTaskCheckpointStore };
