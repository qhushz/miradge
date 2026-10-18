import assert from "node:assert/strict";
import test from "node:test";

import { detectGmailCommand } from "./email-intent.ts";
import { buildDeterministicEmailFallback } from "./email-draft-fallback.ts";

test("recognizes drafting a mail with a recipient and brief", () => {
  assert.deepEqual(
    detectGmailCommand("draft a mail to client@example.com about the revised delivery timeline", false),
    { action: "draft", to: "client@example.com", instruction: "the revised delivery timeline" },
  );
});

test("routes image/file email requests to Gmail instead of the vision model", () => {
  assert.deepEqual(
    detectGmailCommand("attach this image and send it to gurpreetkk3322@gmail.com", false),
    { action: "draft", to: "gurpreetkk3322@gmail.com", instruction: "Send the attached image or file." },
  );
  assert.deepEqual(
    detectGmailCommand("attach this image and draft it to gurpreetkk3322@gmail.com", false),
    { action: "draft", to: "gurpreetkk3322@gmail.com", instruction: "Send the attached image or file." },
  );
  assert.deepEqual(
    detectGmailCommand("draft this image to gurpreetkk3322@gmail.com", false),
    { action: "draft", to: "gurpreetkk3322@gmail.com", instruction: "Send the attached image or file." },
  );
  assert.deepEqual(
    detectGmailCommand("please attach the file and send it to client@example.com with the invoice details", false),
    { action: "draft", to: "client@example.com", instruction: "Send the attached image or file. with the invoice details" },
  );
});

test("asks for purpose instead of inventing when only a recipient is provided", () => {
  assert.deepEqual(
    detectGmailCommand("draft an email to client@example.com", false),
    { action: "draft", to: "client@example.com", instruction: "" },
  );
});

test("keeps the whole instruction after the recipient and normalizes natural phrasing", () => {
  assert.deepEqual(
    detectGmailCommand("draft a mail to client@example.com. Tell them that the meeting moved to Friday.", false),
    { action: "draft", to: "client@example.com", instruction: "the meeting moved to Friday." },
  );
  assert.deepEqual(
    detectGmailCommand("compose an email to ops@example.com, subject: Delivery update, confirm the package ships tomorrow", false),
    { action: "draft", to: "ops@example.com", instruction: "Delivery update, confirm the package ships tomorrow" },
  );
});

test("routes send confirmation only when a draft is pending", () => {
  assert.deepEqual(detectGmailCommand("send", true), { action: "send_draft" });
  assert.deepEqual(detectGmailCommand("send it", true), { action: "send_draft" });
  assert.deepEqual(detectGmailCommand("please send", true), { action: "send_draft" });
  assert.equal(detectGmailCommand("send", false), null);
  assert.equal(detectGmailCommand("send it", false), null);
});

test("recognizes direct questions about the latest received email", () => {
  for (const prompt of [
    "what last mail we received",
    "what was the last email we received",
    "show me the latest message I received",
    "check last email we received",
    "check the last email we received",
    "please check the last email we received",
    "check my latest email",
    "read the latest received email",
    "show me the last email we got",
    "what's the most recent message we received",
    "fetch the newest email",
    "open the latest email that arrived",
    "check my inbox",
    "what email did I receive last",
  ]) {
    assert.deepEqual(detectGmailCommand(prompt, false), { action: "summarize_inbox" }, prompt);
  }
});

test("recognizes inbox and client-summary requests", () => {
  assert.deepEqual(detectGmailCommand("tell me about emails we received and what the client asks", false), { action: "summarize_inbox" });
  assert.deepEqual(detectGmailCommand("summarize my inbox", false), { action: "summarize_inbox" });
  assert.deepEqual(detectGmailCommand("tell me about emails we received and what client asks", false), { action: "summarize_inbox" });
});

test("leaves non-Gmail commands alone", () => {
  assert.equal(detectGmailCommand("open Google Cloud Console", false), null);
  assert.equal(detectGmailCommand("write a project proposal", false), null);
});

test("rejects malformed recipient addresses", () => {
  assert.equal(detectGmailCommand("draft a mail to not-an-email about a meeting", false), null);
});


test("routes Drive file checks without requiring an AI model", () => {
  assert.deepEqual(detectGmailCommand("check drive is there any files in it?", false), { action: "list_drive_files", query: "" });
  assert.deepEqual(detectGmailCommand('search Google Drive for named "budget 2026"', false), { action: "list_drive_files", query: "budget 2026" });
});

test("routes upcoming Google Calendar questions to the live Calendar API", () => {
  assert.deepEqual(detectGmailCommand("check my Google Calendar", false), { action: "list_calendar_events" });
  assert.deepEqual(detectGmailCommand("what is on my calendar", false), { action: "list_calendar_events" });
  assert.deepEqual(detectGmailCommand("show upcoming calendar events", false), { action: "list_calendar_events" });
});

test("extracts all fields needed to persist a scheduled Gmail send", () => {
  assert.deepEqual(
    detectGmailCommand('schedule a email to manjeet96806@gmail.com at 8:04 pm subject "if you are seeing it its working"', false),
    {
      action: "schedule_send",
      to: "manjeet96806@gmail.com",
      timeText: "8:04 pm",
      dateText: null,
      subject: "if you are seeing it its working",
      body: "",
    },
  );
});

test("does not misroute a long multi-feature audit prompt as a scheduled email", () => {
  const prompt = \`MIRADGE, run a systematic end-to-end capability audit. Test chat, browser automation, Gmail, Drive, Calendar, and scheduled tasks one by one. Create a Gmail draft only when explicitly asked, and never send an external message without approval. Test whether a reminder can be scheduled in the background, verify notification delivery, and report failures. Do not claim completion without evidence. Finally, return a table of PASS, FAIL, and BLOCKED results.\`;
  assert.equal(detectGmailCommand(prompt, false), null);
});

test("still recognizes a direct scheduled email command", () => {
  assert.deepEqual(
    detectGmailCommand('schedule an email to client@example.com at 8:04 pm subject "Audit report"', false),
    {
      action: "schedule_send",
      to: "client@example.com",
      timeText: "8:04 pm",
      dateText: null,
      subject: "Audit report",
      body: "",
    },
  );
});

test("requires explicit AM or PM when scheduling times that are ambiguous", () => {
  assert.deepEqual(
    detectGmailCommand("schedule this again to khuxhprxt@gmail.com send it at 4:50", false),
    {
      action: "schedule_send", to: "khuxhprxt@gmail.com", timeText: "4:50",
      dateText: null, subject: "", body: "",
    },
  );
});



test("routes an explicit subject-only send request to Gmail send", () => {
  assert.deepEqual(
    detectGmailCommand("send a mail to khuxhprxt@gmail.com subject is hi", false),
    { action: "send_direct", to: "khuxhprxt@gmail.com", subject: "hi" },
  );
  assert.deepEqual(
    detectGmailCommand("draft a mail to khuxhprxt@gmail.com subject is hi", false),
    { action: "draft", to: "khuxhprxt@gmail.com", instruction: "", subject: "hi" },
  );
});

test("parses an all-day Calendar event when date comes before the title", () => {
  assert.deepEqual(
    detectGmailCommand("add a event on 17 oct named sangrand", false, new Date("2026-10-16T12:00:00Z")),
    { action: "create_calendar_event", title: "sangrand", date: "2026-10-17" },
  );
});

test("parses an all-day Calendar event when title comes before the date", () => {
  assert.deepEqual(
    detectGmailCommand("create a calendar event named sangrand on 17 Oct", false, new Date("2026-10-16T12:00:00Z")),
    { action: "create_calendar_event", title: "sangrand", date: "2026-10-17" },
  );
});

test("builds a safe editable Gmail draft when every AI provider is unavailable", () => {
  assert.deepEqual(
    buildDeterministicEmailFallback("tell them the meeting moved to Friday"),
    {
      subject: "The meeting moved to Friday",
      body: "Hello,\n\nThe meeting moved to Friday.\n\nBest regards,\n[Your Name]",
    },
  );
  assert.equal(buildDeterministicEmailFallback("   "), null);
});
