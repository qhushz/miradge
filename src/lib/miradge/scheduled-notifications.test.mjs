import assert from "node:assert/strict";
import test from "node:test";

import { buildReminderCopy, buildScheduleNotification } from "./scheduled-notifications.ts";

test("turns reminder-style goals into concise alarm messages", () => {
  assert.deepEqual(
    buildReminderCopy("pushup", "remind me of pushups in chat"),
    { title: "Reminder: pushup", body: "Time for pushups." },
  );
  assert.deepEqual(
    buildReminderCopy("Water", "remind me to drink water in chat"),
    { title: "Reminder: Water", body: "Time to drink water." },
  );
});

test("delivers a generic reminder even when its text is not phrased as a command", () => {
  assert.deepEqual(
    buildScheduleNotification("Take medication", "Take the evening dose", "reminder"),
    {
      title: "Reminder: Take medication",
      body: "Time to Take the evening dose.",
      kind: "reminder",
      href: null,
    },
  );
});

test("does not misclassify ordinary scheduled work as a reminder", () => {
  assert.equal(buildReminderCopy("Research", "research reminder apps for AI teams"), null);
  assert.equal(buildReminderCopy("Weekly report", "prepare a weekly sales report"), null);
});

test("creates actionable notifications for ordinary scheduled runs", () => {
  assert.deepEqual(
    buildScheduleNotification("Weekly report", "prepare a weekly sales report", "success"),
    {
      title: "Scheduled task completed: Weekly report",
      body: "MIRADGE finished the scheduled task and saved its result in Artifacts.",
      kind: "success",
      href: "/workspace?tab=artifacts",
    },
  );
});

test("records failure notifications without hiding the cause", () => {
  const notification = buildScheduleNotification("Research", "investigate market", "failure", "Research provider unavailable.");
  assert.equal(notification.kind, "failure");
  assert.match(notification.body, /Research provider unavailable/);
  assert.equal(notification.href, "/workspace?tab=schedules");
});
