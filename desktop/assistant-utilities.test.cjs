const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { AssistantUtilities, parseAssistantUtility } = require("./assistant-utilities.cjs");

test("parses timer, reminder and task-list commands deterministically", () => {
  assert.deepEqual(parseAssistantUtility("set a timer for 5 minutes"), { action: "timer", delayMs: 300000, text: "Timer" });
  assert.deepEqual(parseAssistantUtility("remind me to call the client in 10 minutes"), { action: "reminder", delayMs: 600000, text: "call the client" });
  assert.deepEqual(parseAssistantUtility("remind me in 2 hours to take a break"), { action: "reminder", delayMs: 7200000, text: "take a break" });
  assert.deepEqual(parseAssistantUtility("add todo: review the proposal"), { action: "add_todo", text: "review the proposal" });
  assert.equal(parseAssistantUtility("list tasks").action, "list_todos");
  assert.equal(parseAssistantUtility("complete task 2").index, 2);
  assert.equal(parseAssistantUtility("list reminders").action, "list_reminders");
  assert.equal(parseAssistantUtility("set timer for 999 days"), null);
});

test("persists todos and reminders, supports completion and cancellation", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-assistant-"));
  const scheduled = [];
  const cancelled = [];
  const notify = [];
  const options = {
    userDataPath: dir,
    now: () => 100000,
    schedule: (fn, delay) => { const handle = { fn, delay }; scheduled.push(handle); return handle; },
    cancel: handle => cancelled.push(handle),
    notify: (title, body) => notify.push({ title, body })
  };
  const utilities = new AssistantUtilities(options);
  assert.match(utilities.execute("add todo: ship desktop update").message, /Added to your task list/);
  assert.match(utilities.execute("add todo: test microphone").message, /Added to your task list/);
  assert.match(utilities.execute("list tasks").message, /1\. ship desktop update[\s\S]*2\. test microphone/);
  assert.match(utilities.execute("complete task 1").message, /Completed/);
  assert.match(utilities.execute("list tasks").message, /test microphone/);
  assert.doesNotMatch(utilities.execute("list tasks").message, /ship desktop update/);
  assert.match(utilities.execute("set timer for 5 minutes").message, /Timer set/);
  assert.match(utilities.execute("remind me to call the client in 10 minutes").message, /Reminder set/);
  assert.match(utilities.execute("list reminders").message, /Timer|call the client/);
  assert.match(utilities.execute("cancel timer").message, /Timer cancelled/);
  assert.ok(cancelled.length >= 1);
  const restored = new AssistantUtilities(options);
  assert.equal(restored.state.todos.filter(x => !x.completedAt).length, 1);
  assert.equal(restored.state.reminders.length, 1);
  assert.equal(fs.existsSync(path.join(dir, "assistant-utilities.json")), true);
  utilities.dispose();
  restored.dispose();
});
