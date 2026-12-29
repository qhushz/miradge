"use strict";
// Phone <-> PC file send. Receives files the phone sent (polls the cloud every 10 s) and sends files to the phone.
// Files travel through a private cloud bucket and are deleted once this PC confirms receipt.
const fs = require("node:fs");
const path = require("node:path");

const MAX_BYTES = 25 * 1024 * 1024;
const BLOCKED = /\.(exe|msi|bat|cmd|ps1|vbs|js|jse|scr|com|pif|lnk|dll|apk|jar|sh)$/i;

function safeFileName(name) {
  const base = String(name || "").split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]/g, "").replace(/^\.+/, "").trim().slice(0, 120);
  return base || "file";
}

function uniquePath(dir, name) {
  const ext = path.extname(name);
  const stem = path.basename(name, ext);
  let candidate = path.join(dir, name);
  for (let n = 1; fs.existsSync(candidate) && n < 500; n += 1) candidate = path.join(dir, `${stem} (${n})${ext}`);
  return candidate;
}

function createFileTransfer({ getToken, baseUrl, downloadDir, onReceived, fetchImpl = (...a) => fetch(...a), pollMs = 10000 }) {
  let timer = null;
  let busy = false;
  const api = async (method, query, body) => {
    const token = getToken();
    if (!token) throw new Error("Sign in to MIRADGE on this PC first.");
    const res = await fetchImpl(baseUrl + "/api/agent/transfer" + (query || ""), {
      method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "Transfer failed (" + res.status + ").");
    return json;
  };

  async function receiveOnce() {
    if (busy || !getToken()) return [];
    busy = true;
    const saved = [];
    try {
      const { files = [] } = await api("GET");
      for (const file of files) {
        if (!file.downloadUrl || !/^https:\/\//.test(file.downloadUrl) || file.size > MAX_BYTES) continue;
        const name = safeFileName(file.name);
        if (BLOCKED.test(name)) { await api("DELETE", "?id=" + encodeURIComponent(file.id)).catch(() => {}); continue; }
        const res = await fetchImpl(file.downloadUrl);
        if (!res.ok) continue;
        const buffer = Buffer.from(await res.arrayBuffer());
        if (buffer.length > MAX_BYTES) continue;
        fs.mkdirSync(downloadDir, { recursive: true });
        const target = uniquePath(downloadDir, name);
        fs.writeFileSync(target, buffer, { flag: "wx" });
        await api("DELETE", "?id=" + encodeURIComponent(file.id)).catch(() => {});
        saved.push(target);
        if (onReceived) onReceived(target, name);
      }
    } finally { busy = false; }
    return saved;
  }

  /** Send one local file to the user's online phone. */
  async function sendToPhone(filePath) {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) throw new Error("Pick a file, not a folder.");
    if (stat.size < 1 || stat.size > MAX_BYTES) throw new Error("Files up to 25 MB can be sent.");
    const name = safeFileName(path.basename(filePath));
    if (BLOCKED.test(name)) throw new Error("Programs and scripts cannot be sent.");
    const token = getToken();
    if (!token) throw new Error("Sign in to MIRADGE on this PC first.");
    const devicesRes = await fetchImpl(baseUrl + "/api/agent/fabric", { headers: { Authorization: "Bearer " + token } });
    const { devices = [] } = await devicesRes.json().catch(() => ({}));
    const phones = devices.filter((d) => d.platform === "android" && d.online && !d.revoked_at);
    if (phones.length === 0) throw new Error("No phone is online. Open MIRADGE on the phone first.");
    const started = await api("POST", "", { toDeviceId: phones[0].id, name, size: stat.size, mime: "application/octet-stream" });
    const up = await fetchImpl(started.uploadUrl, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: fs.readFileSync(filePath) });
    if (!up.ok) throw new Error("Upload failed (" + up.status + ").");
    await api("PUT", "", { id: started.id });
    return { name, to: phones[0].name || "your phone" };
  }

  return {
    receiveOnce, sendToPhone,
    start() { if (!timer) { timer = setInterval(() => { receiveOnce().catch(() => {}); }, pollMs); if (timer.unref) timer.unref(); } },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}

module.exports = { createFileTransfer, safeFileName, uniquePath };
