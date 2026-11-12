const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const fsSync = require("node:fs");

const APP_ALIASES = new Map([
  ["chrome", "chrome"], ["google chrome", "chrome"], ["browser", "chrome"],
  ["notepad", "notepad"], ["text editor", "notepad"],
  ["calculator", "calculator"], ["calc", "calculator"],
  ["file explorer", "explorer"], ["explorer", "explorer"], ["files", "explorer"],
]);

function parseLocalCommand(input) {
  const text = String(input || "").trim();
  if (!text || text.length > 2000) throw new Error("Enter a local task up to 2,000 characters.");
  const appMatch = text.match(/^(?:please\s+)?(?:open|launch|start)\s+(?:the\s+)?(.+?)\s*$/i);
  if (appMatch) {
    const app = APP_ALIASES.get(appMatch[1].toLowerCase().replace(/[.!?]+$/, "").trim());
    if (app) return { action: "open_app", app };
    const candidate = appMatch[1].replace(/^website\s+/i, "").trim();
    if (/^(?:https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s]*)?$/i.test(candidate)) {
      const url = /^https?:\/\//i.test(candidate) ? candidate : "https://" + candidate;
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Only normal websites can be opened.");
      return { action: "open_url", url: parsed.toString() };
    }
  }
  const note = text.match(/^(?:please\s+)?(?:create|write|make)\s+(?:a\s+)?note\s+(?:named\s+)?["']?([^"'\n]{1,80}?)["']?\s+(?:with|saying|that says)\s*[:,-]?\s*([\s\S]{1,1500})$/i);
  if (note) return { action: "create_note", name: note[1].trim(), content: note[2].trim() };
  if (/^(?:list|show)\s+(?:my\s+)?(?:local\s+)?files$/i.test(text)) return { action: "list_files" };
  const read = text.match(/^(?:read|open)\s+(?:the\s+)?(?:local\s+)?file\s+["']?([^"'\n]{1,120})["']?$/i);
  if (read) return { action: "read_file", name: read[1].trim() };
  throw new Error("I can do these offline tasks right now: open Chrome, Notepad, Calculator or File Explorer; open a website; create a note in MIRADGE Workspace; list or read files in Local Notes. I won't run arbitrary shell commands.");
}

function safeName(value) {
  const name = path.basename(String(value || "").trim()).replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/[. ]+$/g, "").trim();
  if (!name || name === "." || name === "..") throw new Error("Choose a valid file name.");
  return name.slice(0, 80);
}

class LocalAgent {
  constructor({ app, shell }) {
    this.app = app;
    this.shell = shell;
    this.workspace = path.join(app.getPath("documents"), "MIRADGE Workspace", "Local Notes");
  }

  async run(input) {
    const task = parseLocalCommand(input);
    if (task.action === "open_app") {
      const windowsRoot = process.env.WINDIR || "C:\\Windows";
      const chromeCandidates = [
        path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
        path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
        path.join(process.env.LOCALAPPDATA || path.join(this.app.getPath("home"), "AppData", "Local"), "Google", "Chrome", "Application", "chrome.exe"),
      ];
      const windowsTargets = {
        chrome: chromeCandidates.find(candidate => fsSync.existsSync(candidate)),
        notepad: path.join(windowsRoot, "System32", "notepad.exe"),
        calculator: path.join(windowsRoot, "System32", "calc.exe"),
        explorer: path.join(windowsRoot, "explorer.exe"),
      };
      const targets = process.platform === "win32"
        ? { ...windowsTargets, chrome: windowsTargets.chrome || "chrome.exe" }
        : {
            chrome: process.platform === "darwin" ? ["open", ["-a", "Google Chrome"]] : ["google-chrome", []],
            notepad: process.platform === "darwin" ? ["open", ["-a", "TextEdit"]] : ["gedit", []],
            calculator: process.platform === "darwin" ? ["open", ["-a", "Calculator"]] : ["gnome-calculator", []],
            explorer: process.platform === "darwin" ? ["open", [this.app.getPath("documents")]] : ["xdg-open", [this.app.getPath("documents")]],
          };
      const selected = targets[task.app];
      const [command, args] = Array.isArray(selected) ? selected : [selected, []];
      await new Promise((resolve, reject) => {
        const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
        child.once("error", reject);
        child.once("spawn", () => { child.unref(); resolve(); });
      });
      return { ok: true, message: "Opened " + task.app + ".", action: task.action };
    }
    if (task.action === "open_url") {
      await this.shell.openExternal(task.url);
      return { ok: true, message: "Opened " + new URL(task.url).hostname + ".", action: task.action };
    }
    await fs.mkdir(this.workspace, { recursive: true });
    if (task.action === "create_note") {
      const name = safeName(task.name);
      const filename = name.toLowerCase().endsWith(".txt") ? name : name + ".txt";
      const target = path.join(this.workspace, filename);
      await fs.writeFile(target, task.content + "\n", { encoding: "utf8", flag: "wx" });
      return { ok: true, message: "Created " + filename + " in MIRADGE Workspace / Local Notes.", action: task.action, path: target };
    }
    if (task.action === "list_files") {
      const entries = await fs.readdir(this.workspace, { withFileTypes: true }).catch(error => error.code === "ENOENT" ? [] : Promise.reject(error));
      const files = entries.filter(entry => entry.isFile() && !entry.isSymbolicLink()).slice(0, 100).map(entry => entry.name);
      return { ok: true, message: files.length ? files.join("\n") : "No local notes yet.", action: task.action, files };
    }
    if (task.action === "read_file") {
      const name = safeName(task.name);
      const target = path.join(this.workspace, name);
      const stat = await fs.lstat(target);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 1024 * 1024) {
        throw new Error("Only regular note files up to 1 MB can be read; symbolic links are blocked.");
      }
      const [realWorkspace, realTarget] = await Promise.all([fs.realpath(this.workspace), fs.realpath(target)]);
      if (path.dirname(realTarget) !== realWorkspace) throw new Error("The requested note resolves outside the Local Notes folder.");
      const content = await fs.readFile(realTarget, "utf8");
      return { ok: true, message: content.slice(0, 12000), action: task.action, truncated: content.length > 12000 };
    }
    throw new Error("Unsupported local action.");
  }
}

module.exports = { LocalAgent, parseLocalCommand, safeName };
