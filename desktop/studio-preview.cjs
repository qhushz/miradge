"use strict";
// Tiny static file server for the Studio live preview. Loopback only, sandboxed to one folder, read-only.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const TYPES = { ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2" };
const HIDDEN = /(^|[\\/])(\.env.*|\.git|\.miradge-backup|node_modules)([\\/]|$)/i;

function createPreviewServer({ root }) {
  const base = path.resolve(root);
  let server = null, port = 0;
  const handler = (req, res) => {
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(String(req.headers.host || "")) || !["GET", "HEAD"].includes(req.method)) { res.writeHead(403); return res.end(); }
    let rel;
    try { rel = decodeURIComponent(String(req.url || "/").split("?")[0]); } catch { res.writeHead(400); return res.end(); }
    if (rel.includes("\0")) { res.writeHead(400); return res.end(); }
    let target = path.resolve(base, "." + path.posix.normalize("/" + rel));
    const r = path.relative(base, target);
    if (r.startsWith("..") || path.isAbsolute(r) || HIDDEN.test(r)) { res.writeHead(403); return res.end(); }
    try {
      if (fs.existsSync(target) && fs.statSync(target).isDirectory()) target = path.join(target, "index.html");
      const real = fs.realpathSync(target), realBase = fs.realpathSync(base);
      if (path.relative(realBase, real).startsWith("..")) { res.writeHead(403); return res.end(); }
      const body = fs.readFileSync(real);
      res.writeHead(200, { "content-type": TYPES[path.extname(real).toLowerCase()] || "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch {
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      res.end('<!doctype html><body style="font:15px system-ui;background:#0b0b0d;color:#bbb;display:grid;place-items:center;height:100vh;margin:0"><p>No <code>index.html</code> yet. Ask MIRADGE to build something.</p>');
    }
  };
  return {
    async start() {
      if (server) return port;
      fs.mkdirSync(base, { recursive: true });
      server = http.createServer(handler);
      await new Promise((ok, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", ok); });
      port = server.address().port; return port;
    },
    stop() { const s = server; server = null; return new Promise(ok => s ? s.close(() => ok()) : ok()); },
    url: () => (server ? "http://127.0.0.1:" + port + "/" : null)
  };
}
module.exports = { createPreviewServer };
