const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const MAX_DELAY_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TIMER_CHUNK_MS = 2_147_000_000;

function durationMs(amount, unit) {
  const n = Number(amount);
  const u = String(unit).toLowerCase();
  const multiplier = /^(s|sec|secs|second|seconds)$/.test(u) ? 1000
    : /^(m|min|mins|minute|minutes)$/.test(u) ? 60_000
    : /^(h|hr|hrs|hour|hours)$/.test(u) ? 3_600_000 : 0;
  const value = n * multiplier;
  if (!Number.isSafeInteger(value) || value < 1000 || value > MAX_DELAY_MS) return null;
  return value;
}

function parseAssistantUtility(input) {
  const text = String(input || "").trim();
  let match = text.match(/^(?:set\\s+)?(?:a\\s+)?timer\\s+for\\s+(\\d+)\\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)(?:\\s+(?:called|for)\\s+(.+))?$/i);
  if (match) {
    const delayMs = durationMs(match[1], match[2]);
    if (delayMs) return { action: "timer", delayMs, text: (match[3] || "Timer").trim() };
  }
  match = text.match(/^remind\\s+me\\s+to\\s+(.+?)\\s+in\\s+(\\d+)\\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)$/i);
  if (!match) match = text.match(/^remind\\s+me\\s+in\\s+(\\d+)\\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\\s+to\\s+(.+)$/i);
  if (match) {
    const reverse = /^remind\\s+me\\s+in/i.test(text);
    const delayMs = durationMs(reverse ? match[1] : match[2], reverse ? match[2] : match[3]);
    const reminderText = (reverse ? match[3] : match[1]).trim();
    if (delayMs && reminderText) return { action: "reminder", delayMs, text: reminderText };
  }
  match = text.match(/^(?:add|create)\\s+(?:a\\s+)?(?:todo|to-do|task)\\s*[:,-]?\\s*(.{1,240})$/i);
  if (match) return { action: "add_todo", text: match[1].trim() };
  if (/^(?:show|list)\\s+(?:my\\s+)?(?:todos?|to-dos|tasks)$/i.test(text)) return { action: "list_todos" };
  match = text.match(/^complete\\s+(?:todo|to-do|task)\\s+(\\d+)$/i);
  if (match) return { action: "complete_todo", index: Number(match[1]) };
  if (/^(?:show|list)\\s+(?:my\\s+)?reminders$/i.test(text)) return { action: "list_reminders" };
  if (/^(?:cancel|stop)\\s+(?:my\\s+)?timer$/i.test(text)) return { action: "cancel_timer" };
  return null;
}

class AssistantUtilities {
  constructor({ userDataPath, notify = () => {}, now = Date.now, schedule = setTimeout, cancel = clearTimeout } = {}) {
    if (!userDataPath) throw new Error("A user-data directory is required.");
    this.file = path.join(userDataPath, "assistant-utilities.json");
    this.notify = notify;
    this.now = now;
    this.schedule = schedule;
    this.cancel = cancel;
    this.handles = new Map();
    this.state = this.load();
    for (const item of this.state.reminders) this.scheduleItem(item);
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return {
        todos: Array.isArray(parsed.todos) ? parsed.todos.filter(x => x && typeof x.text === "string").slice(0, 500) : [],
        reminders: Array.isArray(parsed.reminders) ? parsed.reminders.filter(x => x && typeof x.id === "string" && Number.isFinite(x.dueAt) && typeof x.text === "string").slice(0, 200) : []
      };
    } catch { return { todos: [], reminders: [] }; }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + ".tmp";
    fs.writeFileSync(temp, JSON.stringify(this.state, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(temp, this.file);
  }

  scheduleItem(item) {
    if (this.handles.has(item.id)) this.cancel(this.handles.get(item.id));
    const remaining = item.dueAt - this.now();
    if (remaining <= 0) { this.fire(item.id); return; }
    const handle = this.schedule(() => {
      this.handles.delete(item.id);
      const latest = this.state.reminders.find(x => x.id === item.id);
      if (!latest) return;
      if (latest.dueAt - this.now() > 0) this.scheduleItem(latest);
      else this.fire(item.id);
    }, Math.min(remaining, MAX_TIMER_CHUNK_MS));
    this.handles.set(item.id, handle);
  }

  fire(id) {
    const index = this.state.reminders.findIndex(x => x.id === id);
    if (index < 0) return;
    const [item] = this.state.reminders.splice(index, 1);
    this.handles.delete(id);
    this.save();
    this.notify(item.kind === "timer" ? "Timer complete" : "MIRADGE reminder", item.text);
  }

  addReminder(kind, text, delayMs) {
    const clean = String(text || "").trim().slice(0, 240);
    if (!clean || !Number.isSafeInteger(delayMs) || delayMs < 1000 || delayMs > MAX_DELAY_MS) throw new Error("Use a reminder between 1 second and 30 days.");
    const item = { id: crypto.randomUUID(), kind, text: clean, createdAt: this.now(), dueAt: this.now() + delayMs };
    this.state.reminders.push(item);
    this.save();
    this.scheduleItem(item);
    return item;
  }

  execute(input) {
    const command = parseAssistantUtility(input);
    if (!command) return null;
    if (command.action === "timer" || command.action === "reminder") {
      const item = this.addReminder(command.action, command.text, command.delayMs);
      const seconds = Math.round(command.delayMs / 1000);
      const duration = seconds < 60 ? seconds + " seconds" : seconds % 60 === 0 && seconds < 3600 ? seconds / 60 + " minutes" : seconds % 3600 === 0 ? seconds / 3600 + " hours" : Math.round(seconds / 60) + " minutes";
      return { action: command.action, message: (command.action === "timer" ? "Timer set" : "Reminder set") + " for " + duration + ": " + item.text };
    }
    if (command.action === "add_todo") {
      const item = { id: crypto.randomUUID(), text: command.text, createdAt: this.now(), completedAt: null };
      this.state.todos.push(item); this.state.todos = this.state.todos.slice(-500); this.save();
      return { action: command.action, message: "Added to your task list: " + item.text };
    }
    if (command.action === "list_todos") {
      const open = this.state.todos.filter(x => !x.completedAt);
      return { action: command.action, message: open.length ? open.map((x,i) => (i+1)+". "+x.text).join("\\n") : "Your task list is clear." };
    }
    if (command.action === "complete_todo") {
      const open = this.state.todos.filter(x => !x.completedAt);
      const item = open[command.index - 1];
      if (!item) throw new Error("I couldn't find that open task number.");
      item.completedAt = this.now(); this.save();
      return { action: command.action, message: "Completed: " + item.text };
    }
    if (command.action === "list_reminders") {
      const items = this.state.reminders.slice().sort((a,b)=>a.dueAt-b.dueAt);
      return { action: command.action, message: items.length ? items.map(x=>new Date(x.dueAt).toLocaleString()+" — "+x.text).join("\\n") : "You have no pending reminders or timers." };
    }
    if (command.action === "cancel_timer") {
      const item = this.state.reminders.filter(x=>x.kind==="timer").sort((a,b)=>b.createdAt-a.createdAt)[0];
      if (!item) return { action: command.action, message: "There is no active timer to cancel." };
      const handle = this.handles.get(item.id); if (handle) this.cancel(handle);
      this.handles.delete(item.id); this.state.reminders = this.state.reminders.filter(x=>x.id!==item.id); this.save();
      return { action: command.action, message: "Timer cancelled." };
    }
    return null;
  }

  dispose() {
    for (const handle of this.handles.values()) this.cancel(handle);
    this.handles.clear();
  }
}

module.exports = { AssistantUtilities, parseAssistantUtility, durationMs };
