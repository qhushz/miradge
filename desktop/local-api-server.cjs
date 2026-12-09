"use strict";
// Local OpenAI-compatible endpoint so VS Code (Continue extension) can use the offline model.
// Loopback only, bearer-token protected, browser origins rejected (blocks DNS-rebinding / web pages).
const http = require("node:http");
const crypto = require("node:crypto");

function toPrompt(messages) {
  return messages.map(m => (m.role === "system" ? "SYSTEM: " : m.role === "assistant" ? "ASSISTANT: " : "USER: ") +
    (typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map(p => p?.text || "").join("") : "")).join("\n") + "\nASSISTANT:";
}

function createLocalApiServer({ getGenerate, token = crypto.randomBytes(24).toString("hex"), modelName = "miradge-local", maxBody = 1_000_000 }) {
  let server = null, port = 0;
  const sendJson = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };

  const handler = async (req, res) => {
    const host = String(req.headers.host || "");
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || req.headers.origin) return sendJson(res, 403, { error: "forbidden" });
    if (req.headers.authorization !== "Bearer " + token) return sendJson(res, 401, { error: "invalid token" });
    const url = String(req.url || "").split("?")[0];
    if (req.method === "GET" && url === "/v1/models") return sendJson(res, 200, { object: "list", data: [{ id: modelName, object: "model" }] });
    if (req.method !== "POST" || url !== "/v1/chat/completions") return sendJson(res, 404, { error: "not found" });
    let raw = "";
    for await (const chunk of req) { raw += chunk; if (raw.length > maxBody) return sendJson(res, 413, { error: "too large" }); }
    let body;
    try { body = JSON.parse(raw); } catch { return sendJson(res, 400, { error: "invalid json" }); }
    if (!Array.isArray(body.messages) || !body.messages.length) return sendJson(res, 400, { error: "messages required" });
    const controller = new AbortController();
    res.on("close", () => { if (!res.writableEnded) controller.abort(); });
    try {
      const generate = await getGenerate();
      const text = String(await generate(toPrompt(body.messages), { signal: controller.signal }));
      const id = "chatcmpl-" + crypto.randomBytes(6).toString("hex"), created = Math.floor(Date.now() / 1000);
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        res.write("data: " + JSON.stringify({ id, object: "chat.completion.chunk", created, model: modelName, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] }) + "\n\n");
        res.write("data: " + JSON.stringify({ id, object: "chat.completion.chunk", created, model: modelName, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + "\n\ndata: [DONE]\n\n");
        return res.end();
      }
      sendJson(res, 200, { id, object: "chat.completion", created, model: modelName, choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }] });
    } catch (error) { if (!res.headersSent) sendJson(res, 500, { error: String(error?.message || error).slice(0, 200) }); else res.end(); }
  };

  return {
    token,
    async start(preferredPort = 11435) {
      if (server) return port;
      server = http.createServer((req, res) => { handler(req, res).catch(() => { try { res.end(); } catch {} }); });
      await new Promise((resolve, reject) => { server.once("error", reject); server.listen(preferredPort, "127.0.0.1", resolve); });
      port = server.address().port;
      return port;
    },
    stop() { const s = server; server = null; return new Promise(r => s ? s.close(() => r()) : r()); },
    info: () => ({ running: Boolean(server), baseUrl: server ? "http://127.0.0.1:" + port + "/v1" : null, apiKey: token, model: modelName })
  };
}

module.exports = { createLocalApiServer, toPrompt };
