"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { listFiles } = require("./github-publisher.cjs");

// Version history for Studio projects. Snapshots live OUTSIDE the project folder, so they are never
// zipped or published. Restoring first snapshots the current state, so a restore can itself be undone.
function createHistory({ projectRoot, historyDir, keep = 25 }) {
  const ids = () => (fs.existsSync(historyDir) ? fs.readdirSync(historyDir).filter(n => /^\d{13}-\d+$/.test(n)).sort() : []);
  let counter = 0;
  function snapshot(label) {
    const files = fs.existsSync(projectRoot) ? listFiles(projectRoot) : [];
    if (!files.length) return null;
    const id = Date.now() + "-" + (counter++ % 1000);
    const dir = path.join(historyDir, id, "files");
    for (const rel of files) {
      const dest = path.join(dir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(projectRoot, rel), dest);
    }
    fs.writeFileSync(path.join(historyDir, id, "meta.json"), JSON.stringify({ label: String(label || "").slice(0, 120), files: files.length }));
    for (const old of ids().slice(0, Math.max(0, ids().length - keep))) fs.rmSync(path.join(historyDir, old), { recursive: true, force: true });
    return id;
  }
  function list() {
    return ids().reverse().map(id => {
      let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(historyDir, id, "meta.json"), "utf8")); } catch {}
      return { id, at: Number(id.split("-")[0]), label: meta.label || "", files: meta.files || 0 };
    });
  }
  function restore(id) {
    if (!/^\d{13}-\d+$/.test(String(id))) throw new Error("Unknown version.");
    const src = path.join(historyDir, id, "files");
    if (!fs.existsSync(src)) throw new Error("That version no longer exists.");
    snapshot("Before restoring an older version");
    for (const rel of listFiles(projectRoot)) fs.rmSync(path.join(projectRoot, rel), { force: true });
    const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else { const rel = path.relative(src, full); const dest = path.join(projectRoot, rel); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(full, dest); }
    } };
    walk(src);
    return true;
  }
  return { snapshot, list, restore };
}

module.exports = { createHistory };
