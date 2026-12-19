"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createTaskCheckpointStore } = require("./task-checkpoints.cjs");

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-checkpoints-"));
  const file = path.join(dir, "tasks.enc");
  const key = crypto.randomBytes(32);
  const encrypt = value => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  };
  const decrypt = value => {
    const bytes = Buffer.from(value);
    if (bytes.length < 29) throw new Error("bad ciphertext");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  };
  return { dir, file, encrypt, decrypt, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("checkpoint store requires encryption and never writes plaintext goals", () => {
  const f = fixture();
  try {
    assert.throws(() => createTaskCheckpointStore(f.file), /OS-backed encryption/);
    const store = createTaskCheckpointStore(f.file, f);
    const id = store.start("Prepare a confidential report");
    assert.equal(fs.readFileSync(f.file, "utf8").includes("Prepare a confidential report"), false);
    assert.equal(store.list()[0].state, "running");
    assert.ok(id);
  } finally { f.cleanup(); }
});

test("crash recovery marks in-flight work for review and never auto-replays", () => {
  const f = fixture();
  try {
    const store = createTaskCheckpointStore(f.file, f);
    const id = store.start("Update a production setting");
    store.update(id, { state: "executing", tool: "update_setting", turn: 2, args: { secret: "never persist" } });
    const recovered = createTaskCheckpointStore(f.file, f).list()[0];
    assert.equal(recovered.state, "needs-review");
    assert.match(recovered.recoveryNote, /nothing was replayed/i);
    assert.equal(JSON.stringify(recovered).includes("secret"), false);
  } finally { f.cleanup(); }
});

test("pending approvals remain pending after restart and completed tasks stay completed", () => {
  const f = fixture();
  try {
    const store = createTaskCheckpointStore(f.file, f);
    const pending = store.start("Send a message");
    store.update(pending, { state: "awaiting-approval" });
    const done = store.start("Read a file");
    store.finish(done, { ok: true });
    const reopened = createTaskCheckpointStore(f.file, f);
    assert.equal(reopened.list().find(x => x.id === pending).state, "needs-review");
    assert.equal(reopened.list().find(x => x.id === done).state, "completed");
    assert.equal(reopened.discard(pending), true);
  } finally { f.cleanup(); }
});
