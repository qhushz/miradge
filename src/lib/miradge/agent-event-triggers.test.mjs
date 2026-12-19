import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEventTriggerServer, parseEventTriggers, verifySignedEvent } from "../../../agent/src/event-triggers.ts";

test("event triggers require unique bounded config and strong secrets", () => {
  assert.throws(() => parseEventTriggers("not-json"), /valid JSON/);
  assert.throws(() => parseEventTriggers(JSON.stringify([{ id: "bad-secret", eventType: "push", title: "x", goal: "y", secret: "short" }])), /32- to 256-character/);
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

test("webhook tasks require approval and duplicate event IDs remain idempotent after restart", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-event-triggers-"));
  const file = path.join(dir, "events.json");
  const secret = "event-secret-".repeat(4);
  const triggers = parseEventTriggers(JSON.stringify([{ id: "github-main", eventType: "github.push", title: "Review push", goal: "Review the configured workspace after a push.", secret }]));
  let submissions = 0;
  const submitTask = async task => { submissions += 1; return { id: "task-1", ...task }; };
  const send = async server => {
    const address = server.address();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({ type: "github.push" });
    const signature = "sha256=" + createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");
    return fetch("http://127.0.0.1:" + address.port + "/events/github-main", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-miradge-timestamp": timestamp,
        "x-miradge-signature": signature,
        "x-miradge-event-id": "push-123",
      },
      body,
    });
  };
  let server;
  try {
    server = createEventTriggerServer({ triggers, dedupeFile: file, submitTask, port: 0, host: "127.0.0.1" }).server;
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const first = await send(server);
    const firstBody = await first.json();
    assert.equal(first.status, 202);
    assert.equal(firstBody.approvalRequired, true);
    assert.equal(firstBody.task.instructions.forceApproval, true);
    assert.equal(submissions, 1);
    const duplicate = await send(server);
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json()).duplicate, true);
    await new Promise(resolve => server.close(resolve));

    server = createEventTriggerServer({ triggers, dedupeFile: file, submitTask, port: 0, host: "127.0.0.1" }).server;
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const afterRestart = await send(server);
    assert.equal(afterRestart.status, 200);
    assert.equal((await afterRestart.json()).duplicate, true);
    assert.equal(submissions, 1);
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
