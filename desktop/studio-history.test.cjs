"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHistory } = require("./studio-history.cjs");

test("snapshot, change, restore brings back the old files and the restore is undoable", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "hist-"));
  const root = path.join(base, "project"), historyDir = path.join(base, "history");
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "index.html"), "v1");
  const h = createHistory({ projectRoot: root, historyDir });
  const first = h.snapshot("make a page");
  fs.writeFileSync(path.join(root, "index.html"), "v2");
  fs.writeFileSync(path.join(root, "extra.css"), "x");
  h.restore(first);
  assert.equal(fs.readFileSync(path.join(root, "index.html"), "utf8"), "v1");
  assert.equal(fs.existsSync(path.join(root, "extra.css")), false);
  const versions = h.list();
  assert.equal(versions.length, 2); // original + "before restoring"
  h.restore(versions[0].id); // undo the restore
  assert.equal(fs.readFileSync(path.join(root, "index.html"), "utf8"), "v2");
  assert.ok(fs.existsSync(path.join(root, "extra.css")));
});

test("rejects bad ids and keeps only the newest versions", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "hist2-"));
  const root = path.join(base, "p"); fs.mkdirSync(root); fs.writeFileSync(path.join(root, "a.txt"), "a");
  const h = createHistory({ projectRoot: root, historyDir: path.join(base, "h"), keep: 3 });
  assert.throws(() => h.restore("../../etc"), /Unknown version/);
  for (let i = 0; i < 6; i++) h.snapshot("s" + i);
  assert.equal(h.list().length, 3);
});
