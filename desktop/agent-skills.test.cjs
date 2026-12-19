"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAgentSkillStore } = require("./agent-skills.cjs");
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-skills-"));
  const file = path.join(dir, "skills.enc");
  const encrypt = value => Buffer.from("sealed:" + value);
  const decrypt = value => { const text = Buffer.from(value).toString(); if (!text.startsWith("sealed:")) throw new Error("bad ciphertext"); return text.slice(7); };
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
