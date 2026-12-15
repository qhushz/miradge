"use strict";
// Loopback bridge between the desktop app and the MIRADGE Chrome extension.
// The extension long-polls for commands and posts results back; the app never opens a port to the internet.
// Only requests that come from the extension itself (chrome-extension:// origin, or no origin with
// sec-fetch-site: none) and carry the x-miradge-ext header are served, so a web page cannot read queued
// commands or inject results.
const http = require("node:http");
const crypto = require("node:crypto");

const EXT_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
const HOST = /^(127\.0\.0\.1|localhost)(:\d+)?$/;
const POLL_MS = 25000;
const CONNECTED_MS = 40000;
const DEFAULT_PORT = 11436;

function createBrowserBridge({ pollMs = POLL_MS, now = () => Date.now() } = {}) {
  let server = null, port = 0, lastSeen = 0;
  const queue = [];            // commands waiting for the extension
  const waiters = [];          // pending polls: { res, timer }
  const pending = new Map();   // id -> { resolve, reject, timer }

  const cors = (req) => {
    const origin = String(req.headers.origin || "");
    return EXT_ORIGIN.test(origin) ? { "access-control-allow-origin": origin, "access-control-allow-headers": "content-type, x-miradge-ext", "access-control-allow-methods": "GET, POST, OPTIONS", vary: "Origin" } : {};
  };
  const send = (req, res, code, body) => {
    const headers = { ...cors(req), "cache-control": "no-store" };
    if (body === undefined) { res.writeHead(code, headers); return res.end(); }
    res.writeHead(code, { ...headers, "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  function flush() {
    while (queue.length && waiters.length) {
      const waiter = waiters.shift();
      clearTimeout(waiter.timer);
      const command = queue.shift();
      send(waiter.req, waiter.res, 200, command);
    }
  }

  const handler = async (req, res) => {
    const origin = String(req.headers.origin || "");
    // Extension requests either carry a chrome-extension:// Origin (POST) or none at all with
    // sec-fetch-site: none (GET). A web page always sends sec-fetch-site: cross-site/same-site and a custom
    // header would need a preflight, which is refused below, so pages cannot pose as the extension.
    const fromExtension = EXT_ORIGIN.test(origin) || (origin === "" && req.headers["sec-fetch-site"] === "none");
    const hasMarker = req.headers["x-miradge-ext"] === "1";
    if (!HOST.test(String(req.headers.host || "")) || !fromExtension || (!hasMarker && req.method !== "OPTIONS")) {
      return send(req, res, 403, { error: "forbidden" });
    }
    if (req.method === "OPTIONS") return send(req, res, 204);
    const url = String(req.url || "").split("?")[0];
    lastSeen = now();
    if (req.method === "GET" && url === "/ext/ping") return send(req, res, 200, { app: "miradge", v: 1 });
    if (req.method === "GET" && url === "/ext/poll") {
      if (queue.length) return send(req, res, 200, queue.shift());
      const waiter = { req, res, timer: null };
      waiter.timer = setTimeout(() => { const i = waiters.indexOf(waiter); if (i >= 0) waiters.splice(i, 1); send(req, res, 204); }, pollMs);
      res.on("close", () => { clearTimeout(waiter.timer); const i = waiters.indexOf(waiter); if (i >= 0) waiters.splice(i, 1); });
      waiters.push(waiter);
      return undefined;
    }
    if (req.method === "POST" && url === "/ext/result") {
      let raw = "";
      for await (const chunk of req) { raw += chunk; if (raw.length > 2_000_000) return send(req, res, 413, { error: "too large" }); }
      let body;
      try { body = JSON.parse(raw); } catch { return send(req, res, 400, { error: "invalid json" }); }
      const entry = pending.get(String(body?.id));
      if (entry) {
        pending.delete(String(body.id));
        clearTimeout(entry.timer);
        if (body.ok === true) entry.resolve(body.data); else entry.reject(new Error(String(body.error || "The browser action failed.").slice(0, 300)));
      }
      return send(req, res, 200, { ok: true });
    }
    return send(req, res, 404, { error: "not found" });
  };

  const isConnected = () => now() - lastSeen < CONNECTED_MS;

  return {
    async start(preferredPort = DEFAULT_PORT) {
      if (server) return port;
      for (let offset = 0; offset < 6; offset += 1) {
        const candidate = preferredPort + offset;
        const s = http.createServer((req, res) => { handler(req, res).catch(() => { try { res.end(); } catch {} }); });
        try {
          await new Promise((resolve, reject) => { s.once("error", reject); s.listen(candidate, "127.0.0.1", resolve); });
          server = s; port = s.address().port; return port;
        } catch (error) { try { s.close(); } catch {} if (error?.code !== "EADDRINUSE" || offset === 5) throw error; }
      }
      return port;
    },
    stop() {
      const s = server; server = null;
      for (const w of waiters.splice(0)) { clearTimeout(w.timer); try { w.res.end(); } catch {} }
      for (const [id, entry] of pending) { clearTimeout(entry.timer); entry.reject(new Error("The browser bridge stopped.")); pending.delete(id); }
      return new Promise(resolve => (s ? s.close(() => resolve()) : resolve()));
    },
    status: () => ({ running: Boolean(server), port, connected: isConnected() }),
    isConnected,
    // Sends one command to the extension and resolves with its result.
    call(cmd, args = {}, { timeoutMs = 30000, signal } = {}) {
      if (!server) return Promise.reject(new Error("The browser bridge is not running."));
      if (!isConnected()) return Promise.reject(new Error("The MIRADGE Chrome extension is not connected. Install or update it from miradge.in/agent and keep Chrome open."));
      return new Promise((resolve, reject) => {
        const id = crypto.randomBytes(8).toString("hex");
        const timer = setTimeout(() => { pending.delete(id); reject(new Error("Chrome did not answer in time.")); }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        if (signal) signal.addEventListener("abort", () => { if (pending.delete(id)) { clearTimeout(timer); reject(new Error("Cancelled.")); } }, { once: true });
        queue.push({ id, cmd, args });
        flush();
      });
    }
  };
}

module.exports = { createBrowserBridge, EXT_ORIGIN, DEFAULT_PORT };
