"use strict";
// Brain tools: a typed, validated bridge from the agent brain to the existing LocalAgent.
// Every tool builds ONE command string for LocalAgent's strict grammar (never a raw shell string),
// so LocalAgent's own checks (workspace sandbox, backups, confirmation) still apply.
const { RISK } = require("./agent-brain.cjs");

const str = (max, min = 1) => ({ type: "string", minLength: min, maxLength: max });
const NO_QUOTE_NL = /^[^"'\r\n<>|*?]+$/;

function need(value, label, max, { quotes = false, multiline = false } = {}) {
  const v = typeof value === "string" ? value : "";
  if (!v.trim() || v.length > max) throw new Error(label + " is required (max " + max + " characters).");
  if (!multiline && /[\r\n]/.test(v)) throw new Error(label + " must be a single line.");
  if (!quotes && !NO_QUOTE_NL.test(v) && !multiline) throw new Error(label + " cannot contain quotes or special characters.");
  return v.trim();
}

function fileName(value) {
  const v = need(value, "name", 120);
  if (/[\\/]|\.\./.test(v)) throw new Error("name must be a plain file name inside the project workspace.");
  return v;
}

function observation(result) {
  if (!result || typeof result !== "object") return String(result ?? "Done.");
  const { screenshot, ...rest } = result; // images never go into the model's context
  if (screenshot) rest.screenshot = "captured (not shown to the model)";
  return JSON.stringify(rest);
}

function createLocalTools(localAgent, { onOutput } = {}) {
  const run = async (command, ctx = {}) => {
    if (ctx.signal?.aborted) throw new Error("Cancelled.");
    const result = await localAgent.run(command, { confirmed: true, onOutput, signal: ctx.signal });
    if (result && result.ok === false) throw new Error(String(result.message || "The action failed."));
    return observation(result);
  };
  const tool = (risk, description, properties, required, build) => ({
    risk, description,
    parameters: { type: "object", properties, required, additionalProperties: false },
    validate: (args) => { build(args || {}); return args || {}; },
    execute: (args, ctx) => run(build(args || {}), ctx)
  });

  return {
    open_app: tool(RISK.WRITE, "Open an installed app (chrome, vscode, notepad, spotify, ...).",
      { app: str(60) }, ["app"], a => "open " + need(a.app, "app", 60)),
    open_website: tool(RISK.WRITE, "Open an http(s) website or domain in the browser.",
      { url: str(300) }, ["url"], a => "open " + need(a.url, "url", 300)),
    web_search: tool(RISK.WRITE, "Search Google, YouTube or Bing in the browser. Only when the user asked to search for something; never as a substitute for doing a task.",
      { query: str(200), engine: { type: "string", enum: ["google", "youtube", "bing"] } }, ["query"],
      a => "search " + need(a.query, "query", 200) + " on " + (["google", "youtube", "bing"].includes(a.engine) ? a.engine : "google")),
    take_screenshot: tool(RISK.READ, "Capture the screen (the image stays on this PC).", {}, [], () => "screenshot"),
    list_project_files: tool(RISK.READ, "List files in the user's MIRADGE Projects workspace.", {}, [], () => "workspace list files"),
    read_project_file: tool(RISK.READ, "Read a file in the MIRADGE Projects workspace.",
      { name: str(120) }, ["name"], a => "workspace read file " + fileName(a.name)),
    create_project_file: tool(RISK.WRITE, "Create a file in the MIRADGE Projects workspace (max 1,500 characters; backed up on edit).",
      { name: str(120), content: str(1500) }, ["name", "content"],
      a => "workspace create file " + fileName(a.name) + " with " + need(a.content, "content", 1500, { multiline: true })),
    edit_project_file: tool(RISK.WRITE, "Replace one exact text match in a project file (a backup is kept). Texts cannot contain quote characters.",
      { name: str(120), old_text: str(1000), new_text: str(1000, 0) }, ["name", "old_text", "new_text"],
      a => {
        for (const k of ["old_text", "new_text"]) if (/["']/.test(String(a[k] ?? ""))) throw new Error(k + " cannot contain quote characters; use a shorter unique snippet.");
        return "workspace replace in file " + fileName(a.name) + ' text "' + need(a.old_text, "old_text", 1000, { multiline: true }) + '" with "' + String(a.new_text ?? "").slice(0, 1000) + '"';
      }),
    undo_last_edit: tool(RISK.WRITE, "Restore the last project file edit from its backup.", {}, [], () => "workspace undo last edit"),
    create_note: tool(RISK.WRITE, "Create a local note.",
      { name: str(80), content: str(1500) }, ["name", "content"],
      a => "create note " + need(a.name, "name", 80) + " with " + need(a.content, "content", 1500, { multiline: true })),
    run_python: tool(RISK.WRITE, "Run a .py file from the MIRADGE Projects workspace and return its output.",
      { file: str(160) }, ["file"], a => {
        const f = fileName(a.file);
        if (!/\.py$/i.test(f)) throw new Error("file must end in .py");
        return "run python " + f;
      }),
    type_text: tool(RISK.WRITE, "Type text into the focused app.",
      { text: str(1000) }, ["text"], a => "type " + need(a.text, "text", 1000, { multiline: true })),
    press_key: tool(RISK.WRITE, "Press a key or shortcut such as enter or ctrl+s.",
      { key: str(50) }, ["key"], a => {
        const k = need(a.key, "key", 50);
        if (!/^[a-z0-9+_-]{1,50}$/i.test(k)) throw new Error("key has an invalid format.");
        return "press " + k;
      }),
    scroll: tool(RISK.WRITE, "Scroll the active window.",
      { direction: { type: "string", enum: ["up", "down"] }, amount: { type: "integer", minimum: 1, maximum: 10 } }, ["direction"],
      a => {
        if (!["up", "down"].includes(a.direction)) throw new Error("direction must be up or down.");
        return "scroll " + a.direction + " " + Math.min(10, Math.max(1, Number(a.amount) || 3));
      }),
    click_screen: tool(RISK.WRITE, "Click at screen pixel coordinates.",
      { x: { type: "integer", minimum: 0, maximum: 20000 }, y: { type: "integer", minimum: 0, maximum: 20000 } }, ["x", "y"],
      a => {
        if (!Number.isInteger(a.x) || !Number.isInteger(a.y) || a.x < 0 || a.y < 0 || a.x > 20000 || a.y > 20000) throw new Error("x and y must be whole screen coordinates.");
        return "click " + a.x + "," + a.y;
      })
  };
}

module.exports = { createLocalTools, observation };
