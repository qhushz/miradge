"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { zipProject } = require("./studio-zip.cjs");

test("zipProject creates a valid archive with project files and without secrets", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zip-"));
  fs.mkdirSync(path.join(root, "css"));
  fs.writeFileSync(path.join(root, "index.html"), "<h1>Hi ✓</h1>".repeat(50));
  fs.writeFileSync(path.join(root, "css", "a.css"), "body{}");
  fs.writeFileSync(path.join(root, ".env"), "SECRET=1");
  const zip = path.join(root, "out.zip.tmp");
  fs.writeFileSync(zip, zipProject(root));
  let listing = "";
  try { listing = execFileSync("python3", ["-c", "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print('\\n'.join(sorted(z.namelist())))", zip], { encoding: "utf8" }); }
  catch (e) { assert.fail("not a valid zip: " + e.message); }
  assert.deepEqual(listing.trim().split("\n"), ["css/a.css", "index.html"]);
});

test("zipProject refuses an empty project", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zip-empty-"));
  assert.throws(() => zipProject(root), /no files/);
});
