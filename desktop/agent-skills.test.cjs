"use strict";
const test = require("node:test");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAgentSkillStore } = require("./agent-skills.cjs");
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-skills-"));
  const file = path.join(dir, "skills.enc");
  const key = crypto.randomBytes(32);
  const encrypt = value => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  };
  const decrypt = value => {
    const bytes = Buffer.from(value);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  };
  return { dir, file, encrypt, decrypt, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
test("skills are encrypted drafts and never influence the brain before approval", () => {
  const f = fixture();
  try {
    const store = createAgentSkillStore(f.file, f);
    const id = store.create({ name: "Release checklist", description: "Prepare a safe release", triggers: ["release", "deploy"], instructions: "Run tests, inspect the diff, and ask before publishing." });
    assert.equal(store.promptFor("prepare a release"), "");
    assert.equal(fs.readFileSync(f.file, "utf8").includes("ask before publishing"), false);
    assert.equal(store.list()[0].status, "draft");
    assert.equal(store.setStatus(id, "active"), true);
    assert.match(store.promptFor("prepare a release"), /Release checklist/);
    const reopened = createAgentSkillStore(f.file, f);
    assert.equal(reopened.list()[0].status, "active");
    reopened.setStatus(id, "disabled");
    assert.equal(reopened.promptFor("release deploy"), "");
  } finally { f.cleanup(); }
});
test("invalid or empty skills cannot be saved", () => {
  const f = fixture();
  try {
    const store = createAgentSkillStore(f.file, f);
    assert.throws(() => store.create({ name: "x" }), /needs a name/);
  } finally { f.cleanup(); }
});
