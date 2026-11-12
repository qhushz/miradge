const test = require("node:test");
const assert = require("node:assert/strict");
const { parseLocalCommand, safeName } = require("./local-agent.cjs");

test("parses allowlisted offline app launches", () => {
  assert.deepEqual(parseLocalCommand("open Chrome"), { action: "open_app", app: "chrome" });
  assert.deepEqual(parseLocalCommand("launch calculator"), { action: "open_app", app: "calculator" });
  assert.deepEqual(parseLocalCommand("open File Explorer"), { action: "open_app", app: "explorer" });
});

test("parses and normalizes website URLs", () => {
  const result = parseLocalCommand("open youtube.com");
  assert.equal(result.action, "open_url");
  assert.equal(result.url, "https://youtube.com/");
  assert.throws(() => parseLocalCommand("open javascript:alert(1)"), /offline tasks right now/);
});

test("parses local note creation and file operations", () => {
  assert.deepEqual(parseLocalCommand("create note named Launch Plan with Ship MIRADGE"), {
    action: "create_note", name: "Launch Plan", content: "Ship MIRADGE"
  });
  assert.equal(parseLocalCommand("list files").action, "list_files");
  assert.deepEqual(parseLocalCommand("read file notes.txt"), { action: "read_file", name: "notes.txt" });
});

test("rejects arbitrary shell commands and unsafe names", () => {
  assert.throws(() => parseLocalCommand("run powershell and delete files"), /won't run arbitrary shell/);
  assert.equal(safeName("../../hello?.txt"), "hello-.txt");
  assert.throws(() => safeName("..."), /valid file name/);
});
