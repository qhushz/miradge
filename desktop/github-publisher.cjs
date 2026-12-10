"use strict";
// Publishes the project folder to GitHub and turns on GitHub Pages, using only the REST API
// (no git install needed). The personal access token is supplied by the caller and never logged.
const fs = require("node:fs");
const path = require("node:path");

const SKIP = new Set(["node_modules", ".git", ".miradge-backup", "dist", "__pycache__", ".venv"]);
const PROTECTED = /(^|\/)(\.env(\..*)?|id_rsa.*|.*\.pem|.*\.key|.*\.pfx)$/i;
const MAX_FILES = 150, MAX_BYTES = 900_000;

function listFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(e.name) || e.isSymbolicLink()) continue;
      const full = path.join(dir, e.name), rel = path.relative(root, full).split(path.sep).join("/");
      if (e.isDirectory()) walk(full);
      else if (!PROTECTED.test(rel)) out.push(rel);
    }
  };
  walk(root);
  return out;
}

function createGithubPublisher({ fetchImpl = globalThis.fetch, root }) {
  const call = async (token, method, url, body) => {
    const res = await fetchImpl("https://api.github.com" + url, { method, headers: { authorization: "Bearer " + token, accept: "application/vnd.github+json", "content-type": "application/json", "x-github-api-version": "2022-11-28", "user-agent": "MIRADGE-Studio" }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  };
  return {
    async whoami(token) {
      const r = await call(token, "GET", "/user");
      if (!r.ok) throw new Error(r.status === 401 ? "GitHub rejected that token." : "GitHub error " + r.status + ".");
      return String(r.data.login);
    },
    async publish({ token, repo }) {
      if (!/^[A-Za-z0-9._-]{1,80}$/.test(String(repo || ""))) throw new Error("Repository name can use letters, numbers, dots, dashes and underscores.");
      const files = listFiles(root);
      if (!files.length) throw new Error("The project is empty. Build something first.");
      if (files.length > MAX_FILES) throw new Error("Too many files to publish this way (" + files.length + ").");
      const login = await this.whoami(token);
      let r = await call(token, "POST", "/user/repos", { name: repo, description: "Built with MIRADGE Studio", auto_init: true, private: false });
      if (!r.ok && r.status !== 422) throw new Error("Could not create the repository (GitHub " + r.status + ").");
      const branch = r.ok ? (r.data.default_branch || "main") : ((await call(token, "GET", "/repos/" + login + "/" + repo)).data.default_branch || "main");
      for (const rel of files) {
        const buf = fs.readFileSync(path.join(root, rel));
        if (buf.length > MAX_BYTES) throw new Error(rel + " is too large to publish this way.");
        const url = "/repos/" + login + "/" + repo + "/contents/" + rel.split("/").map(encodeURIComponent).join("/");
        const existing = await call(token, "GET", url + "?ref=" + encodeURIComponent(branch));
        const put = await call(token, "PUT", url, { message: "Update " + rel + " from MIRADGE Studio", content: buf.toString("base64"), branch, ...(existing.ok && existing.data.sha ? { sha: existing.data.sha } : {}) });
        if (!put.ok) throw new Error("Could not upload " + rel + " (GitHub " + put.status + ").");
      }
      const pages = await call(token, "POST", "/repos/" + login + "/" + repo + "/pages", { source: { branch, path: "/" } });
      if (!pages.ok && pages.status !== 409 && pages.status !== 422) throw new Error("Files uploaded, but GitHub Pages could not be turned on (GitHub " + pages.status + ").");
      return { repoUrl: "https://github.com/" + login + "/" + repo, siteUrl: "https://" + login.toLowerCase() + ".github.io/" + repo + "/", files: files.length };
    }
  };
}
module.exports = { createGithubPublisher, listFiles };
