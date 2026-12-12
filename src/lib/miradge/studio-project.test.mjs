import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSiteOutput, safePath, buildPreviewHtml, createZip, serializeProject, publishToGitHubPages, slugifyRepo } from "./studio-project.ts";

test("parseSiteOutput reads files, strips fences, blocks unsafe paths, captures the note", () => {
  const out = parseSiteOutput("=== FILE: index.html ===\n<h1>Hi</h1>\n=== FILE: css/style.css ===\n```css\nbody{}\n```\n=== FILE: ../evil.js ===\nbad\n=== FILE: .env ===\nSECRET\n=== NOTE ===\nBuilt it. Try adding a contact form.");
  assert.deepEqual(Object.keys(out.files), ["index.html", "css/style.css"]);
  assert.equal(out.files["css/style.css"], "body{}\n");
  assert.match(out.note, /contact form/);
  assert.equal(safePath("a/../b"), null);
  assert.equal(safePath("/etc/passwd"), null);
});

test("buildPreviewHtml inlines local css/js and leaves external links alone", () => {
  const html = buildPreviewHtml({
    "index.html": '<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="https://cdn.x/y.css"><body><script src="app.js"></script></body>',
    "style.css": "b{color:red}", "app.js": "window.x=1",
  });
  assert.match(html, /<style>\nb\{color:red\}/);
  assert.match(html, /window\.x=1/);
  assert.match(html, /https:\/\/cdn\.x\/y\.css/);
});

test("createZip produces an archive Python can verify", () => {
  const files = { "index.html": "<h1>héllo ✓</h1>", "css/a.css": "body{}" };
  const dir = mkdtempSync(join(tmpdir(), "z-"));
  const f = join(dir, "t.zip");
  writeFileSync(f, createZip(files));
  const listing = execFileSync("python3", ["-c", "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(z.read('index.html').decode())+0 if False else print(z.read('index.html').decode());print(','.join(sorted(z.namelist())))", f], { encoding: "utf8" });
  assert.match(listing, /héllo ✓/);
  assert.match(listing, /css\/a\.css,index\.html/);
});

test("publishToGitHubPages creates the repo, uploads files and enables Pages", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const method = init?.method || "GET"; calls.push(method + " " + url.replace("https://api.github.com", ""));
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    if (url.endsWith("/user")) return json(200, { login: "alice" });
    if (url.endsWith("/user/repos")) return json(201, {});
    if (url.includes("/contents/") && method === "GET") return json(404, {});
    if (url.includes("/contents/")) return json(201, {});
    if (url.endsWith("/repos/alice/my-site")) return json(200, { default_branch: "main" });
    if (url.endsWith("/pages")) return json(201, {});
    return json(500, {});
  };
  const r = await publishToGitHubPages("ghp_x", "My Site", { "index.html": "<h1>x</h1>" }, fetchImpl);
  assert.equal(r.siteUrl, "https://alice.github.io/my-site/");
  assert.ok(calls.includes("PUT /repos/alice/my-site/contents/index.html"));
  assert.ok(calls.includes("POST /repos/alice/my-site/pages"));
  assert.equal(slugifyRepo("  Weird Name!! "), "weird-name");
  await assert.rejects(() => publishToGitHubPages("bad", "x", {}, async () => ({ ok: false, status: 401, json: async () => ({}) })), /rejected that token/);
  assert.match(serializeProject({ "a.html": "x" }), /=== FILE: a\.html ===/);
});
