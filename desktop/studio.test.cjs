"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createPreviewServer } = require("./studio-preview.cjs");
const { createGithubPublisher, listFiles } = require("./github-publisher.cjs");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "studio-"));

test("preview server serves the project, blocks traversal/secrets/non-loopback hosts", async () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, "index.html"), "<h1>hi</h1>");
  fs.mkdirSync(path.join(root, "css")); fs.writeFileSync(path.join(root, "css", "a.css"), "b{}");
  fs.writeFileSync(path.join(root, ".env"), "SECRET=1");
  fs.writeFileSync(path.join(path.dirname(root), "outside-" + path.basename(root) + ".txt"), "no");
  const srv = createPreviewServer({ root });
  const port = await srv.start();
  try {
    const get = (p, headers) => fetch("http://127.0.0.1:" + port + p, { headers });
    let r = await get("/"); assert.equal(r.status, 200); assert.match(await r.text(), /<h1>hi/);
    r = await get("/css/a.css"); assert.match(r.headers.get("content-type"), /text\/css/);
    assert.equal((await get("/.env")).status, 403);
    const esc = await get("/..%2foutside-" + path.basename(root) + ".txt"); assert.ok([403, 404].includes(esc.status)); assert.ok(!(await esc.text()).includes("no"));
    assert.equal((await get("/nope.html")).status, 404);
    assert.equal((await fetch("http://127.0.0.1:" + port + "/", { method: "POST" })).status, 403);
    assert.equal(srv.url(), "http://127.0.0.1:" + port + "/");
  } finally { await srv.stop(); }
});

test("github publisher creates the repo, uploads files, enables Pages, skips secrets", async () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, "index.html"), "<p>x</p>");
  fs.mkdirSync(path.join(root, "js")); fs.writeFileSync(path.join(root, "js", "app.js"), "1");
  fs.writeFileSync(path.join(root, ".env"), "SECRET");
  fs.mkdirSync(path.join(root, "node_modules")); fs.writeFileSync(path.join(root, "node_modules", "x.js"), "no");
  assert.deepEqual(listFiles(root).sort(), ["index.html", "js/app.js"]);
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = url.replace("https://api.github.com", ""), body = init.body ? JSON.parse(init.body) : null;
    calls.push([init.method, u, body]);
    assert.equal(init.headers.authorization, "Bearer ghp_testtoken");
    if (u === "/user") return { ok: true, status: 200, json: async () => ({ login: "Khush" }) };
    if (u === "/user/repos") return { ok: true, status: 201, json: async () => ({ default_branch: "main" }) };
    if (init.method === "GET") return { ok: false, status: 404, json: async () => ({}) };
    if (init.method === "PUT") return { ok: true, status: 201, json: async () => ({}) };
    if (u.endsWith("/pages")) return { ok: true, status: 201, json: async () => ({}) };
    throw new Error("unexpected " + u);
  };
  const pub = createGithubPublisher({ fetchImpl, root });
  const out = await pub.publish({ token: "ghp_testtoken", repo: "my-site" });
  assert.deepEqual(out, { repoUrl: "https://github.com/Khush/my-site", siteUrl: "https://khush.github.io/my-site/", files: 2 });
  const puts = calls.filter(c => c[0] === "PUT");
  assert.deepEqual(puts.map(c => c[1].split("/contents/")[1]).sort(), ["index.html", "js/app.js"]);
  assert.equal(Buffer.from(puts[0][2].content, "base64").toString().length > 0, true);
  assert.ok(calls.some(c => c[1].endsWith("/pages") && c[2].source.branch === "main"));
  await assert.rejects(pub.publish({ token: "ghp_testtoken", repo: "bad name!" }), /Repository name/);
  await assert.rejects(createGithubPublisher({ fetchImpl, root: tmp() }).publish({ token: "ghp_testtoken", repo: "x" }), /empty/);
  const denied = createGithubPublisher({ fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }), root });
  await assert.rejects(denied.whoami("t"), /rejected that token/);
});
