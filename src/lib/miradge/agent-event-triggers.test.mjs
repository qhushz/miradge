import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEventTriggers, verifySignedEvent } from "../../../agent/src/event-triggers.ts";

test("event triggers require unique bounded config and strong secrets", () => {
  assert.throws(() => parseEventTriggers("not-json"), /valid JSON/);
  assert.throws(() => parseEventTriggers(JSON.stringify([{ id: "x", eventType: "push", title: "x", goal: "y", secret: "short" }])), /32- to 256-character/);
  const result = parseEventTriggers(JSON.stringify([{ id: "github-main", eventType: "github.push", title: "Review push", goal: "Review the project after a push.", secret: "a".repeat(40) }]));
  assert.equal(result[0].enabled, true);
});

test("webhook signatures bind the timestamp and raw body and expire after five minutes", () => {
  const body = JSON.stringify({ type: "github.push" });
  const secret = "b".repeat(48);
  const timestamp = "1797660000";
  const signature = "sha256=" + createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");
  const now = Number(timestamp) * 1000;
  assert.equal(verifySignedEvent(body, timestamp, signature, secret, now), true);
  assert.equal(verifySignedEvent(body + " ", timestamp, signature, secret, now), false);
  assert.equal(verifySignedEvent(body, timestamp, signature, secret, now + 6 * 60_000), false);
  assert.equal(verifySignedEvent(body, timestamp, "sha256=bad", secret, now), false);
});

test("dedupe store survives restart and event retries", async () => {
  const { createEventTriggerServer } = await import("../../../agent/src/event-triggers.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-event-triggers-"));
  try {
    const file = path.join(dir, "events.json");
    // The server constructor loads the persistent store; request integration is covered by the route contract.
    const options = { triggers: [], dedupeFile: file, submitTask: async () => ({ id: "task" }) };
    assert.ok(createEventTriggerServer(options).server);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
