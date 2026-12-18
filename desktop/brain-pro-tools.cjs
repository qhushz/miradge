"use strict";
// "Vibe coding" and vision tools for the agent brain.
//  - Project tools work only inside the MIRADGE Projects workspace (path sandbox, backups, size caps).
//  - project_run launches ONE allow-listed program without a shell, with a timeout and capped output.
//  - describe_screen sends a screenshot to the user's own vision-capable provider, only after approval.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { RISK } = require("./agent-brain.cjs");
const { PROVIDERS } = require("./brain-llm.cjs");

const MAX_FILE = 60_000, MAX_OUT = 12_000, SKIP_DIRS = new Set(["node_modules", ".git", ".miradge-backup", "__pycache__", ".venv", "dist"]);
const PROTECTED = /(^|[\\/])(\.env(\..*)?|id_rsa.*|.*\.pem|.*\.key|.*\.pfx|\.git([\\/].*)?|\.miradge-backup([\\/].*)?)$/i;
const str = (max, min = 1) => ({ type: "string", minLength: min, maxLength: max });
const inside = (root, target) => { const r = path.relative(root, target); return r === "" || (!r.startsWith(".." + path.sep) && r !== ".." && !path.isAbsolute(r)); };

function createProjectTools({ root, spawnImpl = spawn, platform = process.platform }) {
  const base = path.resolve(root);
  const resolve = (rel, { mustExist = false } = {}) => {
    const clean = String(rel ?? "").trim().replace(/\\/g, "/");
    if (!clean || clean.length > 240 || /[\0<>|?*"]/.test(clean)) throw new Error("path is not valid.");
    const target = path.resolve(base, clean);
    if (!inside(base, target)) throw new Error("path must stay inside the project workspace.");
    if (PROTECTED.test(path.relative(base, target))) throw new Error("that file is protected (secrets, keys or git data).");
    fs.mkdirSync(base, { recursive: true });
    const realBase = fs.realpathSync(base);
    let probe = target;
    while (!fs.existsSync(probe) && probe !== base) probe = path.dirname(probe);
    if (!inside(realBase, fs.realpathSync(probe))) throw new Error("path resolves outside the workspace.");
    if (mustExist && !fs.existsSync(target)) throw new Error("file not found: " + clean);
    return target;
  };
  const backup = (target) => {
    if (!fs.existsSync(target)) return;
    const dir = path.join(base, ".miradge-backup");
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(target, path.join(dir, Date.now() + "-" + path.relative(base, target).replace(/[\\/]/g, "__")));
  };
  const walk = (dir, depth, out) => {
    if (out.length >= 300) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name), rel = path.relative(base, full).replace(/\\/g, "/");
      if (entry.isDirectory()) { out.push(rel + "/"); if (depth < 4) walk(full, depth + 1, out); }
      else if (!PROTECTED.test(rel)) out.push(rel);
      if (out.length >= 300) return;
    }
  };
  const textOf = (target) => { const st = fs.statSync(target); if (!st.isFile()) throw new Error("not a file."); if (st.size > MAX_FILE * 4) throw new Error("file is too large to read."); return fs.readFileSync(target, "utf8"); };

  const ALLOWED = {
    python: { sub: null }, py: { sub: null }, python3: { sub: null }, node: { sub: null }, pytest: { sub: null },
    npm: { sub: new Set(["run", "test", "install", "init", "ci"]) },
    pip: { sub: new Set(["install", "list", "freeze"]) },
    git: { sub: new Set(["status", "diff", "log", "add", "commit", "init", "branch"]) }
  };
  const SAFE_ARG = /^[\w@./:=+,%\\-]{1,200}$/;
  const parseCommand = (args) => {
    const program = String(args.program || "").toLowerCase();
    const rule = ALLOWED[program];
    if (!rule) throw new Error("program must be one of: " + Object.keys(ALLOWED).join(", ") + ".");
    const list = Array.isArray(args.args) ? args.args.map(String) : [];
    if (list.length > 12) throw new Error("too many arguments.");
    for (const a of list) if (!(SAFE_ARG.test(a) || (program === "git" && list[0] === "commit" && list.includes("-m") && a.length <= 200 && !/[\r\n\0]/.test(a)))) throw new Error("argument not allowed: " + a.slice(0, 40));
    if (rule.sub && !rule.sub.has(list[0])) throw new Error(program + " subcommand must be one of: " + [...rule.sub].join(", ") + ".");
    if (["python", "py", "python3", "node"].includes(program) && /^-(c|e|-eval|-print|p)$/.test(list[0] || "")) throw new Error("run a project file instead of inline code.");
    if (["python", "py", "python3", "node", "pytest"].includes(program) && list[0] && !list[0].startsWith("-") && program !== "pytest") resolve(list[0], { mustExist: true });
    return { program, list };
  };
  const tool = (risk, description, properties, required, execute, validate) => ({ risk, description, parameters: { type: "object", properties, required, additionalProperties: false }, validate, execute: async (a) => execute(a) });

  return {
    project_tree: tool(RISK.READ, "List files in the project workspace (up to 300 entries, 4 levels).", {}, [], () => { const out = []; fs.mkdirSync(base, { recursive: true }); walk(base, 0, out); return out.length ? out.join("\n") : "(the project workspace is empty)"; }),
    project_read: tool(RISK.READ, "Read a text file in the project workspace, optionally a line range.",
      { path: str(240), start_line: { type: "integer", minimum: 1 }, end_line: { type: "integer", minimum: 1 } }, ["path"],
      (a) => { const lines = textOf(resolve(a.path, { mustExist: true })).split(/\r?\n/); const s = Math.max(1, a.start_line | 0 || 1), e = Math.min(lines.length, a.end_line | 0 || lines.length); return lines.slice(s - 1, e).map((l, i) => (s + i) + ": " + l).join("\n").slice(0, MAX_FILE); }),
    project_search: tool(RISK.READ, "Search text across project files (case-insensitive, max 50 hits).", { query: str(120) }, ["query"], (a) => {
      const q = String(a.query).toLowerCase(), files = []; walk(base, 0, files); const hits = [];
      for (const rel of files.filter(f => !f.endsWith("/"))) { let t; try { t = textOf(path.join(base, rel)); } catch { continue; } t.split(/\r?\n/).forEach((l, i) => { if (hits.length < 50 && l.toLowerCase().includes(q)) hits.push(rel + ":" + (i + 1) + ": " + l.trim().slice(0, 160)); }); }
      return hits.length ? hits.join("\n") : "No matches."; }),
    project_write: tool(RISK.WRITE, "Create or overwrite a file in the project workspace (max 60,000 characters; the old version is backed up).",
      { path: str(240), content: { type: "string", maxLength: MAX_FILE } }, ["path", "content"],
      (a) => { if (typeof a.content !== "string" || a.content.length > MAX_FILE) throw new Error("content must be text up to " + MAX_FILE + " characters."); const t = resolve(a.path); backup(t); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.writeFileSync(t, a.content); return "Wrote " + path.relative(base, t).replace(/\\/g, "/") + " (" + a.content.length + " characters)."; },
      (a) => { resolve(a.path); if (typeof a.content !== "string" || a.content.length > MAX_FILE) throw new Error("content must be text up to " + MAX_FILE + " characters."); return a; }),
    project_edit: tool(RISK.WRITE, "Replace one exact, unique snippet in a project file (backed up).",
      { path: str(240), find: str(4000), replace: { type: "string", maxLength: 8000 } }, ["path", "find", "replace"],
      (a) => { const t = resolve(a.path, { mustExist: true }), text = textOf(t), first = text.indexOf(a.find); if (first < 0) throw new Error("the text to replace was not found."); if (text.indexOf(a.find, first + 1) >= 0) throw new Error("the text to replace appears more than once; include more context."); backup(t); fs.writeFileSync(t, text.slice(0, first) + String(a.replace) + text.slice(first + a.find.length)); return "Edited " + path.relative(base, t).replace(/\\/g, "/") + "."; },
      (a) => { resolve(a.path, { mustExist: true }); if (typeof a.find !== "string" || !a.find || typeof a.replace !== "string") throw new Error("find and replace must be text."); return a; }),
    project_run: tool(RISK.WRITE, "Run ONE allow-listed program in the project workspace (python, node, pytest, npm run/test/install, pip install, git status/diff/log/add/commit). No shell, 60 second limit.",
      { program: { type: "string", enum: Object.keys(ALLOWED) }, args: { type: "array", items: { type: "string", maxLength: 200 }, maxItems: 12 } }, ["program"],
      (a) => new Promise((resolveRun, rejectRun) => {
        const { program, list } = parseCommand(a); fs.mkdirSync(base, { recursive: true });
        const win = platform === "win32", exe = win && program === "npm" ? "npm.cmd" : program;
        const child = spawnImpl(exe, list, { cwd: base, shell: win && program === "npm", windowsHide: true, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TEMP: process.env.TEMP } });
        let out = ""; const add = (d) => { if (out.length < MAX_OUT) out += d; };
        child.stdout?.on("data", add); child.stderr?.on("data", add);
        const timer = setTimeout(() => { try { child.kill(); } catch {} out += "\n[stopped after 60 seconds]"; }, 60_000);
        child.on("error", (e) => { clearTimeout(timer); rejectRun(new Error("could not start " + program + ": " + e.message)); });
        child.on("close", (code) => { clearTimeout(timer); const text = out.slice(0, MAX_OUT) || "(no output)"; code === 0 ? resolveRun("exit 0\n" + text) : rejectRun(new Error("exit " + code + "\n" + text)); });
      }),
      (a) => { parseCommand(a); return a; })
  };
}

async function visionAsk({ cfg, shot, prompt, fetchImpl }) {
  const p = PROVIDERS[cfg.provider];
  if (cfg.provider === "groq") throw new Error("Groq's default model cannot see images; use OpenAI, OpenRouter or Anthropic for screen vision.");
  const m = /^data:(image\/(?:png|jpeg));base64,(.+)$/s.exec(String(shot || ""));
  if (!m) throw new Error("the screenshot could not be captured.");
  let res;
  if (p.kind === "anthropic") res = await fetchImpl(p.baseUrl + "/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: cfg.model || p.model, max_tokens: 500, messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } }, { type: "text", text: prompt }] }] }) });
  else res = await fetchImpl(p.baseUrl + "/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + cfg.apiKey }, body: JSON.stringify({ model: cfg.model || p.model, max_tokens: 500, messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: shot } }] }] }) });
  if (!res.ok) throw new Error("the vision request failed (HTTP " + res.status + ").");
  const data = await res.json();
  return String(p.kind === "anthropic" ? (data.content || []).map(b => b.text || "").join("") : data.choices?.[0]?.message?.content || "");
}

function imageSize(dataUrl) { // PNG header: width/height at bytes 16..24
  const buf = Buffer.from(String(dataUrl).split(",")[1] || "", "base64");
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  return null;
}

function createVisionTool({ captureScreen, getConfig, isOnline, fetchImpl = globalThis.fetch, getScreenSize, click }) {
  const need = async () => {
    const cfg = await Promise.resolve(getConfig());
    if (!cfg?.apiKey) throw new Error("Seeing the screen needs an online API key (add one in settings).");
    if (isOnline && !(await Promise.resolve(isOnline()))) throw new Error("Seeing the screen needs internet.");
    return cfg;
  };
  const tools = { describe_screen: {
    risk: RISK.WRITE,
    description: "Look at the user's screen and answer a question about it. Sends one screenshot to the user's own online AI provider (needs their approval and an API key).",
    parameters: { type: "object", properties: { question: str(300) }, required: ["question"], additionalProperties: false },
    validate: (a) => { if (typeof a.question !== "string" || !a.question.trim()) throw new Error("question is required."); return { question: a.question.trim().slice(0, 300) }; },
    async execute(a) {
      const cfg = await need();
      const text = await visionAsk({ cfg, shot: await captureScreen(), fetchImpl, prompt: "Describe what is relevant on this screen to answer: " + a.question + " Do not read out passwords, codes or card numbers." });
      return (text || "I couldn't make out anything useful on the screen.").slice(0, 3000);
    }
  } };
  if (click) tools.click_element = {
    risk: RISK.WRITE,
    description: "Find a visible button, link, field or icon on the screen by description and click it with the mouse (uses the user's vision-capable AI key).",
    parameters: { type: "object", properties: { description: str(200), double: { type: "boolean" } }, required: ["description"], additionalProperties: false },
    validate: (a) => { if (typeof a.description !== "string" || !a.description.trim()) throw new Error("description is required."); return { description: a.description.trim().slice(0, 200), double: a.double === true }; },
    async execute(a) {
      const cfg = await need();
      const shot = await captureScreen(), size = imageSize(shot);
      const raw = await visionAsk({ cfg, shot, fetchImpl, prompt: 'Find this on the screenshot: "' + a.description + '". Reply with ONLY JSON like {"found":true,"x":123,"y":456} using pixel coordinates of the CENTER of the target in this image' + (size ? " (image is " + size.w + "x" + size.h + ")" : "") + ', or {"found":false}.' });
      const m = raw.match(/\{[^{}]*\}/); let r; try { r = m ? JSON.parse(m[0]) : null; } catch { r = null; }
      if (!r || r.found !== true || !Number.isFinite(r.x) || !Number.isFinite(r.y)) throw new Error("I couldn't find \"" + a.description + "\" on the screen.");
      const screen = (getScreenSize && getScreenSize()) || size;
      const sx = size && screen ? screen.w / size.w : 1, sy = size && screen ? screen.h / size.h : 1;
      const x = Math.round(Math.min(Math.max(r.x, 0), (size?.w ?? 20000)) * sx), y = Math.round(Math.min(Math.max(r.y, 0), (size?.h ?? 20000)) * sy);
      await click(x, y, a.double);
      return "Clicked " + a.description + " at " + x + "," + y + ".";
    }
  };
  return tools;
}

function hasCommand(name, platform = process.platform) {
  try { return require("node:child_process").spawnSync(platform === "win32" ? "where" : "which", [name], { stdio: "ignore", windowsHide: true }).status === 0; } catch { return false; }
}

function createDevTools({ root, spawnImpl = spawn, platform = process.platform, commandExists = (n) => hasCommand(n, platform) }) {
  const dir = path.resolve(root);
  const launch = (exe, args, opts) => new Promise((ok, fail) => { const c = spawnImpl(exe, args, { detached: true, stdio: "ignore", windowsHide: false, ...opts }); c.on?.("error", e => fail(new Error("could not start " + exe + ": " + e.message))); c.unref?.(); setImmediate(ok); });
  const sub = (rel) => { const t = path.resolve(dir, String(rel || ".").replace(/\\/g, "/")); if (!inside(dir, t) || PROTECTED.test(path.relative(dir, t))) throw new Error("folder must stay inside the project workspace."); if (/[\0"'`$&|<>;^%]/.test(t)) throw new Error("folder name has unsupported characters."); return t; };
  const tool = (description, properties, run) => ({ risk: RISK.WRITE, description, parameters: { type: "object", properties, required: [], additionalProperties: false }, validate: (a) => { sub(a.folder); return a; }, execute: async (a) => run(sub(a.folder)) });
  return {
    open_in_vscode: tool("Open the project workspace (or a folder inside it) in Visual Studio Code.", { folder: str(200) }, async (t) => { fs.mkdirSync(t, { recursive: true }); await launch(platform === "win32" ? "code.cmd" : "code", [t], { shell: platform === "win32" }); return "Opened " + t + " in VS Code."; }),
    start_coding_agent: {
      risk: RISK.WRITE,
      description: "Open a visible terminal in the project workspace and start an installed coding agent there (Codex or Claude Code), optionally with a task for it. The user watches and controls it in that window.",
      parameters: { type: "object", properties: { agent: { type: "string", enum: ["codex", "claude"] }, task: str(1500), folder: str(200) }, required: ["agent"], additionalProperties: false },
      validate: (a) => { if (!["codex", "claude"].includes(a.agent)) throw new Error("agent must be codex or claude."); sub(a.folder); return { agent: a.agent, task: typeof a.task === "string" ? a.task.trim().slice(0, 1500) : "", folder: a.folder }; },
      async execute(a) {
        const t = sub(a.folder);
        if (platform !== "win32") throw new Error("starting a coding agent from here is available on Windows.");
        if (!commandExists(a.agent)) throw new Error(a.agent === "codex" ? "Codex is not installed on this PC (npm i -g @openai/codex)." : "Claude Code is not installed on this PC (npm i -g @anthropic-ai/claude-code).");
        fs.mkdirSync(t, { recursive: true });
        // The task goes through a file, never through the command line, so its words cannot change the command.
        let first = "";
        if (a.task) { fs.writeFileSync(path.join(t, "MIRADGE-TASK.md"), "# Task from MIRADGE\n\n" + a.task + "\n"); first = ' "Read MIRADGE-TASK.md in this folder and do what it says."'; }
        await launch("cmd.exe", ["/c", "start", "", "powershell.exe", "-NoExit", "-Command", "Set-Location -LiteralPath '" + t + "'; " + a.agent + first], {});
        return "Started " + (a.agent === "codex" ? "Codex" : "Claude Code") + " in " + t + (a.task ? " with your task (saved as MIRADGE-TASK.md)." : ".");
      }
    },
    open_terminal: tool("Open a visible terminal window in the project workspace (or a folder inside it).", { folder: str(200) }, async (t) => {
      fs.mkdirSync(t, { recursive: true });
      if (platform !== "win32") throw new Error("the terminal shortcut is available on Windows.");
      await launch("cmd.exe", ["/c", "start", "", "powershell.exe", "-NoExit", "-Command", "Set-Location -LiteralPath '" + t + "'"], {});
      return "Opened a terminal in " + t + ".";
    })
  };
}

module.exports = { createProjectTools, createVisionTool, createDevTools, imageSize };
