"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createTaskCheckpointStore } = require("./task-checkpoints.cjs");

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-checkpoints-"));
  const file = path.join(dir, "tasks.enc");
  const encrypt = value => Buffer.from("encrypted:" + value);
  const decrypt = value => {
    const text = Buffer.from(value).toString();
    if (!text.startsWith("encrypted:")) throw new Error("bad ciphertext");
    return text.slice(10);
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
    assert.match(recovered.recoveryNote, /no action was replayed/i);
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
    assert.equal(reopened.list().find(x => x.id === pending).state, "awaiting-approval");
    assert.equal(reopened.list().find(x => x.id === done).state, "completed");
    assert.equal(reopened.discard(pending), true);
  } finally { f.cleanup(); }
});
