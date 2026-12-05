const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { resolveWorkspaceFile } = require("./python-runner.cjs");

test("allows only regular Python files inside the approved project workspace", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-python-"));
  try {
    fs.writeFileSync(path.join(root, "hello.py"), "print('hello')");
    assert.equal(resolveWorkspaceFile(root, "hello.py"), path.join(root, "hello.py"));
    assert.throws(() => resolveWorkspaceFile(root, "../outside.py"), /stay inside/);
    fs.writeFileSync(path.join(root, "hello.txt"), "no");
    assert.throws(() => resolveWorkspaceFile(root, "hello.txt"), /Only .py/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("blocks symlinked Python source", () => {
  if (process.platform === "win32") return;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-python-link-"));
  try {
    fs.writeFileSync(path.join(root, "outside.py"), "print('outside')");
    fs.symlinkSync(path.join(root, "outside.py"), path.join(root, "linked.py"));
    assert.throws(() => resolveWorkspaceFile(root, "linked.py"), /symbolic links/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
