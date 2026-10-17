import assert from "node:assert/strict";
import test from "node:test";

import { buildScheduledGmailNotice } from "./scheduled-gmail-notification.ts";

const job = {
  id: "email-job-123",
  recipient_email: "test@example.com",
  subject: "Reminder",
};

test("builds a success notification only for a Gmail-confirmed send", () => {
  assert.deepEqual(buildScheduledGmailNotice(job, "sent"), {
    title: "Scheduled email sent",
    body: "MIRADGE confirmed the email “Reminder” was sent to test@example.com.",
    kind: "success",
    href: "/workspace?tab=apps",
    dedupeKey: "scheduled-gmail:email-job-123:sent",
  });
});

test("builds a failure notification with the actionable cause", () => {
  const notice = buildScheduledGmailNotice(job, "failed", "Google authorization refresh failed (HTTP 401).");
  assert.equal(notice.kind, "failure");
  assert.match(notice.body, /HTTP 401/);
  assert.equal(notice.dedupeKey, "scheduled-gmail:email-job-123:failed");
});

test("keeps notification copy bounded for unusually long subjects", () => {
  const notice = buildScheduledGmailNotice({ ...job, subject: "S".repeat(500) }, "sent");
  assert.ok(notice.body.length < 500);
});
