"use strict";
const fs = require("node:fs");
const path = require("node:path");
// Lets the PC brain hand a job to the user's phone through the MIRADGE cloud (the phone polls for it).
const RISK = Object.freeze({ READ: "read", WRITE: "write", BLOCKED: "blocked" });


const SEARCH_ROOTS = ["Desktop", "Documents", "Downloads", "Pictures", "Videos", "Music"];
const BLOCKED_DIRS = /(^|[\\/])(\.ssh|\.aws|\.gnupg|\.config|appdata|\.git|node_modules|windows|program files)([\\/]|$)/i;
const BLOCKED_FILES = /(\.(env|pem|key|ppk|kdbx|wallet|exe|msi|bat|cmd|ps1|vbs|js|jse|scr|com|pif|lnk|dll|apk|jar|sh)$|^id_rsa|passwords?\.|credentials)/i;

/** A path inside the user's home, or a bare name found in their usual folders (newest match). Never system or secret folders. */
function resolveSendTarget(input, homeDir) {
  const raw = String(input || "").trim().replace(/^["']|["']$/g, "");
  if (!raw) throw new Error("say which file or folder to send.");
  let target;
  if (path.isAbsolute(raw) || /^~[\\/]/.test(raw)) {
    target = path.resolve(raw.startsWith("~") ? path.join(homeDir, raw.slice(2)) : raw);
  } else {
    const wanted = raw.toLowerCase();
    let best = null;
    const walk = (dir, depth) => {
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.name.startsWith(".")) continue;
        const full = path.join(dir, e.name);
        if (e.name.toLowerCase().includes(wanted)) {
          try { const m = fs.statSync(full).mtimeMs; if (!best || m > best.m) best = { full, m }; } catch {}
        }
        if (e.isDirectory() && depth < 2) walk(full, depth + 1);
      }
    };
    for (const r of SEARCH_ROOTS) walk(path.join(homeDir, r), 0);
    if (!best) throw new Error("I could not find \"" + raw + "\" in Desktop, Documents, Downloads, Pictures, Videos or Music.");
    target = best.full;
  }
  const rel = path.relative(homeDir, target);
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("I only send files from inside your user folder.");
  if (BLOCKED_DIRS.test(rel)) throw new Error("That location is private to the system, so I will not send from it.");
  return target;
}

function filesToSend(target) {
  const st = fs.statSync(target);
  if (st.isFile()) return [target];
  return fs.readdirSync(target, { withFileTypes: true })
    .filter(e => e.isFile() && !e.name.startsWith(".") && !BLOCKED_FILES.test(e.name))
    .map(e => path.join(target, e.name))
    .filter(f => { try { const z = fs.statSync(f).size; return z > 0 && z <= 25 * 1024 * 1024; } catch { return false; } })
    .slice(0, 5);
}

function createPhoneTools({ getToken, baseUrl, getFileTransfer = () => null, homeDir = require("node:os").homedir(), fetchImpl = (...a) => fetch(...a), sleep = (ms) => new Promise(r => setTimeout(r, ms)), waitMs = 180000, pollMs = 3000 }) {
  const call = async (method, path, body) => {
    const token = getToken();
    if (!token) throw new Error("sign in to MIRADGE on this PC first.");
    const res = await fetchImpl(baseUrl + path, { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "request failed (" + res.status + ")");
    return json;
  };
  return {
    phone_send_file: {
      risk: RISK.WRITE,
      description: "Send a file (or the files directly inside a folder, up to 5) from this PC to the user's own phone. Give a full path or just a name; names are searched in Desktop, Documents, Downloads, Pictures, Videos and Music. Max 25 MB per file; programs and scripts are refused.",
      parameters: { type: "object", properties: { path: { type: "string", maxLength: 400 } }, required: ["path"], additionalProperties: false },
      validate: (a) => {
        const target = resolveSendTarget(a.path, homeDir);
        const list = filesToSend(target);
        if (list.length === 0) throw new Error("there is nothing sendable there (files up to 25 MB; programs and secrets are skipped).");
        return { path: target };
      },
      async execute({ path: target }) {
        const transfer = getFileTransfer();
        if (!transfer) throw new Error("file send is not ready yet.");
        const sent = [];
        for (const file of filesToSend(target)) sent.push((await transfer.sendToPhone(file)).name);
        return "Sent to your phone: " + sent.join(", ") + ". It lands in Downloads/MIRADGE.";
      }
    },
    phone_do: {
      risk: RISK.WRITE,
      description: "Send a task to the user's own phone (the MIRADGE Android app does it on screen) and wait for the result. Use for things only the phone can do: phone apps, calls, reminders, food orders. The phone must be on with MIRADGE phone control enabled.",
      parameters: { type: "object", properties: { goal: { type: "string", maxLength: 600 } }, required: ["goal"], additionalProperties: false },
      validate: (a) => {
        const goal = typeof a.goal === "string" ? a.goal.trim().slice(0, 600) : "";
        if (!goal) throw new Error("say what the phone should do.");
        return { goal };
      },
      async execute({ goal }) {
        const { devices = [] } = await call("GET", "/api/agent/fabric");
        const phones = devices.filter(d => d.platform === "android" && d.online);
        if (phones.length === 0) return "No phone is online. Open MIRADGE on the phone and turn phone control on.";
        if (phones.length > 1) return "More than one phone is online (" + phones.map(p => p.name).join(", ") + "). Ask which one to use.";
        const created = await call("POST", "/api/agent/fabric", { targetDeviceId: phones[0].id, goal, title: ("Phone: " + goal).slice(0, 200) });
        const id = created.task && created.task.id;
        if (!id) throw new Error("could not send the task to the phone.");
        const until = Date.now() + waitMs;
        while (Date.now() < until) {
          await sleep(pollMs);
          const { task: t } = await call("GET", "/api/agent/fabric?taskId=" + id);
          if (!t) continue;
          if (t.status === "completed") return "Phone finished: " + ((t.result && (t.result.summary || t.result.message)) || "done.");
          if (t.status === "failed" || t.status === "cancelled") return "The phone could not finish: " + (t.error || (t.result && (t.result.summary || t.result.message)) || t.status);
        }
        return "Sent to the phone, but it has not answered yet. Make sure the phone is on, online and MIRADGE phone control is running.";
      }
    }
  };
}

module.exports = { createPhoneTools, resolveSendTarget, filesToSend };
