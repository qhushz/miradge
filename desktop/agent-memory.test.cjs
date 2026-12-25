"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAgentMemory } = require("./agent-memory.cjs");

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-memory-"));
  return { dir, file: path.join(dir, "memory.json"), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("memory persists safe facts and ranks relevant facts for the current goal", () => {
  const f = fixture();
  try {
    const memory = createAgentMemory(f.file);
    memory.remember(["Prefers concise answers", "Uses VS Code for development", "API key is sk-secret-value", "Prefers concise answers"]);
    assert.deepEqual(memory.recall("open VS Code project"), ["Uses VS Code for development"]);
    const reopened = createAgentMemory(f.file);
    assert.deepEqual(reopened.recall("concise answers"), ["Prefers concise answers"]);
    if (process.platform !== "win32") assert.equal(fs.statSync(f.file).mode & 0o777, 0o600);
  } finally { f.cleanup(); }
});

test("memory accepts legacy arrays, bounds storage and de-duplicates case-insensitively", () => {
  const f = fixture();
  try {
    fs.writeFileSync(f.file, JSON.stringify(["One useful fact", "one useful fact"]));
    const memory = createAgentMemory(f.file, { maxFacts: 2 });
    assert.equal(memory.list().length, 1);
    memory.remember(["Second useful fact", "Third useful fact"]);
    assert.deepEqual(memory.list().map(x => x.text), ["Second useful fact", "Third useful fact"]);
  } finally { f.cleanup(); }
});

test("forget and clear remove persisted facts", () => {
  const f = fixture();
  try {
    const memory = createAgentMemory(f.file);
    memory.remember(["Works on MIRADGE desktop", "Prefers concise answers"]);
    assert.equal(memory.forget("MIRADGE"), 1);
    assert.deepEqual(memory.recall(""), ["Prefers concise answers"]);
    memory.clear();
    assert.equal(fs.existsSync(f.file), false);
    assert.deepEqual(createAgentMemory(f.file).list(), []);
  } finally { f.cleanup(); }
});


test("encrypted memory persists facts without writing plaintext and reopens through the OS adapter", () => {
  const f = fixture();
  try {
    const encryption = {
      encrypt: value => Buffer.from(value, "utf8").toString("base64"),
      decrypt: value => Buffer.from(value).toString("utf8")
    };
    const memory = createAgentMemory(f.file, encryption);
    memory.remember("Prefers private local memory");
    assert.equal(fs.readFileSync(f.file, "utf8").includes("Prefers private local memory"), false);
    const reopened = createAgentMemory(f.file, encryption);
    assert.deepEqual(reopened.recall("private local memory"), ["Prefers private local memory"]);
  } finally { f.cleanup(); }
});

test("memory rejects a partial encryption adapter", () => {
  const f = fixture();
  try {
    assert.throws(() => createAgentMemory(f.file, { encrypt: value => value }), /both encrypt and decrypt/);
  } finally { f.cleanup(); }
});

test("malformed storage is treated as empty and sensitive facts are rejected", () => {
  const f = fixture();
  try {
    fs.writeFileSync(f.file, "{broken");
    const memory = createAgentMemory(f.file);
    memory.remember(["My password is secret", "My preferred editor is VS Code"]);
    assert.deepEqual(memory.recall(""), ["My preferred editor is VS Code"]);
  } finally { f.cleanup(); }
});
