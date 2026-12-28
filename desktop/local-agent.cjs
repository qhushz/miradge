const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const fsSync = require("node:fs");
const { runPython } = require("./python-runner.cjs");

const APP_ALIASES = new Map([
  ["chrome", "chrome"], ["google chrome", "chrome"], ["browser", "chrome"], ["firefox", "firefox"], ["mozilla firefox", "firefox"],
  ["notepad", "notepad"], ["text editor", "notepad"],
  ["visual studio code", "vscode"], ["vs code", "vscode"], ["code", "vscode"],
  ["word", "word"], ["microsoft word", "word"], ["excel", "excel"], ["powerpoint", "powerpoint"],
  ["outlook", "outlook"], ["teams", "teams"], ["slack", "slack"], ["discord", "discord"],
  ["spotify", "spotify"], ["whatsapp", "whatsapp"], ["telegram", "telegram"],
  ["obsidian", "obsidian"], ["notion", "notion"], ["figma", "figma"], ["postman", "postman"],
  ["windows terminal", "terminal"], ["terminal", "terminal"], ["powershell", "powershell"],
  ["calculator", "calculator"], ["calc", "calculator"],
  ["file explorer", "explorer"], ["explorer", "explorer"], ["files", "explorer"],
]);

function parseLocalCommand(input) {
  const text = String(input || "").trim();
  if (!text || text.length > 2000) throw new Error("Enter a local task up to 2,000 characters.");
  const appMatch = text.match(/^(?:please\s+)?(?:open|launch|start|go to)\s+(?:the\s+)?(.+?)\s*$/i);
  if (appMatch) {
    // "open youtube in chrome" / "open gmail on firefox": the browser is a hint, not part of the name.
    const viaBrowser = appMatch[1].match(/^(.+?)\s+(?:in|on|with|using)\s+(?:google\s+)?(chrome|firefox|edge|browser)\s*$/i);
    const rawName = viaBrowser && !APP_ALIASES.has(appMatch[1].toLowerCase()) ? viaBrowser[1] : appMatch[1];
    const viaFirefox = Boolean(viaBrowser) && viaBrowser[2].toLowerCase() === "firefox" && rawName !== appMatch[1];
    const app = APP_ALIASES.get(rawName.toLowerCase().replace(/[.!?]+$/, "").trim());
    if (app) return { action: "open_app", app };
    const candidate = rawName.replace(/^website\s+/i, "").trim();
    const commonSites = new Map([
      ["youtube", "https://www.youtube.com/"],
      ["google", "https://www.google.com/"],
      ["gmail", "https://mail.google.com/"],
      ["google drive", "https://drive.google.com/"],
      ["chatgpt", "https://chatgpt.com/"],
    ]);
    const knownSite = commonSites.get(candidate.toLowerCase());
    if (knownSite) return { action: "open_url", url: knownSite, browser: viaFirefox ? "firefox" : null };
    if (/^(?:https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s]*)?$/i.test(candidate)) {
      const url = /^https?:\/\//i.test(candidate) ? candidate : "https://" + candidate;
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Only normal websites can be opened.");
      return { action: "open_url", url: parsed.toString() };
    }
    // "open notepad and write hello" is a task for the brain, not an app called "notepad and write hello".
    const looksLikeTask = /(?:^|\s)(?:and|then|aur|phir|also|with|to|for|that|which)(?:\s|$)|[,;]/i.test(candidate) || candidate.split(/\s+/).length > 5;
    if (!looksLikeTask && candidate.length <= 100 && !/[<>:"|?*]/.test(candidate)) {
      return { action: "open_app", app: APP_ALIASES.get(candidate.toLowerCase()) || candidate };
    }
  }
  const search = text.match(/^(?:please\s+)?(?:search(?:\s+for)?|look up|find|play|show me)\s+([\s\S]{1,300}?)\s+(?:on|in)\s+(google|youtube|bing|firefox|chrome|edge|browser|the web|the internet)$/i);
  // "play X in browser" / "show me X on the web" is vague; only an explicit search/look-up verb or a named engine is a search.
  const vagueSearch = search && /^(?:please\s+)?(?:play|find|show me)\b/i.test(text) && !/^(google|youtube|bing)$/i.test(search[2]);
  const namedSearch = text.match(/^(?:please\s+)?(google|youtube|bing)\s+(?:search\s+for\s+)?([\s\S]{1,300})$/i);
  const plainSearch = text.match(/^(?:please\s+)?search(?:\s+for)?\s+([\s\S]{1,300})$/i);
  const selectedSearch = (search && !vagueSearch ? search : null) || namedSearch || (plainSearch ? [plainSearch[0], plainSearch[1], "google"] : null);
  if (selectedSearch) {
    const query = (search || plainSearch ? selectedSearch[1] : selectedSearch[2]).trim();
    const engineRaw = (search || plainSearch ? selectedSearch[2] : selectedSearch[1]).toLowerCase();
    const engine = ["youtube", "bing", "firefox"].includes(engineRaw) ? engineRaw : "google";
    const base = engine === "youtube" ? "https://www.youtube.com/results?search_query=" :
      engine === "bing" ? "https://www.bing.com/search?q=" : "https://www.google.com/search?q=";
    return { action: "open_url", url: base + encodeURIComponent(query), browser: engine === "firefox" ? "firefox" : null };
  }
  const note = text.match(/^(?:please\s+)?(?:create|write|make)\s+(?:a\s+)?note\s+(?:named\s+)?["']?([^"'\n]{1,80}?)["']?\s+(?:with|saying|that says)\s*[:,-]?\s*([\s\S]{1,1500})$/i);
  if (note) return { action: "create_note", name: note[1].trim(), content: note[2].trim() };
  const type = text.match(/^(?:type|write into focused app)\s+([\s\S]{1,1000})$/i);
  if (type) return { action: "type_text", text: type[1], requiresConfirmation: true };
  const press = text.match(/^press\s+([a-z0-9+_-]{1,50})$/i);
  if (press) return { action: "press_key", key: press[1], requiresConfirmation: true };
  const click = text.match(/^(double\s+click|click)\s+(\d{1,5})\s*[, ]\s*(\d{1,5})$/i);
  if (click) return { action: click[1].toLowerCase().startsWith("double") ? "double_click" : "click", x: Number(click[2]), y: Number(click[3]), requiresConfirmation: true };
  const scroll = text.match(/^scroll\s+(up|down)(?:\s+(\d{1,2}))?$/i);
  if (scroll) return { action: "scroll", direction: scroll[1].toLowerCase(), amount: Math.min(10, Number(scroll[2] || 3)), requiresConfirmation: true };
  const pythonRun = text.match(/^(?:please\s+)?run\s+python\s+(?:file\s+)?["']?([^"'\n]{1,160}\.py)["']?$/i);
  if (pythonRun) return { action: "run_python", file: pythonRun[1].trim(), requiresConfirmation: true };
  if (/^(?:take\s+)?screenshot$/i.test(text)) return { action: "screenshot" };
  if (/^(?:list|show)\s+(?:my\s+)?(?:local\s+)?files$/i.test(text)) return { action: "list_files" };
  if (/^(?:workspace|project)\s+(?:list|show)\s+files$/i.test(text)) return { action: "workspace_list_files" };
  const workspaceRead = text.match(/^(?:workspace|project)\s+(?:read|open)\s+file\s+["']?([^"'\n]{1,160})["']?$/i);
  if (workspaceRead) return { action: "workspace_read_file", name: workspaceRead[1].trim() };
  const workspaceCreate = text.match(/^(?:workspace|project)\s+create\s+file\s+["']?([^"'\n]{1,160})["']?\s+(?:with|saying|containing)\s*[:,-]?\s*([\s\S]{1,1500})$/i);
  if (workspaceCreate) return { action: "workspace_create_file", name: workspaceCreate[1].trim(), content: workspaceCreate[2].trim(), requiresConfirmation: true };
  const workspaceReplace = text.match(/^(?:workspace|project)\s+replace\s+in\s+file\s+["']?([^"'\n]{1,160})["']?\s+text\s+["']([\s\S]{1,1000}?)["']\s+with\s+["']([\s\S]{1,1000}?)["']$/i);
  if (workspaceReplace) return { action: "workspace_replace_file", name: workspaceReplace[1].trim(), oldText: workspaceReplace[2], newText: workspaceReplace[3], requiresConfirmation: true };
  if (/^(?:workspace|project)\s+undo\s+(?:the\s+)?last\s+edit$/i.test(text)) return { action: "workspace_undo", requiresConfirmation: true };
  const read = text.match(/^(?:read|open)\s+(?:the\s+)?(?:local\s+)?file\s+["']?([^"'\n]{1,120})["']?$/i);
  if (read) return { action: "read_file", name: read[1].trim() };
  throw new Error("I can do these offline tasks: open installed Windows apps by their Start Menu name or executable; search Google, YouTube, Bing or Firefox; open an HTTP(S) website; type text; press a key or shortcut; click/double-click screen coordinates; scroll; take a screenshot; create, list or read notes in Local Notes; list, read or create files in MIRADGE Workspace / Projects. Keyboard and mouse actions require confirmation. Arbitrary shell commands are blocked.");
}

function parseLocalSequence(input) {
  const parts = String(input || "").split(/\s+then\s+/i).map(part => part.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 6) return null;
  try { return parts.map(raw => ({ ...parseLocalCommand(raw), raw })); } catch { return null; }
}

function safeName(value) {
  const name = path.basename(String(value || "").trim()).replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/[. ]+$/g, "").trim();
  if (!name || name === "." || name === "..") throw new Error("Choose a valid file name.");
  return name.slice(0, 80);
}


// ---- Instant lane -------------------------------------------------------------------------------------
// Simple, unambiguous commands ("open youtube", "search lofi on youtube", "youtube kholo") run at once on the PC,
// with no AI round trip. Anything else (several steps, vague wording) is left to the brain.
const FAST_SITES = ["youtube", "google", "gmail", "google drive", "chatgpt"];
const FAST_ENGINES = ["youtube", "google", "bing"];

function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) for (let j = 1; j <= b.length; j += 1) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

// Exact match, or a single close spelling ("youtuybe" -> "youtube"). Short names must match exactly.
function fuzzyName(name, candidates) {
  if (candidates.includes(name)) return name;
  if (name.length < 5) return null;
  const limit = name.length > 7 ? 2 : 1;
  const close = candidates.filter((c) => c.length >= 5 && Math.abs(c.length - name.length) <= limit && editDistance(name, c) <= limit);
  return close.length === 1 ? close[0] : null;
}

function parseFastIntent(input) {
  let t = String(input || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!t || t.length > 200 || /\n/.test(input)) return null;
  t = t.replace(/^(?:(?:hey|hi|ok|okay)\s+)?(?:miradge\s*,?\s*)?/, "").replace(/^(?:please|pls|bro|yaar|can you|could you|just)\s+/g, "").replace(/^(?:please|pls|bro|yaar|can you|could you|just)\s+/g, "");
  t = t.replace(/\s+(?:please|pls|now|for me|bro|yaar|na|jaldi)$/g, "").replace(/[.!?]+$/g, "").trim();
  if (!t || /\b(?:and then|then|after that|aur phir|phir|and also)\b/.test(t)) return null;
  const hinglish = t.match(/^(.+?)\s+(?:kholo|khol do|khol de|khol|chalao|chalu karo|open karo|start karo)$/);
  if (hinglish) t = "open " + hinglish[1];
  const open = t.match(/^(?:open|launch|start)\s+(?:the\s+)?(.+?)(?:\s+(?:in|on)\s+(?:google\s+)?(?:chrome|edge|firefox|browser))?$/);
  if (open) {
    const name = open[1].trim();
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?$/.test(name)) return "open " + name;
    const known = fuzzyName(name, [...APP_ALIASES.keys(), ...FAST_SITES]);
    return known ? "open " + known : null;
  }
  const search = t.match(/^(?:search(?:\s+for)?|look\s+up|play|find)\s+(.{1,150}?)\s+(?:on|in)\s+([a-z]{4,10})$/);
  if (search) { const engine = fuzzyName(search[2], FAST_ENGINES); return engine ? "search " + search[1] + " on " + engine : null; }
  const named = t.match(/^(youtube|google|bing)\s+(?:search\s+(?:for\s+)?)?(.{1,150})$/);
  if (named) return "search " + named[2] + " on " + named[1];
  return null;
}

function checkCancelled(signal) { if (signal?.aborted) throw new Error("Cancelled."); }

function waitWithSignal(ms, signal) {
  checkCancelled(signal);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done() { signal?.removeEventListener("abort", abort); resolve(); }
    function abort() { clearTimeout(timer); signal?.removeEventListener("abort", abort); reject(new Error("Cancelled.")); }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

class LocalAgent {
  constructor({ app, shell, computer = null, captureScreen = null }) {
    this.app = app;
    this.shell = shell;
    this.computer = computer;
    this.captureScreen = captureScreen;
    this.workspace = path.join(app.getPath("documents"), "MIRADGE Workspace", "Local Notes");
    this.projectWorkspace = path.join(app.getPath("documents"), "MIRADGE Workspace", "Projects");
  }

  fastCommand(input) { return parseFastIntent(input); }

  preview(input) {
    const sequence = parseLocalSequence(input);
    if (sequence) {
      const summaries = sequence.map(task => this.previewTask(task).summary);
      return {
        action: "sequence",
        summary: summaries.join(" → "),
        steps: sequence.length,
        requiresConfirmation: sequence.some(task => Boolean(task.requiresConfirmation))
      };
    }
    return this.previewTask(parseLocalCommand(input));
  }

  previewTask(task) {
    let summary;
    switch (task.action) {
      case "open_app": summary = "Open " + task.app; break;
      case "open_url": summary = "Open " + new URL(task.url).hostname + (task.browser === "firefox" ? " in Firefox" : ""); break;
      case "create_note": summary = "Create a new note named " + safeName(task.name); break;
      case "workspace_list_files": summary = "List files in MIRADGE Workspace / Projects"; break;
      case "workspace_read_file": summary = "Read " + safeName(task.name) + " in MIRADGE Workspace / Projects"; break;
      case "workspace_create_file": summary = "Create " + safeName(task.name) + " in MIRADGE Workspace / Projects"; break;
      case "workspace_replace_file": summary = "Replace one exact text match in " + safeName(task.name) + " with a backup"; break;
      case "workspace_undo": summary = "Restore the last workspace edit from its backup"; break;
      case "list_files": summary = "List files in Local Notes"; break;
      case "read_file": summary = "Read " + safeName(task.name) + " from Local Notes"; break;
      case "type_text": summary = "Type text into the currently focused application"; break;
      case "press_key": summary = "Press " + task.key; break;
      case "click": summary = "Click screen position " + task.x + ", " + task.y; break;
      case "double_click": summary = "Double-click screen position " + task.x + ", " + task.y; break;
      case "scroll": summary = "Scroll " + task.direction + " " + task.amount + " steps"; break;
      case "screenshot": summary = "Capture the current screen"; break;
      case "run_python": summary = "Run Python file " + task.file + " inside MIRADGE Projects workspace"; break;
      default: summary = "Run local task";
    }
    return {
      action: task.action,
      summary,
      requiresConfirmation: Boolean(task.requiresConfirmation)
    };
  }

  async getComputer() {
    if (!this.computer) this.computer = await import("@computer-use/nut-js");
    return this.computer;
  }

  async run(input, options = {}) {
    checkCancelled(options.signal);
    const sequence = parseLocalSequence(input);
    if (sequence) {
      if (sequence.some(task => task.requiresConfirmation) && options.confirmed !== true) {
        throw new Error("This sequence needs your explicit confirmation. Review the preview and confirm before running it.");
      }
      const results = [];
      for (const step of sequence) {
        checkCancelled(options.signal);
        results.push(await this.run(step.raw, { ...options, confirmed: true }));
        if (step.action === "open_app" || step.action === "open_url") await waitWithSignal(1200, options.signal);
        else if (step !== sequence[sequence.length - 1]) await waitWithSignal(250, options.signal);
      }
      return {
        ok: results.every(result => result.ok),
        action: "sequence",
        message: results.map(result => result.message).join(" Then "),
        results,
        screenshot: results.findLast(result => result.screenshot)?.screenshot
      };
    }
    const task = parseLocalCommand(input);
    if (task.requiresConfirmation && options.confirmed !== true) {
      throw new Error("This action needs your explicit confirmation. Review the preview and confirm before running it.");
    }
    if (task.action === "run_python") {
      await fs.mkdir(this.projectWorkspace, { recursive: true });
      const result = await runPython({ workspace: this.projectWorkspace, file: task.file, onOutput: event => options.onOutput?.(event), signal: options.signal });
      return { ...result, action: task.action, message: result.ok ? "Python finished successfully (exit code 0)." : "Python exited with code " + result.exitCode + ". Review stderr/output below." };
    }
    checkCancelled(options.signal);
    if (task.action === "open_app") {
      const windowsRoot = process.env.WINDIR || "C:\\Windows";
      const chromeCandidates = [
        path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
        path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
        path.join(process.env.LOCALAPPDATA || path.join(this.app.getPath("home"), "AppData", "Local"), "Google", "Chrome", "Application", "chrome.exe"),
      ];
      const windowsTargets = {
        chrome: chromeCandidates.find(candidate => fsSync.existsSync(candidate)),
        firefox: [path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Mozilla Firefox", "firefox.exe"), path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Mozilla Firefox", "firefox.exe"), path.join(process.env.LOCALAPPDATA || path.join(this.app.getPath("home"), "AppData", "Local"), "Mozilla Firefox", "firefox.exe")].find(candidate => fsSync.existsSync(candidate)) || "firefox.exe",
        notepad: path.join(windowsRoot, "System32", "notepad.exe"),
        calculator: path.join(windowsRoot, "System32", "calc.exe"),
        explorer: path.join(windowsRoot, "explorer.exe"),
        vscode: "code", word: "winword.exe", excel: "excel.exe", powerpoint: "powerpnt.exe",
        outlook: "outlook.exe", teams: "ms-teams.exe", slack: "slack.exe", discord: "discord.exe",
        spotify: "spotify.exe", whatsapp: "WhatsApp.exe", telegram: "Telegram.exe",
        obsidian: "Obsidian.exe", notion: "Notion.exe", figma: "Figma.exe", postman: "Postman.exe",
        terminal: "wt.exe", powershell: "powershell.exe",
      };
      const targets = process.platform === "win32"
        ? { ...windowsTargets, chrome: windowsTargets.chrome || "chrome.exe" }
        : {
            chrome: process.platform === "darwin" ? ["open", ["-a", "Google Chrome"]] : ["google-chrome", []],
            firefox: process.platform === "darwin" ? ["open", ["-a", "Firefox"]] : ["firefox", []],
            notepad: process.platform === "darwin" ? ["open", ["-a", "TextEdit"]] : ["gedit", []],
            calculator: process.platform === "darwin" ? ["open", ["-a", "Calculator"]] : ["gnome-calculator", []],
            explorer: process.platform === "darwin" ? ["open", [this.app.getPath("documents")]] : ["xdg-open", [this.app.getPath("documents")]],
          };
      let selected = targets[task.app];
      if (process.platform === "win32") {
        // Resolve bare executable names before spawning; known aliases such as
        // "code" or "winword.exe" are not guaranteed to be on PATH.
        if (selected && typeof selected === "string" && !path.isAbsolute(selected) && !selected.includes(path.sep)) {
          const found = spawnSync("where.exe", [selected], { encoding: "utf8", windowsHide: true, timeout: 5000 });
          const executable = String(found.stdout || "").split(/\r?\n/).map(line => line.trim()).find(Boolean);
          selected = found.status === 0 && executable ? executable : null;
        }

        if (!selected) {
          // Discover installed packaged and classic apps from the Windows Start Menu.
          const ps = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $apps = Get-StartApps | ConvertTo-Json -Compress; [Console]::Out.Write($apps)";
          const encoded = Buffer.from(ps, "utf16le").toString("base64");
          const discovered = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
            encoding: "utf8", windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024
          });
          if (discovered.status === 0 && discovered.stdout) {
            try {
              const parsed = JSON.parse(discovered.stdout.trim());
              const apps = Array.isArray(parsed) ? parsed : [parsed];
              const aliasName = [...APP_ALIASES.entries()].find(([, value]) => value === task.app)?.[0];
              const wanted = [...new Set([String(task.app).toLowerCase(), aliasName].filter(Boolean))];
              const names = apps.map(item => ({ item, name: String(item.Name || "").toLowerCase() }));
              const match = names.find(entry => wanted.includes(entry.name))
                || names.find(entry => wanted.some(name => entry.name.startsWith(name)))
                || names.find(entry => wanted.some(name => entry.name.includes(name)));
              if (match && match.item.AppID) selected = ["explorer.exe", ["shell:AppsFolder\\" + match.item.AppID]];
            } catch {}
          }
        }

        // Last fallback for apps installed outside the Start Menu.
        if (!selected) {
          const found = spawnSync("where.exe", [String(task.app)], { encoding: "utf8", windowsHide: true, timeout: 5000 });
          const executable = String(found.stdout || "").split(/\r?\n/).map(line => line.trim()).find(Boolean);
          if (found.status === 0 && executable) selected = executable;
        }
      }
      if (!selected) throw new Error("I couldn't find an installed app named " + task.app + ". Check its Start Menu name or install it first.");
      const [command, args] = Array.isArray(selected) ? selected : [selected, []];
      await new Promise((resolve, reject) => {
        const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: false });
        child.once("error", reject);
        child.once("spawn", () => { child.unref(); resolve(); });
      });
      return { ok: true, message: "Opened " + task.app + ".", action: task.action };
    }
    if (task.action === "open_url") {
      await this.shell.openExternal(task.url);
      return { ok: true, message: "Opened " + new URL(task.url).hostname + ".", action: task.action };
    }
    if (task.action === "screenshot" && this.captureScreen) {
      const screenshot = await this.captureScreen();
      if (typeof screenshot !== "string" || !screenshot.startsWith("data:image/")) {
        throw new Error("The desktop screenshot could not be encoded as an image.");
      }
      return { ok: true, message: "Screenshot captured locally.", action: task.action, screenshot };
    }
    if (["type_text", "press_key", "click", "double_click", "scroll", "screenshot"].includes(task.action)) {
      const { keyboard, mouse, screen, Button, Key } = await this.getComputer();
      if (task.action === "type_text") {
        for (let i = 0; i < task.text.length; i += 32) { checkCancelled(options.signal); await keyboard.type(task.text.slice(i, i + 32)); }
        return { ok: true, message: "Typed " + task.text.length + " characters into the focused application.", action: task.action };
      }
      if (task.action === "press_key") {
        checkCancelled(options.signal);
        const aliases = { CTRL: "LeftControl", CONTROL: "LeftControl", ALT: "LeftAlt", SHIFT: "LeftShift", WIN: "LeftSuper", WINDOWS: "LeftSuper", CMD: "LeftSuper", ENTER: "Enter", RETURN: "Enter", TAB: "Tab", ESC: "Escape", ESCAPE: "Escape", SPACE: "Space", BACKSPACE: "Backspace", DELETE: "Delete", LEFT: "Left", RIGHT: "Right", UP: "Up", DOWN: "Down", HOME: "Home", END: "End", PAGEUP: "PageUp", PAGEDOWN: "PageDown" };
        const keys = task.key.split("+").map(part => {
          const name = part.trim().toUpperCase();
          const keyName = aliases[name] || (name.length === 1 ? name : name[0] + name.slice(1).toLowerCase());
          const key = Key[keyName];
          if (key === undefined) throw new Error("Unsupported key: " + part);
          return key;
        });
        if (!keys.length || keys.length > 4) throw new Error("Use a supported key or shortcut such as CTRL+L.");
        // A shortcut must hold all modifiers and the primary key together.
        // keyboard.type() releases each key before pressing the next one, which
        // turns CTRL+L into two unrelated keystrokes instead of a real shortcut.
        try {
          await keyboard.pressKey(...keys);
        } finally {
          await keyboard.releaseKey(...keys).catch(() => {});
        }
        return { ok: true, message: "Pressed " + task.key + ".", action: task.action };
      }
      if (task.action === "click" || task.action === "double_click") {
        checkCancelled(options.signal);
        const [width, height] = await Promise.all([screen.width(), screen.height()]);
        if (task.x >= width || task.y >= height) throw new Error("That position is outside the current screen.");
        await mouse.setPosition({ x: task.x, y: task.y });
        if (task.action === "double_click") await mouse.doubleClick(Button.LEFT);
        else await mouse.click(Button.LEFT);
        return { ok: true, message: (task.action === "double_click" ? "Double-clicked " : "Clicked ") + task.x + ", " + task.y + ".", action: task.action };
      }
      if (task.action === "scroll") {
        checkCancelled(options.signal);
        if (task.direction === "down") await mouse.scrollDown(task.amount);
        else await mouse.scrollUp(task.amount);
        return { ok: true, message: "Scrolled " + task.direction + ".", action: task.action };
      }
      const captured = await screen.capture();
      return { ok: true, message: "Screenshot captured locally.", action: task.action, screenshot: captured.toDataURL() };
    }
    if (task.action.startsWith("workspace_")) {
      await fs.mkdir(this.projectWorkspace, { recursive: true });
      if (task.action === "workspace_list_files") {
        const entries = await fs.readdir(this.projectWorkspace, { withFileTypes: true });
        const files = entries.filter(entry => entry.isFile() && !entry.isSymbolicLink()).slice(0, 100).map(entry => entry.name);
        return { ok: true, action: task.action, files, message: files.length ? files.join("\\n") : "No project files yet. Workspace: Documents/MIRADGE Workspace/Projects" };
      }
      const name = task.action === "workspace_undo" ? null : safeName(task.name || "");
      const target = name ? path.join(this.projectWorkspace, name) : null;
      if (task.action === "workspace_replace_file") {
        const stat = await fs.lstat(target);
        if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 1024 * 1024) throw new Error("Only regular workspace files up to 1 MB can be edited; symbolic links are blocked.");
        const [realWorkspace, realTarget] = await Promise.all([fs.realpath(this.projectWorkspace), fs.realpath(target)]);
        if (path.dirname(realTarget) !== realWorkspace) throw new Error("The requested file resolves outside the Projects workspace.");
        const original = await fs.readFile(realTarget, "utf8");
        const first = original.indexOf(task.oldText);
        if (first < 0) throw new Error("The exact text was not found. No changes were made.");
        if (original.indexOf(task.oldText, first + task.oldText.length) >= 0) throw new Error("The text appears more than once. Make the target snippet more specific; no changes were made.");
        const backupDir = path.join(this.projectWorkspace, ".miradge-backups");
        await fs.mkdir(backupDir, { recursive: true });
        const backup = path.join(backupDir, name + "." + Date.now() + ".bak");
        await fs.writeFile(backup, original, { encoding: "utf8", flag: "wx" });
        const updated = original.slice(0, first) + task.newText + original.slice(first + task.oldText.length);
        const temp = target + ".miradge-tmp";
        await fs.writeFile(temp, updated, { encoding: "utf8", flag: "wx" });
        await fs.rename(temp, target);
        await fs.writeFile(path.join(backupDir, "last-edit.json"), JSON.stringify({ name, backup: path.basename(backup), editedAt: Date.now() }), "utf8");
        return { ok: true, action: task.action, message: "Replaced one exact match in " + name + ". Original saved to MIRADGE Workspace / Projects / .miradge-backups; use workspace undo last edit to restore it.", backup: path.basename(backup) };
      }
      if (task.action === "workspace_undo") {
        const backupDir = path.join(this.projectWorkspace, ".miradge-backups");
        const record = JSON.parse(await fs.readFile(path.join(backupDir, "last-edit.json"), "utf8"));
        const undoName = safeName(record.name);
        const undoTarget = path.join(this.projectWorkspace, undoName);
        const backupPath = path.join(backupDir, safeName(record.backup));
        const [targetStat, backupStat, realWorkspace, realTarget, realBackup, realBackupDir] = await Promise.all([
          fs.lstat(undoTarget), fs.lstat(backupPath), fs.realpath(this.projectWorkspace), fs.realpath(undoTarget), fs.realpath(backupPath), fs.realpath(backupDir)
        ]);
        if (targetStat.isSymbolicLink() || backupStat.isSymbolicLink() || !targetStat.isFile() || !backupStat.isFile()) throw new Error("Undo only supports regular files; symbolic links are blocked.");
        if (path.dirname(realTarget) !== realWorkspace || path.dirname(realBackup) !== realBackupDir) throw new Error("Undo files resolve outside the workspace backup folder.");
        const restored = await fs.readFile(realBackup, "utf8");
        const temp = undoTarget + ".miradge-undo-tmp";
        await fs.writeFile(temp, restored, { encoding: "utf8", flag: "wx" });
        await fs.rename(temp, undoTarget);
        return { ok: true, action: task.action, message: "Restored " + undoName + " from the last backup. The backup was kept." };
      }
      if (task.action === "workspace_create_file") {
        await fs.writeFile(target, task.content + "\\n", { encoding: "utf8", flag: "wx" });
        return { ok: true, action: task.action, message: "Created " + name + " in MIRADGE Workspace / Projects.", path: target };
      }
      if (task.action === "workspace_read_file") {
        const stat = await fs.lstat(target);
        if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 1024 * 1024) {
          throw new Error("Only regular workspace files up to 1 MB can be read; symbolic links are blocked.");
        }
        const [realWorkspace, realTarget] = await Promise.all([fs.realpath(this.projectWorkspace), fs.realpath(target)]);
        if (path.dirname(realTarget) !== realWorkspace) throw new Error("The requested file resolves outside the Projects workspace.");
        const content = await fs.readFile(realTarget, "utf8");
        return { ok: true, action: task.action, message: content.slice(0, 12000), truncated: content.length > 12000 };
      }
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

module.exports = { LocalAgent, parseLocalCommand, parseFastIntent, safeName };
