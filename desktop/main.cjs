const { app, BrowserWindow, ipcMain, shell, safeStorage, desktopCapturer, screen: desktopScreen, Tray, Menu, nativeImage, globalShortcut, session, Notification, dialog } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { LocalAI } = require("./local-ai.cjs");
const { LocalAgent } = require("./local-agent.cjs");
const { createProjectTools, createDevTools } = require("./brain-pro-tools.cjs");
const { createPreviewServer } = require("./studio-preview.cjs");
const { createGithubPublisher } = require("./github-publisher.cjs");
const { createModelManager } = require("./model-manager.cjs");
const { createLocalApiServer } = require("./local-api-server.cjs");
const { createBrowserBridge } = require("./browser-bridge.cjs");
const { createInAppBrowser, createBrowserRouter } = require("./browser-engine.cjs");
const { createActionLog } = require("./action-log.cjs");
const { createExecutionLedger } = require("./execution-ledger.cjs");
const { runHealthCheck } = require("./health-check.cjs");
const { createPhoneTools } = require("./phone-tools.cjs");
const { createFileTransfer } = require("./file-transfer.cjs");
const { createFabricWorker } = require("./fabric-worker.cjs");
const { createBrainService, createKeyStore, createFileMemory, createLocalGenerate } = require("./brain-service.cjs");
const { AssistantUtilities } = require("./assistant-utilities.cjs");
const { createVoiceOutput } = require("./voice-output.cjs");
const { getPersona, listPersonas, normalizePersonaId, DEFAULT_PERSONA_ID } = require("./personas.cjs");
const { scanPc, buildGreeting } = require("./pc-scan.cjs");
const { createVoiceTaskRouter } = require("./voice-task-router.cjs");
const { createEarlyIntent } = require("./early-intent.cjs");
const { createFriendMode } = require("./friend-mode.cjs");
const { isTrustedExternalUrl, isLocalDocumentNavigation } = require("./security.cjs");
const { createCurrentProcessOutputHandler } = require("./agent-process-output.cjs");
const { createAuthState, createPkceVerifier, createPkceChallenge, buildDesktopSignInUrl, parseDesktopAuthCallback, matchesAuthState } = require("./auth-handoff.cjs");

const BASE_URL = "https://www.miradge.in";
let windowRef;
let agentProcess;
let agentStatus = "signed-out";
let lastError = "";
let logBuffer = "";
let localAI;
let localAgent;
let brainService;
let fileTransfer;
let fabricWorker;
let studioWindow = null;
let studioPreview = null;
let modelManager;
let localApiServer;
let browserBridge = null;
let localGenerateGetter;
let assistantUtilities;
let voiceOutput;
let voiceTaskRouter;
let wakeResumePending = false;
let wakeConversationPending = false;
let voiceAlwaysApplied = false;
let alwaysPending = false;
let friendMode = createFriendMode({ fast: (t) => (localAgent && localAgent.fastCommand ? localAgent.fastCommand(t) : null) });
let alwaysListenPref = false;
const voicePrefsFile = () => path.join(app.getPath("userData"), "voice-prefs.json");
let personaPref = DEFAULT_PERSONA_ID;
let personaChosen = false;
let greetedPref = false;
function loadVoicePrefs() { try { const p = JSON.parse(fs.readFileSync(voicePrefsFile(), "utf8")); alwaysListenPref = p.alwaysListen === true; personaChosen = p.personaChosen === true; personaPref = personaChosen ? normalizePersonaId(p.persona) : DEFAULT_PERSONA_ID; greetedPref = p.greeted === true; } catch { alwaysListenPref = false; } }
function saveVoicePrefs() { try { fs.writeFileSync(voicePrefsFile(), JSON.stringify({ alwaysListen: alwaysListenPref, persona: personaPref, personaChosen, greeted: greetedPref })); } catch {} }
const speakOpts = () => { const p = getPersona(personaPref); return { gender: p.gender, rate: p.rate }; };
function setAlwaysListen(enabled, persist = true) {
  alwaysListenPref = Boolean(enabled);
  if (persist) saveVoicePrefs();
  sendVoiceCommand({ type: "set-always", enabled: alwaysListenPref });
  if (alwaysListenPref) sendVoiceCommand({ type: "start-wakeword" });
  return alwaysListenPref;
}
let notchWindow;
let tray;
let assistantExpanded = false;
let notchCursorTimer = null;
let voiceWorker = null;
let voiceWorkerErrorBuffer = "";
let voiceWorkerStatus = {
  available: false, installed: false, wakeWordInstalled: false,
  hotkeysEnabled: false, wakeWordEnabled: false, recording: false,
  modelReady: false, state: "idle", message: "Starting local voice engine…"
};
let isQuitting = false;
let pendingProtocolUrl = process.argv.find(value => String(value).toLowerCase().startsWith("miradge://")) || null;
// Shipped builds: no menu bar, no DevTools (F12, Ctrl+Shift+I/J/C), so the UI code and traffic are not trivially inspectable.
function lockDownInspection() {
  if (!app.isPackaged) return;
  const { Menu } = require("electron");
  Menu.setApplicationMenu(null);
  app.on("web-contents-created", (_event, contents) => {
    contents.on("before-input-event", (event, input) => {
      const key = String(input.key || "").toLowerCase();
      if (input.type === "keyDown" && (key === "f12" || ((input.control || input.meta) && input.shift && ["i", "j", "c"].includes(key)))) event.preventDefault();
    });
    contents.on("devtools-opened", () => contents.closeDevTools());
  });
}
lockDownInspection();

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

// Startup must never fail silently: every optional service starts inside guard(), problems are written to
// startup.log in the app data folder and shown once in a dialog, and the windows always open.
const startupProblems = [];
let crashReported = false;
function logStartup(stage, error) {
  startupProblems.push(stage + ": " + String(error?.message || error).slice(0, 160));
  try { fs.appendFileSync(path.join(app.getPath("userData"), "startup.log"), new Date().toISOString() + " [" + stage + "] " + String(error?.stack || error?.message || error) + "\n"); } catch {}
}
function guard(stage, fn) { try { fn(); } catch (error) { logStartup(stage, error); } }
process.on("uncaughtException", (error) => {
  logStartup("uncaught", error);
  if (crashReported) return;
  crashReported = true;
  try { dialog.showErrorBox("MIRADGE hit a problem", String(error?.message || error).slice(0, 400) + "\n\nDetails were saved to " + path.join(app.getPath("userData"), "startup.log")); } catch {}
});
process.on("unhandledRejection", (error) => logStartup("rejection", error));
// Started by Windows at login: stay quietly in the tray. Started by the user: always show the window.
const startedHidden = (() => { try { return app.getLoginItemSettings().wasOpenedAtLogin === true || process.argv.includes("--hidden"); } catch { return false; } })();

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

function authStateFile() {
  return path.join(app.getPath("userData"), "desktop-auth-state.enc");
}
function saveAuthState(state) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure credential storage is unavailable on this device.");
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(authStateFile(), safeStorage.encryptString(state));
}
function loadAuthState() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    return safeStorage.decryptString(fs.readFileSync(authStateFile())).trim() || null;
  } catch { return null; }
}
function clearAuthState() {
  try { fs.rmSync(authStateFile(), { force: true }); } catch {}
}
async function startDesktopSignIn() {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure credential storage is unavailable on this device.");
  const state = createAuthState();
  const verifier = createPkceVerifier();
  const challenge = createPkceChallenge(verifier);
  saveAuthState(state + "." + verifier);
  agentStatus = "signing-in";
  lastError = "";
  sendStatus();
  await shell.openExternal(buildDesktopSignInUrl(BASE_URL, state, challenge));
  return { status: agentStatus };
}
/** Finish sign-in: trade the one-time handoff code (and our private verifier) for this PC's own token. */
async function activateDesktop(handoffCode, verifier) {
  const response = await fetch(BASE_URL + "/api/agent/desktop-activate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ handoffCode, verifier }),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result.token !== "string" || result.token.length < 40) {
    throw new Error(result.error || "MIRADGE could not finish desktop authorization. Sign in again.");
  }
  saveToken(result.token);
  lastError = "";
  startAgent(result.token);
}

let codeSignInRun = 0;
/** Sign in without a browser hand-off: show a short code, the user types it at miradge.in/link while signed in. */
async function startDesktopCodeSignIn() {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure credential storage is unavailable on this device.");
  const state = require("node:crypto").randomBytes(32).toString("base64url");
  const verifier = createPkceVerifier();
  const challenge = createPkceChallenge(verifier);
  const response = await fetch(BASE_URL + "/api/agent/link-start", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ challenge, state, kind: "desktop" }), signal: AbortSignal.timeout(15000),
  });
  const started = await response.json().catch(() => ({}));
  if (!response.ok || typeof started.code !== "string") throw new Error(started.error || "Could not get a sign-in code. Try again.");
  const run = ++codeSignInRun;
  agentStatus = "signing-in";
  lastError = "";
  sendStatus();
  void (async () => {
    const deadline = Date.now() + 10 * 60 * 1000;
    while (run === codeSignInRun && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      if (run !== codeSignInRun) return;
      try {
        const poll = await fetch(BASE_URL + "/api/agent/app-poll", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state, verifier }), signal: AbortSignal.timeout(10000),
        });
        if (poll.status === 200) {
          const { handoffCode } = await poll.json();
          await activateDesktop(handoffCode, verifier);
          return;
        }
      } catch (error) {
        if (String(error?.message || error).includes("authorization")) { agentStatus = "error"; lastError = String(error.message).slice(0, 300); sendStatus(); return; }
      }
    }
    if (run === codeSignInRun) { agentStatus = "signed-out"; lastError = "That code expired. Press “Sign in with a code” again."; sendStatus(); }
  })();
  return { code: started.code, expiresInSeconds: started.expiresInSeconds || 600 };
}

async function handleDesktopAuthCallback(rawUrl) {
  const callback = parseDesktopAuthCallback(rawUrl);
  if (!callback) return false;
  const savedState = loadAuthState();
  const [expected, verifier] = typeof savedState === "string" ? savedState.split(".") : [];
  if (!matchesAuthState(expected, callback.state) || !verifier) {
    lastError = "This sign-in link is expired or does not belong to this MIRADGE session. Start sign-in again.";
    agentStatus = "error";
    sendStatus();
    return false;
  }
  clearAuthState();
  try {
    const response = await fetch(BASE_URL + "/api/agent/desktop-activate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handoffCode: callback.handoffCode, verifier }),
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || typeof result.token !== "string" || result.token.length < 40) {
      throw new Error(result.error || "MIRADGE could not finish desktop authorization. Sign in again.");
    }
    saveToken(result.token);
    lastError = "";
    startAgent(result.token);
    return true;
  } catch (error) {
    agentStatus = "error";
    lastError = String(error?.message || error).slice(0, 500);
    sendStatus();
    return false;
  }
}
function receiveProtocolUrl(url) {
  if (typeof url !== "string" || !url.toLowerCase().startsWith("miradge://")) return;
  pendingProtocolUrl = url;
  if (app.isReady()) {
    const current = pendingProtocolUrl;
    pendingProtocolUrl = null;
    void handleDesktopAuthCallback(current);
  }
}
async function signOutDesktop() {
  const token = loadToken();
  stopAgent();
  let revoked = false;
  if (token) {
    try {
      const response = await fetch(BASE_URL + "/api/agent/desktop-revoke", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        signal: AbortSignal.timeout(10000),
      });
      revoked = response.ok;
    } catch {}
  }
  try { fs.rmSync(tokenFile(), { force: true }); } catch {}
  clearAuthState();
  agentStatus = "signed-out";
  lastError = token && !revoked ? "Signed out on this PC. Server-side revocation could not be confirmed; revoke this device from MIRADGE → Agent if it is still listed." : "";
  sendStatus();
  return { status: agentStatus, revoked };
}

function sendStatus() {
  if (windowRef && !windowRef.isDestroyed()) {
    windowRef.webContents.send("agent:status", {
      status: agentStatus,
      signedIn: Boolean(loadToken()),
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
  });  child.on("error", (error) => {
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


function voiceWorkerArguments() {
  const packagedBinary = path.join(process.resourcesPath || "", "voice", "miradge-voice.exe");
  const developmentBinary = path.join(__dirname, "resources", "voice", "miradge-voice.exe");
  const modelDir = path.join(app.getPath("userData"), "models", "voice");
  if (app.isPackaged) {
    if (!fs.existsSync(packagedBinary)) return null;
    return { command: packagedBinary, args: ["--model-dir", modelDir] };
  }
  if (fs.existsSync(developmentBinary)) return { command: developmentBinary, args: ["--model-dir", modelDir] };
  const script = path.join(__dirname, "voice", "worker.py");
  if (!fs.existsSync(script)) return null;
  const command = process.env.MIRADGE_PYTHON || (process.platform === "win32" ? "py" : "python3");
  const args = process.platform === "win32"
    ? ["-3", "-u", script, "--model-dir", modelDir]
    : ["-u", script, "--model-dir", modelDir];
  return { command, args };
}

function startVoiceWorker() {
  if (voiceWorker && voiceWorker.exitCode === null && !voiceWorker.killed) return voiceWorker;
  const spec = voiceWorkerArguments();
  if (!spec) {
    voiceWorkerStatus = {
      ...voiceWorkerStatus,
      available: false,
      message: "The offline voice engine is missing from this installation. Rebuild the Windows installer."
    };
    sendAssistantEvent("assistant:voice-event", { type: "status", status: voiceWorkerStatus, message: voiceWorkerStatus.message });
    return null;
  }
  try {
    const child = spawn(spec.command, spec.args, {
      // Never use the virtual app.asar path as a child-process working directory.
      cwd: app.isPackaged ? app.getPath("userData") : __dirname,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, PYTHONIOENCODING: "utf-8" }
    });
    voiceWorker = child;
    let pending = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line);
          if (event.type === "status" && event.status) {
            voiceWorkerStatus = { available: true, ...event.status, message: event.message || "" };
          }
          if (event.type === "error") voiceWorkerStatus = { ...voiceWorkerStatus, available: true, error: event.message };
          sendAssistantEvent("assistant:voice-event", event);
          if (event.type === "wakeword") { wakeConversationPending = true; alwaysPending = event.always === true; }
          if (event.type === "status" && event.status?.wakeWordInstalled && !voiceAlwaysApplied && alwaysListenPref) { voiceAlwaysApplied = true; setTimeout(() => { try { setAlwaysListen(true, false); } catch {} }, 300); }
          if (event.type === "capture-started") earlyIntent.start();
          if (event.type === "partial") earlyIntent.partial(String(event.text || ""));
          if (event.type === "transcript") {
            if (event.mode === "command" && alwaysPending) {
              alwaysPending = false;
              if (!friendMode.shouldRespond(String(event.text || ""))) { wakeConversationPending = false; sendAssistantEvent("assistant:voice-ignored", {}); continue; }
            }
            if (event.mode === "command" && earlyIntent.handledByEarly(String(event.text || ""))) { wakeConversationPending = false; continue; }
            sendAssistantEvent("assistant:voice-transcript", event);
            if (event.mode === "command") {
              const fromWakeword = wakeConversationPending;
              wakeConversationPending = false;
              void handleVoiceConversation(event.text, fromWakeword);
            }
          }
          if (event.type === "dictated") sendAssistantEvent("assistant:voice-dictated", event);
        } catch {
          voiceWorkerErrorBuffer = (voiceWorkerErrorBuffer + line).slice(-1200);
        }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      voiceWorkerErrorBuffer = (voiceWorkerErrorBuffer + chunk).slice(-1200);
    });
    child.on("error", (error) => {
      if (voiceWorker === child) voiceWorker = null;
      voiceWorkerStatus = { ...voiceWorkerStatus, available: false, error: error.message, message: "Could not start the offline voice engine." };
      sendAssistantEvent("assistant:voice-event", { type: "status", status: voiceWorkerStatus, message: voiceWorkerStatus.message });
    });
    child.on("exit", (code) => {
      if (voiceWorker === child) voiceWorker = null;
      if (!isQuitting && code !== 0) {
        const detail = voiceWorkerErrorBuffer.trim().slice(-500);
        voiceWorkerStatus = { ...voiceWorkerStatus, available: false, message: "Offline voice engine stopped unexpectedly." };
        sendAssistantEvent("assistant:voice-event", { type: "error", message: voiceWorkerStatus.message + (detail ? " " + detail : "") });
      }
    });
    return child;
  } catch (error) {
    voiceWorkerStatus = { ...voiceWorkerStatus, available: false, error: String(error?.message || error) };
    sendAssistantEvent("assistant:voice-event", { type: "status", status: voiceWorkerStatus, message: "Could not start offline voice." });
    return null;
  }
}

// Live-speech shortcut: "open youtube" starts while the user is still finishing the sentence.
const earlyIntent = createEarlyIntent({
  parse: (text) => (localAgent && localAgent.fastCommand ? localAgent.fastCommand(text) : null),
  fire: (cmd) => {
    // Keep the microphone open: the user may still be completing a compound instruction.
    localAgent.run(cmd, { confirmed: false })
      .then((result) => sendAssistantEvent("assistant:voice-early", { command: cmd, reply: result.message || "Done." }))
      .catch(() => {});
  }
});

async function handleVoiceConversation(transcript, fromWakeword = false) {
  const text = String(transcript || "").trim().slice(0, 4000);
  if (!text || !voiceTaskRouter) return;
  const wakeEnabled = fromWakeword || voiceWorkerStatus.wakeWordEnabled === true;
  if (wakeEnabled) {
    try { sendVoiceCommand({ type: "stop-wakeword" }); } catch {}
  }
  let speechStarted = false;
  if (brainService?.hasPendingApproval()) {
    const yes = /^(?:yes|yeah|yep|sure|ok(?:ay)?|approve|do it|go ahead|confirm)\b/i.test(text);
    const no = /^(?:no|nope|cancel|stop|deny|don'?t|never mind)\b/i.test(text);
    if (yes || no) {
      brainService.answerLatest(yes);
      if (voiceOutput) { wakeResumePending = wakeEnabled; voiceOutput.speak(yes ? "On it." : "Okay, cancelled.", speakOpts()); }
      else if (wakeEnabled) setTimeout(() => { try { sendVoiceCommand({ type: "start-wakeword" }); } catch {} }, 400);
      return;
    }
  }
  try {
    const outcome = await voiceTaskRouter.handle(text);
    const response = String(outcome.reply || "Done.");
    sendAssistantEvent("assistant:voice-response", {
      text: response, kind: outcome.kind, transcript: text,
      task: outcome.task || null, result: outcome.result || null,
      awaitingConfirmation: voiceTaskRouter.status().awaitingConfirmation
    });
    if (voiceOutput && response) {
      wakeResumePending = wakeEnabled;
      voiceOutput.speak(response, speakOpts());
      speechStarted = true;
    }
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    sendAssistantEvent("assistant:voice-response", { text: message, kind: "error", transcript: text });
    if (voiceOutput) {
      try {
        wakeResumePending = wakeEnabled;
        voiceOutput.speak(message, speakOpts());
        speechStarted = true;
      } catch {}
    }
  }
  if (wakeEnabled && !speechStarted) {
    setTimeout(() => { try { sendVoiceCommand({ type: "start-wakeword" }); } catch {} }, 400);
  }
}

async function brainOrLocalChat(message) {
  if (brainService && brainService.isReady()) {
    try {
      const outcome = await brainService.ask(message);
      if (outcome?.reply) return { answer: String(outcome.reply), durationMs: 0, instant: false };
    } catch (error) {
      if (!localAI) throw error;
    }
  }
  return localAI.chat(message);
}

/** True for imperative requests ("send a mail to ...", "book a cab") that offline chat can't actually carry out. */
function looksLikeDoThis(text) {
  return /^(?:please\s+)?(?:open|play|search|find|send|book|order|download|install|create|write|edit|make|post|reply|message|call|buy|pay|add|set|turn|go|click|type|fill|check|schedule|upload|share|remind)\b/i.test(String(text).trim()) && String(text).trim().split(/\s+/).length > 3;
}

async function ipcAssistantSubmit(rawMessage) {
  const message = String(rawMessage || "").trim();
  if (!message || message.length > 4000) throw new Error("Enter a message up to 4,000 characters.");
  const utility = assistantUtilities ? assistantUtilities.execute(message) : null;
  if (utility) return { kind: "utility", answer: utility.message };
  // Instant lane: simple "open X" / "search X on YouTube" commands run right away, with no AI round trip.
  const quick = localAgent.fastCommand ? localAgent.fastCommand(message) : null;
  if (quick) {
    const started = Date.now();
    try { const result = await localAgent.run(quick, { confirmed: false }); return { kind: "chat", answer: result.message || "Done.", durationMs: Date.now() - started, instant: true }; }
    catch { /* fall through to the brain */ }
  }
  // With the user's own AI key the brain plans every request (typos, several steps, follow-ups).
  // The phrase matcher below is only the offline fallback.
  if (brainService && brainService.hasOnlineBrain()) {
    try {
      const result = await brainOrLocalChat(message);
      return { kind: "chat", answer: result.answer, durationMs: result.durationMs, instant: result.instant === true };
    } catch (error) {
      if (!/still working/i.test(String(error?.message))) { /* fall through to the offline matcher */ } else throw error;
    }
  }
  try { return { kind: "action", task: message, preview: localAgent.preview(message) }; }
  catch {
    // A real multi-step task with no online brain: say so plainly instead of chatting about it.
    if (looksLikeDoThis(message)) {
      return { kind: "chat", answer: "I can open apps and sites, search, type and press keys offline. For multi-step tasks like this one I need my online brain: add your AI key under Brain, or sign in with a code at miradge.in/link and send the task from your phone.", durationMs: 0, instant: true };
    }
    const result = await brainOrLocalChat(message);
    return { kind: "chat", answer: result.answer, durationMs: result.durationMs, instant: result.instant === true };
  }
}

function sendVoiceCommand(payload) {
  const child = voiceWorker || startVoiceWorker();
  if (!child || child.exitCode !== null || child.killed) {
    throw new Error(voiceWorkerStatus.message || "The offline voice engine is unavailable.");
  }
  child.stdin.write(JSON.stringify(payload) + "\n");
  return { accepted: true };
}

function sendAssistantEvent(channel, payload) {
  for (const target of [windowRef, notchWindow, studioWindow]) {
    if (target && !target.isDestroyed()) target.webContents.send(channel, payload);
  }
}
function placeNotch(width, height) {
  if (!notchWindow || notchWindow.isDestroyed()) return;
  const area = desktopScreen.getPrimaryDisplay().workArea;
  notchWindow.setBounds({ x: Math.round(area.x + (area.width - width) / 2), y: area.y + 10, width, height }, true);
}
function setAssistantExpanded(expanded) {
  assistantExpanded = Boolean(expanded);
  if (!notchWindow || notchWindow.isDestroyed()) return;
  placeNotch(assistantExpanded ? 440 : 220, assistantExpanded ? 560 : 58);
  notchWindow.webContents.send("assistant:expanded", assistantExpanded);
  if (assistantExpanded) notchWindow.focus();
  else notchWindow.blur();
}
function sendAssistantCursorPosition() {
  if (!notchWindow || notchWindow.isDestroyed() || !notchWindow.isVisible()) return;
  const point = desktopScreen.getCursorScreenPoint();
  const bounds = notchWindow.getBounds();
  notchWindow.webContents.send("assistant:cursor-position", {
    x: point.x,
    y: point.y,
    bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
  });
}
function startAssistantCursorTracking() {
  if (notchCursorTimer) return;
  // Read the OS cursor position so the eyes follow the pointer anywhere on the desktop,
  // not only while the assistant window has focus or receives pointer events.
  notchCursorTimer = setInterval(sendAssistantCursorPosition, 33);
  notchCursorTimer.unref?.();
}
function toggleAssistant() {
  if (!notchWindow || notchWindow.isDestroyed()) createNotchWindow();
  if (!notchWindow.isVisible()) { notchWindow.show(); setAssistantExpanded(true); }
  else setAssistantExpanded(!assistantExpanded);
}
function createNotchWindow() {
  if (notchWindow && !notchWindow.isDestroyed()) return notchWindow;
  notchWindow = new BrowserWindow({
    width: 360, height: 76, frame: false, transparent: true, backgroundColor: "#00000000",
    resizable: false, movable: true, minimizable: false, maximizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: true, hasShadow: false, show: false,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webviewTag: false, webSecurity: true, sandbox: true }
  });
  notchWindow.setAlwaysOnTop(true, "screen-saver");
  notchWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  notchWindow.loadFile(path.join(__dirname, "notch.html"));
  notchWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  notchWindow.webContents.on("will-navigate", (event, url) => { if (!isLocalDocumentNavigation(url, notchWindow.webContents.getURL())) event.preventDefault(); });
  notchWindow.once("ready-to-show", () => {
    placeNotch(assistantExpanded ? 440 : 220, assistantExpanded ? 560 : 58);
    notchWindow.showInactive();
    notchWindow.webContents.send("assistant:expanded", assistantExpanded);
  });
  notchWindow.on("closed", () => { notchWindow = null; assistantExpanded = false; });
  return notchWindow;
}
async function sendFileDialog() {
  try {
    if (!fileTransfer) return { ok: false, message: "File send is not ready yet." };
    const picked = await dialog.showOpenDialog({ title: "Send a file to your phone", properties: ["openFile"] });
    if (picked.canceled || !picked.filePaths[0]) return { ok: true, message: "" };
    const sent = await fileTransfer.sendToPhone(picked.filePaths[0]);
    return { ok: true, message: sent.name + " is on its way to " + sent.to + "." };
  } catch (error) { return { ok: false, message: String(error?.message || error) }; }
}
ipcMain.handle("transfer:send-dialog", () => sendFileDialog());
ipcMain.handle("fabric:status", () => ({ state: fabricWorker ? fabricWorker.state() : "idle" }));

function createTray() {
  if (tray) return;
  const icon = nativeImage.createFromDataURL("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAbUlEQVR4nGNgoBAwogscXRH1H58G64hlKHrgHEIacRnERIombICJHNuR9bAgCzonrIOz9y4IwtCETR6nF5AV4xNM14DkDXh0kzQAEKaGRgGQ0qkODNRDABCCS4FHDC7bgAAAABJRU5ErkJggg==");  tray = new Tray(icon);
  tray.setToolTip("MIRADGE Assistant");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open MIRADGE Assistant", click: () => { if (!notchWindow || notchWindow.isDestroyed()) createNotchWindow(); notchWindow.show(); setAssistantExpanded(true); } },
    { label: "Open Studio (build & preview)", click: () => { void createStudioWindow(); } },
    { label: "Open Desktop Workspace", click: () => { if (windowRef && !windowRef.isDestroyed()) { windowRef.show(); windowRef.focus(); } } },
    { label: "Send a file to my phone…", click: async () => { const r = await sendFileDialog(); if (r.message && !r.ok) dialog.showErrorBox("Could not send the file", r.message); else if (r.message && Notification.isSupported()) new Notification({ title: "MIRADGE", body: r.message }).show(); } },
    { type: "separator" }, { label: "Quit MIRADGE", click: () => app.quit() }
  ]));
  tray.on("double-click", toggleAssistant);
}

function showMainWindow() {
  if (!windowRef || windowRef.isDestroyed()) createWindow();
  if (windowRef.isMinimized()) windowRef.restore();
  windowRef.show();
  windowRef.focus();
}
function createWindow() {
  windowRef = new BrowserWindow({
    show: false,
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
  let revealed = false;
  const reveal = () => { if (revealed || startedHidden || !windowRef || windowRef.isDestroyed()) return; revealed = true; windowRef.show(); windowRef.focus(); };
  windowRef.once("ready-to-show", reveal);
  windowRef.webContents.once("did-fail-load", reveal);
  setTimeout(reveal, 5000);
  windowRef.webContents.setWindowOpenHandler(({ url }) => {
    if (isTrustedExternalUrl(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  // The renderer is a local, privileged desktop UI. Never let a link or injected
  // page navigate it away from its packaged document.
  windowRef.webContents.on("will-navigate", (event, url) => {
    if (!isLocalDocumentNavigation(url, windowRef.webContents.getURL())) event.preventDefault();
  });
  windowRef.on("close", (event) => { if (!isQuitting) { event.preventDefault(); windowRef.hide(); } });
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


const STUDIO_PROMPT = [
  "You are inside MIRADGE Studio, a Lovable-style builder. The user builds a website or small app by chatting with you.",
  "FIRST call project_tree to see what already exists. If files exist, this is a CHANGE request: use project_read on the relevant file(s), then project_edit for small targeted edits. NEVER rewrite or recreate files that already work, and keep the user's existing design, content and features unless they ask otherwise.",
  "Only when the project is empty, build it from scratch as plain static files (index.html, style.css, script.js; no build step, no installers) with project_write. Make designs modern, responsive and good-looking, with real copy instead of lorem ipsum.",
  "Keep each file under 60,000 characters. The live preview refreshes automatically and every change is saved as a version the user can restore.",
  "Finish with one or two friendly sentences: what changed, and one suggestion for the next improvement."
].join(" ");
function studioRoot() { return localAgent.projectWorkspace; }
function githubTokenFile() { return path.join(app.getPath("userData"), "brain", "github-token.enc"); }
function loadGithubToken() { try { return safeStorage.isEncryptionAvailable() && fs.existsSync(githubTokenFile()) ? safeStorage.decryptString(fs.readFileSync(githubTokenFile())).trim() : null; } catch { return null; } }
async function createStudioWindow() {
  if (studioWindow && !studioWindow.isDestroyed()) { studioWindow.show(); studioWindow.focus(); return; }
  studioPreview = studioPreview || createPreviewServer({ root: studioRoot() });
  await studioPreview.start();
  studioWindow = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600, backgroundColor: "#09090b", title: "MIRADGE Studio",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webviewTag: false, webSecurity: true, sandbox: true }
  });
  studioWindow.setMenuBarVisibility(false);
  studioWindow.loadFile(path.join(__dirname, "studio.html"));
  studioWindow.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\/(github\.com|[a-z0-9-]+\.github\.io)\//i.test(url)) shell.openExternal(url); return { action: "deny" }; });
  studioWindow.webContents.on("will-navigate", (event, url) => { if (!isLocalDocumentNavigation(url, studioWindow.webContents.getURL())) event.preventDefault(); });
  studioWindow.on("closed", () => { studioWindow = null; });
}
ipcMain.handle("studio:open", async () => { await createStudioWindow(); return true; });
ipcMain.handle("studio:info", async () => ({ root: studioRoot(), previewUrl: studioPreview ? studioPreview.url() : null, hasKey: brainService.status().hasKey }));
ipcMain.handle("studio:tree", async () => { const { listFiles } = require("./github-publisher.cjs"); fs.mkdirSync(studioRoot(), { recursive: true }); return listFiles(studioRoot()).slice(0, 300); });
ipcMain.handle("studio:read", async (_event, rel) => createProjectTools({ root: studioRoot() }).project_read.execute({ path: String(rel || "") }));
function studioHistory() { return require("./studio-history.cjs").createHistory({ projectRoot: studioRoot(), historyDir: path.join(app.getPath("userData"), "studio-history") }); }
ipcMain.handle("studio:ask", async (_event, message) => {
  const text = String(message || "");
  try { studioHistory().snapshot(text); } catch {}
  return brainService.ask(text, { extraSystem: STUDIO_PROMPT });
});
ipcMain.handle("studio:history", async () => studioHistory().list());
ipcMain.handle("studio:restore", async (_event, id) => { studioHistory().restore(String(id || "")); return true; });
ipcMain.handle("studio:action", async (_event, kind) => {
  if (kind === "zip") {
    const { zipProject } = require("./studio-zip.cjs");
    const buffer = zipProject(studioRoot());
    const target = await dialog.showSaveDialog(studioWindow || undefined, { title: "Save your project", defaultPath: path.join(app.getPath("downloads"), "my-miradge-site.zip"), filters: [{ name: "ZIP", extensions: ["zip"] }] });
    if (target.canceled || !target.filePath) return false;
    fs.writeFileSync(target.filePath, buffer);
    shell.showItemInFolder(target.filePath);
    return true;
  }
  if (kind === "folder") { fs.mkdirSync(studioRoot(), { recursive: true }); await shell.openPath(studioRoot()); return true; }
  const dev = createDevTools({ root: studioRoot() });
  if (kind === "vscode") { await dev.open_in_vscode.execute({}); return true; }
  if (kind === "terminal") { await dev.open_terminal.execute({}); return true; }
  throw new Error("Unknown action.");
});
ipcMain.handle("studio:github-status", async () => {
  const token = loadGithubToken();
  if (!token) return { hasToken: false };
  try { return { hasToken: true, login: await createGithubPublisher({ root: studioRoot() }).whoami(token) }; } catch { return { hasToken: false }; }
});
ipcMain.handle("studio:github-forget", async () => { try { fs.rmSync(githubTokenFile(), { force: true }); } catch {} return true; });
ipcMain.handle("studio:publish", async (_event, payload) => {
  const publisher = createGithubPublisher({ root: studioRoot() });
  let token = typeof payload?.token === "string" && payload.token.trim() ? payload.token.trim() : loadGithubToken();
  if (!token) throw new Error("Paste a GitHub token first.");
  const login = await publisher.whoami(token); // rejects bad tokens before anything is stored
  if (payload?.token && safeStorage.isEncryptionAvailable()) { fs.mkdirSync(path.dirname(githubTokenFile()), { recursive: true }); fs.writeFileSync(githubTokenFile(), safeStorage.encryptString(token)); }
  void login;
  return publisher.publish({ token, repo: String(payload?.repo || "") });
});
ipcMain.handle("assistant:pill-menu", () => {
  if (!notchWindow || notchWindow.isDestroyed()) return false;
  Menu.buildFromTemplate([
    { label: "Open MIRADGE window", click: () => { if (!windowRef || windowRef.isDestroyed()) createWindow(); windowRef.show(); windowRef.focus(); } },
    { label: "Open Studio (build & preview)", click: () => { void createStudioWindow(); } },
    { label: "Open composer", click: () => setAssistantExpanded(true) },
    { type: "separator" },
    { label: "Quit MIRADGE", click: () => app.quit() }
  ]).popup({ window: notchWindow });
  return true;
});
ipcMain.handle("assistant:island", async (_event, on) => {
  if (!assistantExpanded) placeNotch(on === true ? 400 : 220, on === true ? 244 : 58);
  return !assistantExpanded;
});
ipcMain.handle("brain:models", async () => ({ recommended: modelManager.recommended(), installedIds: modelManager.installed().map(t => t.id), builtIn: fs.existsSync(localAI.modelPath) }));
ipcMain.handle("brain:download-model", async () => { const t = await modelManager.download(); return { id: t.id, label: t.label }; });
ipcMain.handle("brain:editor-server", async (_event, enable) => {
  if (enable === true) await localApiServer.start();
  else if (enable === false) await localApiServer.stop();
  return localApiServer.info();
});
ipcMain.handle("brain:status", async () => ({ ...brainService.status(), browser: browserBridge ? browserBridge.status() : { running: false, connected: false } }));
ipcMain.handle("brain:ask", async (_event, message) => brainService.ask(String(message || "")));
ipcMain.handle("brain:health", async () => runHealthCheck({
  brainService, browserBridge, isOnline: () => require("electron").net.isOnline(),
  voiceStatus: () => {
    const heard = /Last heard: [“"]([^”"]*)/.exec(String(voiceWorkerStatus.message || ""));
    return { ready: voiceWorkerStatus.modelReady === true || voiceWorkerStatus.installed === true, wakeEnabled: voiceWorkerStatus.wakeWordEnabled === true, lastHeard: heard ? heard[1] : "" };
  }
}));
ipcMain.handle("brain:actions", async (_event, payload) => brainService.recentActions(Number(payload?.limit) || 20));
ipcMain.handle("brain:execution-trace", async (_event, payload) => brainService.recentExecution(Number(payload?.limit) || 50));
ipcMain.handle("brain:execution-verify", async () => brainService.verifyExecutionLedger());
ipcMain.handle("brain:set-execution-mode", async (_event, value) => brainService.setExecutionMode(value));
ipcMain.handle("brain:actions-clear", async () => brainService.clearActions());
ipcMain.handle("brain:approve", async (_event, payload) => brainService.approve(payload?.id, payload?.approved === true));
ipcMain.handle("brain:cancel", async () => { brainService.cancel(); return true; });
const keyText = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
async function addBrainKey(payload) {
  const saved = brainService.saveKey({ provider: keyText(payload?.provider, 40), apiKey: keyText(payload?.apiKey, 400), model: keyText(payload?.model, 80), label: keyText(payload?.label, 40), baseUrl: keyText(payload?.baseUrl, 300) });
  const test = await brainService.testKey(saved.id);
  return { ...brainService.status(), ...brainService.listKeys(), added: saved.id, test };
}
ipcMain.handle("brain:save-key", async (_event, payload) => addBrainKey(payload));
ipcMain.handle("brain:key-add", async (_event, payload) => addBrainKey(payload));
ipcMain.handle("brain:keys", async () => ({ ...brainService.status(), ...brainService.listKeys() }));
ipcMain.handle("brain:key-remove", async (_event, id) => { brainService.removeKey(keyText(id, 80)); return { ...brainService.status(), ...brainService.listKeys() }; });
ipcMain.handle("brain:key-move", async (_event, id, direction) => { brainService.moveKey(keyText(id, 80), direction); return { ...brainService.status(), ...brainService.listKeys() }; });
ipcMain.handle("brain:key-test", async (_event, id) => { if (id) await brainService.testKey(keyText(id, 80)); else await brainService.testAllKeys(); return { ...brainService.status(), ...brainService.listKeys() }; });
ipcMain.handle("brain:clear-key", async () => { brainService.clearKey(); return brainService.status(); });
ipcMain.handle("assistant:submit", async (_event, rawMessage) => ipcAssistantSubmit(rawMessage));
ipcMain.handle("assistant:confirm", async (_event, task) => localAgent.run(String(task || ""), { confirmed: true }));
ipcMain.handle("assistant:status", () => ({ local: localAI ? localAI.status() : null, utilities: assistantUtilities ? { todos: assistantUtilities.state.todos.filter(x => !x.completedAt).length, reminders: assistantUtilities.state.reminders.length } : null, cloud: { status: agentStatus, signedIn: Boolean(loadToken()), error: lastError } }));
ipcMain.handle("assistant:toggle", () => { toggleAssistant(); return { expanded: assistantExpanded }; });
ipcMain.handle("assistant:expand", (_event, expanded) => { setAssistantExpanded(expanded); return { expanded: assistantExpanded }; });
ipcMain.handle("assistant:workspace", () => { if (!windowRef || windowRef.isDestroyed()) createWindow(); windowRef.show(); windowRef.focus(); return { opened: true }; });

ipcMain.handle("voice:status", () => ({ ...voiceWorkerStatus, output: voiceOutput ? voiceOutput.status() : { speaking: false } }));
ipcMain.handle("voice:speak", (_event, text) => voiceOutput.speak(String(text || ""), speakOpts()));
ipcMain.handle("voice:get-persona", () => ({ persona: personaPref, options: listPersonas() }));
ipcMain.handle("voice:set-persona", (_event, id) => { personaPref = normalizePersonaId(id); personaChosen = true; saveVoicePrefs(); return { persona: personaPref }; });
ipcMain.handle("voice:stop-speaking", () => voiceOutput.stop());
ipcMain.handle("voice:download", () => sendVoiceCommand({ type: "download" }));
ipcMain.handle("voice:enable-hotkeys", () => sendVoiceCommand({ type: "enable-hotkeys" }));
ipcMain.handle("voice:disable-hotkeys", () => sendVoiceCommand({ type: "disable-hotkeys" }));
ipcMain.handle("voice:set-always", (_event, enabled) => ({ alwaysListen: setAlwaysListen(enabled === true) }));
ipcMain.handle("voice:get-always", () => ({ alwaysListen: alwaysListenPref }));
ipcMain.handle("voice:start-wakeword", () => sendVoiceCommand({ type: "start-wakeword" }));
ipcMain.handle("voice:stop-wakeword", () => sendVoiceCommand({ type: "stop-wakeword" }));
ipcMain.handle("voice:start-capture", (_event, mode) => sendVoiceCommand({ type: "start-capture", mode }));
ipcMain.handle("voice:stop-capture", () => sendVoiceCommand({ type: "stop-capture" }));
ipcMain.handle("voice:start-teleprompter", (_event, script) => sendVoiceCommand({ type: "start-teleprompter", script: String(script || "").slice(0, 20000) }));
ipcMain.handle("voice:stop-teleprompter", () => sendVoiceCommand({ type: "stop-teleprompter" }));

ipcMain.handle("agent:signIn", () => startDesktopSignIn());
// Natural-sounding replies: the PC asks MIRADGE's voice service, using this PC's own device token. Null means "use the system voice".
// Delivery style from how the reply reads: playful and dry, excited, calm, or warm by default.
function moodFor(text) {
  const t = String(text || "").toLowerCase();
  if (/!{1}|\b(done|nice|awesome|great|got it|finished)\b/.test(t)) return "excited";
  if (/\b(sir|obviously|naturally|of course|as you wish|shocking|surprise)\b/.test(t)) return "dry";
  if (/\b(sorry|couldn't|can't|unable|error|failed|careful)\b/.test(t)) return "calm";
  return "warm";
}
ipcMain.handle("voice:speakNatural", async (_event, text) => {
  const token = loadToken();
  const clean = String(text || "").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!token || !clean) return null;
  try {
    const response = await fetch(BASE_URL + "/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ text: clean, voice: "george", mood: moodFor(clean) }),
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    return typeof data?.audio === "string" && data.audio.startsWith("data:audio/") ? data.audio : null;
  } catch { return null; }
});
ipcMain.handle("agent:signInCode", () => startDesktopCodeSignIn());
ipcMain.handle("agent:signOut", () => signOutDesktop());
ipcMain.handle("agent:start", () => {
  const token = loadToken();
  if (!token) throw new Error("Sign in to MIRADGE before starting Cloud Mode.");
  startAgent(token);
  return { status: agentStatus };
});
ipcMain.handle("agent:stop", () => { stopAgent(); return { status: agentStatus }; });
ipcMain.handle("agent:status", () => ({
  status: agentStatus,
  error: lastError,
  logs: logBuffer.slice(-2500),
  signedIn: Boolean(loadToken())
}));
ipcMain.handle("agent:openWeb", () => shell.openExternal(BASE_URL));


if (hasSingleInstanceLock) {
  app.on("second-instance", (_event, commandLine) => {
    const url = commandLine.find(value => String(value).toLowerCase().startsWith("miradge://"));
    if (url) receiveProtocolUrl(url);
    showMainWindow();
    if (!notchWindow || notchWindow.isDestroyed()) createNotchWindow();
    if (!notchWindow.isVisible()) notchWindow.showInactive();
    setAssistantExpanded(true);
  });
}
app.on("open-url", (event, url) => { event.preventDefault(); receiveProtocolUrl(url); });

app.whenReady().then(() => {
  app.setAsDefaultProtocolClient("miradge");
  // The local assistant requests microphone access only from its packaged
  // renderer, after the user presses the microphone control.
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const localRenderer = webContents.getURL().startsWith("file://");
    const audioRequest = permission === "media" && Array.isArray(details?.mediaTypes) && details.mediaTypes.includes("audio");
    callback(localRenderer && audioRequest);
  });
  // Initialize the local model service before the renderer can invoke its IPC handlers.
  // Local chat events are delivered only to the local desktop window; no cloud API is involved.
  guard("local-agent", () => { localAgent = new LocalAgent({ app, shell, captureScreen: capturePrimaryScreen }); });
  guard("utilities", () => { assistantUtilities = new AssistantUtilities({
    userDataPath: app.getPath("userData"),
    notify: (title, body) => {
      if (Notification.isSupported()) new Notification({ title, body }).show();
      sendAssistantEvent("assistant:notification", { title, body });
    }
  }); });
  guard("file-transfer", () => {
    fileTransfer = createFileTransfer({
      getToken: () => loadToken(), baseUrl: BASE_URL, downloadDir: path.join(app.getPath("downloads"), "MIRADGE"),
      onReceived: (file, name) => {
        if (Notification.isSupported()) { const n = new Notification({ title: "File from your phone", body: name + " saved to Downloads/MIRADGE" }); n.on("click", () => shell.showItemInFolder(file)); n.show(); }
      },
    });
    fileTransfer.start();
  });
  guard("fabric-worker", () => {
    fabricWorker = createFabricWorker({
      getToken: () => loadToken(), baseUrl: BASE_URL,
      runGoal: async (goal) => {
        // Tasks from the phone run through the same brain and the same safety rules as a typed request.
        const out = await ipcAssistantSubmit(goal);
        if (out && out.kind === "action") return "This step needs your OK on the PC. Open MIRADGE there and confirm it.";
        return (out && (out.answer || out.message)) || "Done.";
      },
      onTask: (goal) => { logStartup("task from phone: " + goal.slice(0, 80)); },
    });
    fabricWorker.start();
  });
  guard("local-ai", () => { localAI = new LocalAI({
    app,
    send: (event) => {
      sendAssistantEvent("local-ai:event", event);
    }
  }); });
  guard("models", () => {
    const modelsDir = path.join(app.getPath("userData"), "models");
    modelManager = createModelManager({
      modelsDir, totalRam: require("node:os").totalmem(),
      onProgress: (p) => sendAssistantEvent("assistant:brain-model", p)
    });
    localGenerateGetter = createLocalGenerate({ loadModelPath: async () => {
      const best = modelManager.bestInstalledPath() || (fs.existsSync(localAI.modelPath) ? localAI.modelPath : null);
      if (!best) throw new Error("Download an offline model first so I can think without internet.");
      return best;
    } });
    localApiServer = createLocalApiServer({
      token: (() => { const f = path.join(app.getPath("userData"), "brain", "local-api-token.txt"); try { return fs.readFileSync(f, "utf8").trim() || undefined; } catch { const t = require("node:crypto").randomBytes(24).toString("hex"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return t; } })(),
      getGenerate: localGenerateGetter
    });
  });
  guard("brain", () => {
    const brainDir = path.join(app.getPath("userData"), "brain");
    const extensionBridge = createBrowserBridge();
    extensionBridge.start().catch((error) => console.warn("Browser bridge unavailable:", error?.message || error));
    // The agent has its own built-in browser; the Chrome extension is optional and used only when connected.
    browserBridge = createBrowserRouter({ extension: extensionBridge, inApp: createInAppBrowser({ BrowserWindow, session }) });
    brainService = createBrainService({
      phoneTools: createPhoneTools({ getToken: () => loadToken(), baseUrl: BASE_URL, getFileTransfer: () => fileTransfer }),
      localAgent,
      browserBridge,
      actionLog: createActionLog({ file: path.join(brainDir, "action-log.jsonl") }),
      executionLedger: createExecutionLedger({ file: path.join(brainDir, "execution-ledger.jsonl") }),
      executionModeFile: path.join(brainDir, "execution-mode.json"),
      getScreenSize: () => { const size = desktopScreen.getPrimaryDisplay().size; return { w: size.width, h: size.height }; },
      keys: createKeyStore({ dir: brainDir, safeStorage }),
      getPersonaText: () => getPersona(personaPref).text,
      isOnline: () => require("electron").net.isOnline(),
      memory: createFileMemory(path.join(brainDir, "memory.json")),
      // Offline brain uses the best installed model this PC's RAM allows (falls back to the built-in 0.5B).
      getLocalGenerate: localGenerateGetter,
      send: (channel, payload) => {
        sendAssistantEvent("assistant:" + channel.replace(":", "-"), payload);
        if (channel === "brain:approval" && voiceOutput) { try { voiceOutput.speak((payload.say ? String(payload.say).slice(0, 160) + " " : "") + "Say yes or no, or tap approve.", speakOpts()); } catch {} }
      }
    });
  });
  loadVoicePrefs();
  guard("voice-router", () => { voiceTaskRouter = createVoiceTaskRouter({
    useBrain: () => Boolean(brainService && brainService.hasOnlineBrain()),
    fast: (text) => localAgent.fastCommand(text),
    preview: (task) => localAgent.preview(task),
    run: (task, options) => localAgent.run(task, options),
    chat: async (message) => {
      const utility = assistantUtilities ? assistantUtilities.execute(message) : null;
      if (utility) return utility.message;
      const result = await brainOrLocalChat(message);
      return String(result.answer || "");    }
  });
  voiceOutput = createVoiceOutput({ onComplete: () => {
    if (!wakeResumePending || isQuitting) return;
    wakeResumePending = false;
    setTimeout(() => { try { sendVoiceCommand({ type: "start-wakeword" }); } catch {} }, 350);
  } });
  });
  guard("voice-worker", () => startVoiceWorker());
  guard("window", () => createWindow());
  guard("assistant", () => createNotchWindow());
  guard("tray", () => createTray());
  if (startupProblems.length && !startedHidden) {
    dialog.showMessageBox({ type: "warning", title: "MIRADGE", message: "MIRADGE opened, but some parts could not start.", detail: startupProblems.join("\n") + "\n\nDetails: " + path.join(app.getPath("userData"), "startup.log") }).catch(() => {});
  }
  // First run only: look at the PC (names and counts only) and greet in the chosen persona's voice.
  if (!greetedPref) setTimeout(() => {
    try {
      const text = buildGreeting(scanPc(), { persona: personaPref });
      greetedPref = true; saveVoicePrefs();
      sendAssistantEvent("assistant:greeting", { text });
      if (voiceOutput) voiceOutput.speak(text, speakOpts());
    } catch {}
  }, 6000);
  startAssistantCursorTracking();
  globalShortcut.register("Alt+Space", toggleAssistant);
  // Quick mute for always-listening: Ctrl+Alt+M pauses or resumes it without changing the saved setting.
  globalShortcut.register("CommandOrControl+Alt+M", () => { try { const on = !(voiceWorkerStatus.alwaysListen === true); sendVoiceCommand({ type: "set-always", enabled: on }); sendAssistantEvent("assistant:voice-event", { type: "status", status: { ...voiceWorkerStatus, alwaysListen: on }, message: on ? "Always listening resumed." : "Always listening paused." }); } catch {} });
  globalShortcut.register("CommandOrControl+Shift+Space", toggleAssistant);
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
  // Cloud Mode never starts automatically. Local assistant startup must not depend on sign-in or pairing.
  if (pendingProtocolUrl) { const url = pendingProtocolUrl; pendingProtocolUrl = null; void handleDesktopAuthCallback(url); }
  app.setLoginItemSettings({ openAtLogin: true });
  app.on("activate", () => { if (windowRef && !windowRef.isDestroyed()) { windowRef.show(); windowRef.focus(); } else createWindow(); });
});
let quittingAfterLocalCleanup = false;
app.on("before-quit", (event) => {
  isQuitting = true;
  if (notchCursorTimer) clearInterval(notchCursorTimer);
  notchCursorTimer = null;
  stopAgent();
  if (voiceOutput) voiceOutput.stop();
  if (voiceWorker) {
    try { voiceWorker.stdin.write(JSON.stringify({ type: "shutdown" }) + "\n"); } catch {}
    try { voiceWorker.kill(); } catch {}
    voiceWorker = null;
  }
  if (assistantUtilities) assistantUtilities.dispose();
  if (!localAI || quittingAfterLocalCleanup) return;
  event.preventDefault();
  quittingAfterLocalCleanup = true;
  localAI.dispose()
    .catch((error) => console.error("[MIRADGE local AI] Native resource cleanup failed.", error))
    .finally(() => app.quit());
});
app.on("will-quit", () => { globalShortcut.unregisterAll(); try { localApiServer?.stop(); studioPreview?.stop(); browserBridge?.stop(); } catch {} });
app.on("window-all-closed", () => { /* Keep the tray and floating assistant available. */ });