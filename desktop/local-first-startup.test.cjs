const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const main = fs.readFileSync(path.join(__dirname, "main.cjs"), "utf8");

test("desktop starts in the local floating assistant without opening the sign-in workspace", () => {
  assert.match(main, /createNotchWindow\(\);/);
  assert.match(main, /windowRef = new BrowserWindow\(\{\s*show: false,/);
  assert.match(main, /Cloud Agent never starts automatically/);
  assert.doesNotMatch(main, /const token = loadToken\(\);\s*if \(token\) startAgent\(token\);/);
});

test("the full workspace remains explicitly reachable from the assistant", () => {
  assert.match(main, /ipcMain\.handle\("assistant:workspace"[\s\S]{0,240}windowRef\.show\(\)/);
});
