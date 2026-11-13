const { app, BrowserWindow, ipcMain, shell, safeStorage, desktopCapturer, screen: desktopScreen } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { LocalAI } = require("./local-ai.cjs");
const { LocalAgent } = require("./local-agent.cjs");
const { isTrustedExternalUrl, isLocalDocumentNavigation } = require("./security.cjs");
const { createCurrentProcessOutputHandler } = require("./agent-process-output.cjs");

const BASE_URL = "https://www.miradge.in";
let windowRef;
let agentProcess;
let agentStatus = "not-paired";
let lastError = "";
let logBuffer = "";
let localAI;
let localAgent;

async function capturePrimaryScreen() {
  const display = desktopScreen.getPrimaryDisplay();
  const { width, height } = display.size;
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: Math.max(1, width), height: Math.max(1, height) }
  });
  const source = sources.find(item => item.display_id === String(display.id)) || sources[0];
  if (!source || source.thumbnail.isEmpty()) {
    throw new Error("Windows did not provide a desktop screenshot. Check screen-capture permissions and try again.");
  }
  return source.thumbnail.toDataURL();
}

function tokenFile() {
  return path.join(app.getPath("userData"), "agent-token.enc");
}

function loadToken() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    const encrypted = fs.readFileSync(tokenFile());
    return safeStorage.decryptString(encrypted).trim() || null;
  } catch {
    return null;
  }
}

function saveToken(token) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Windows secure credential storage is unavailable on this device.");
  }
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(tokenFile(), safeStorage.encryptString(token.trim()));
}

function sendStatus() {
  if (windowRef && !windowRef.isDestroyed()) {
    windowRef.webContents.send("agent:status", {
      status: agentStatus,
      error: lastError,
      logs: logBuffer.slice(-2500)
    });
  }
}

let statusLineBuffer = "";
function appendLog(chunk) {
  const combined = statusLineBuffer + String(chunk);
  const lines = combined.split(/\r?\n/);
  statusLineBuffer = lines.pop() || "";
  const visibleLines = [];
  for (const line of lines) {
    if (line.startsWith("MIRADGE_AGENT_STATUS:")) {
      const [, status, ...detail] = line.split(":");
      if (status === "connected") {
        agentStatus = "connected";
        lastError = "";
      } else if (status === "error") {
        agentStatus = "error";
        lastError = detail.join(":").slice(0, 500) || "The local agent could not authenticate with MIRADGE.";
      }
    } else if (line.trim()) {
      visibleLines.push(line);
    }
  }
  if (visibleLines.length) logBuffer = (logBuffer + visibleLines.join("\n") + "\n").slice(-5000);
  sendStatus();
}

function startAgent(token) {
  if (agentProcess) return;
  const nodeExe = path.join(process.resourcesPath, "node", "node.exe");
  const unpackedApp = path.join(process.resourcesPath, "app.asar.unpacked");
  const entry = path.join(unpackedApp, "agent-build", "src", "index.ts");
  if (!fs.existsSync(nodeExe)) throw new Error("The bundled runtime is missing. Reinstall MIRADGE.");
  if (!fs.existsSync(entry)) throw new Error("The bundled local agent is missing. Reinstall MIRADGE.");

  agentStatus = "starting";
  lastError = "";
  sendStatus();

  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  Object.assign(childEnv, {
    MIRADGE_URL: BASE_URL,
    MIRADGE_SESSION_TOKEN: token,
    MIRADGE_CODE_WORKSPACE: path.join(app.getPath("documents"), "MIRADGE Workspace"),
    MIRADGE_AGENT_POLL_MS: "1500"
  });
  const tsxLoader = path.join(unpackedApp, "node_modules", "tsx", "dist", "loader.mjs");
  const tsxLoaderUrl = pathToFileURL(tsxLoader).href;
  const child = spawn(nodeExe, ["--import", tsxLoaderUrl, entry], {
    cwd: app.getPath("documents"),
    windowsHide: true,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"]
  });
  agentProcess = child;

  const onAgentOutput = createCurrentProcessOutputHandler(child, () => agentProcess === child, appendLog);
  child.stdout.on("data", onAgentOutput);
  child.stderr.on("data", onAgentOutput);
  child.on("spawn", () => {
    // A spawned Node process is not proof of an authenticated agent connection.
    // The local runtime reports "connected" only after a successful API poll.
    agentStatus = "starting";
    sendStatus();
  });
  child.on("error", (error) => {
    if (agentProcess !== child) return;
    lastError = error.message;
    agentStatus = "error";
    agentProcess = null;
    sendStatus();
  });
  child.on("exit", (code) => {
    if (agentProcess !== child) return;
    agentProcess = null;
    agentStatus = code === 0 ? "stopped" : "error";
    if (code !== 0) lastError = "The local agent exited (code " + code + "). Check diagnostics below.";
    sendStatus();
  });
}

function stopAgent() {
  if (!agentProcess) return;
  const child = agentProcess;
  agentProcess = null;
  agentStatus = "stopped";
  child.kill();
  sendStatus();
}

function createWindow() {
  windowRef = new BrowserWindow({
    width: 900,
    height: 680,
    minWidth: 680,
    minHeight: 560,
    backgroundColor: "#080808",
    title: "MIRADGE",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      webSecurity: true,
      sandbox: true
    }
  });
  windowRef.loadFile(path.join(__dirname, "index.html"));
  windowRef.webContents.setWindowOpenHandler(({ url }) => {
    if (isTrustedExternalUrl(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  // The renderer is a local, privileged desktop UI. Never let a link or injected
  // page navigate it away from its packaged document.
  windowRef.webContents.on("will-navigate", (event, url) => {
    if (!isLocalDocumentNavigation(url, windowRef.webContents.getURL())) event.preventDefault();
  });
  windowRef.on("closed", () => { windowRef = null; });
}

ipcMain.handle("local-ai:status", () => ({ status: localAI.status(), history: localAI.getHistory() }));
ipcMain.handle("local-ai:download", async () => localAI.download());
ipcMain.handle("local-ai:chat", async (_event, message) => localAI.chat(message));
ipcMain.handle("local-ai:clear", async () => ({ status: await localAI.clearHistory(), history: localAI.getHistory(), ...localAI.listChats() }));
ipcMain.handle("local-ai:chats", () => localAI.listChats());
ipcMain.handle("local-ai:new-chat", async () => localAI.createChat());
ipcMain.handle("local-ai:select-chat", async (_event,id) => localAI.selectChat(id));
ipcMain.handle("local-ai:rename-chat", (_event,v) => localAI.renameChat(v?.id,v?.title));
ipcMain.handle("local-ai:delete-chat", async (_event,id) => localAI.deleteChat(id));
ipcMain.handle("local-agent:preview", async (_event, task) => localAgent.preview(task));
ipcMain.handle("local-agent:run", async (_event, payload) => localAgent.run(payload?.task, { confirmed: payload?.confirmed === true }));

ipcMain.handle("agent:pair", async (_event, rawToken) => {
  if (typeof rawToken !== "string" || rawToken.trim().length < 20 || rawToken.length > 4096) {
    throw new Error("Paste a valid pairing token from your signed-in MIRADGE account.");
  }
  stopAgent();
  saveToken(rawToken);
  startAgent(rawToken.trim());
  return { status: agentStatus };
});
ipcMain.handle("agent:start", () => {
  const token = loadToken();
  if (!token) throw new Error("Pair this device first using a token from MIRADGE.");
  startAgent(token);
  return { status: agentStatus };
});
ipcMain.handle("agent:stop", () => { stopAgent(); return { status: agentStatus }; });
ipcMain.handle("agent:status", () => ({
  status: agentStatus,
  error: lastError,
  logs: logBuffer.slice(-2500),
  paired: Boolean(loadToken())
}));
ipcMain.handle("agent:openPairing", () => shell.openExternal(BASE_URL + "/agent"));
ipcMain.handle("agent:openWeb", () => shell.openExternal(BASE_URL));
ipcMain.handle("agent:clearPairing", () => {
  stopAgent();
  try { fs.rmSync(tokenFile(), { force: true }); } catch {}
  agentStatus = "not-paired";
  lastError = "";
  sendStatus();
  return { status: agentStatus };
});

app.whenReady().then(() => {
  // Initialize the local model service before the renderer can invoke its IPC handlers.
  // Local chat events are delivered only to the local desktop window; no cloud API is involved.
  localAgent = new LocalAgent({ app, shell, captureScreen: capturePrimaryScreen });
  localAI = new LocalAI({
    app,
    send: (event) => {
      if (windowRef && !windowRef.isDestroyed()) {
        windowRef.webContents.send("local-ai:event", event);
      }
    }
  });
  createWindow();
  // Warm an already-downloaded model in the background so the first substantive
  // offline prompt does not also pay the model-loading cost. Greeting replies
  // remain instant and do not wait for this warm-up.
  if (localAI.status().installed) {
    localAI.warm().catch((error) => {
      if (windowRef && !windowRef.isDestroyed()) {
        windowRef.webContents.send("local-ai:event", {
          type: "status",
          status: localAI.status(),
          message: "Local model could not start: " + String(error?.message || error).slice(0, 240)
        });
      }
    });
  }
  const token = loadToken();
  if (token) startAgent(token);
  app.setLoginItemSettings({ openAtLogin: true });
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
let quittingAfterLocalCleanup = false;
app.on("before-quit", (event) => {
  stopAgent();
  if (!localAI || quittingAfterLocalCleanup) return;
  event.preventDefault();
  quittingAfterLocalCleanup = true;
  localAI.dispose()
    .catch((error) => console.error("[MIRADGE local AI] Native resource cleanup failed.", error))
    .finally(() => app.quit());
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
