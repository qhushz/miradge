import assert from "node:assert/strict";
import test from "node:test";

import { detectGmailCommand } from "./email-intent.ts";

test("recognizes drafting a mail with a recipient and brief", () => {
  assert.deepEqual(
    detectGmailCommand("draft a mail to client@example.com about the revised delivery timeline", false),
    { action: "draft", to: "client@example.com", instruction: "the revised delivery timeline" },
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

test("recognizes natural-language requests for the latest received email", () => {
  assert.deepEqual(detectGmailCommand("what last mail we received", false), { action: "summarize_inbox" });
  assert.deepEqual(detectGmailCommand("what was the last email we received", false), { action: "summarize_inbox" });
  assert.deepEqual(detectGmailCommand("show me the latest message I received", false), { action: "summarize_inbox" });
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
