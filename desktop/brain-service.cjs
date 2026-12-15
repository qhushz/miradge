"use strict";
// Wires the brain to the desktop: key storage (on-device), online/offline switching, approvals,
// small on-disk memory, and an offline model loader. Electron/OS pieces are injected for tests.
const fs = require("node:fs");
const path = require("node:path");
const { createBrain } = require("./agent-brain.cjs");
const { createLocalTools } = require("./brain-tools.cjs");
const { createProjectTools, createVisionTool, createDevTools } = require("./brain-pro-tools.cjs");
const { createBrowserTools, BROWSER_GUIDANCE } = require("./brain-browser-tools.cjs");
const { PROVIDERS, detectProvider, createCloudLLM, createSwitchingLLM, createLocalLLM, chooseLocalTier } = require("./brain-llm.cjs");

// API keys live only in OS-encrypted storage on this PC; the renderer never receives them back.
function createKeyStore({ dir, safeStorage }) {
  const file = path.join(dir, "brain-provider.enc");
  const metaFile = path.join(dir, "brain-provider.json");
  return {
    save({ provider, apiKey, model }) {
      if (!PROVIDERS[provider]) throw new Error("Choose a supported provider.");
      const key = String(apiKey || "").trim();
      if (key.length < 8 || key.length > 400 || /\s/.test(key)) throw new Error("That API key does not look valid.");
      if (!safeStorage.isEncryptionAvailable()) throw new Error("Secure credential storage is unavailable on this device, so the key was not saved.");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, safeStorage.encryptString(key));
      fs.writeFileSync(metaFile, JSON.stringify({ provider, model: String(model || "").slice(0, 80) }));
    },
    load() {
      try {
        if (!safeStorage.isEncryptionAvailable() || !fs.existsSync(file)) return null;
        const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
        if (!PROVIDERS[meta.provider]) return null;
        return { provider: meta.provider, model: meta.model || "", apiKey: safeStorage.decryptString(fs.readFileSync(file)).trim() };
      } catch { return null; }
    },
    clear() { for (const f of [file, metaFile]) { try { fs.rmSync(f, { force: true }); } catch {} } }
  };
}

function createFileMemory(file, maxFacts = 40) {
  const read = () => { try { const v = JSON.parse(fs.readFileSync(file, "utf8")); return Array.isArray(v) ? v.filter(x => typeof x === "string") : []; } catch { return []; } };
  return {
    recall: () => read().slice(-12),
    remember: (facts) => {
      const merged = [...new Set([...read(), ...facts.map(f => String(f).slice(0, 200))])].slice(-maxFacts);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(merged));
    },
    clear: () => { try { fs.rmSync(file, { force: true }); } catch {} }
  };
}

function createBrainService({ localAgent, keys, isOnline, getScreenSize = null, getLocalGenerate = null, memory = null, send = () => {}, userName = "", browserBridge = null, actionLog = null }) {
  let mode = "idle";
  let running = null; // { controller }
  const pending = new Map();
  let nextId = 1;

  const localLLM = getLocalGenerate ? createLocalLLM({ generate: async (prompt, opts) => (await getLocalGenerate())(prompt, opts) }) : null;
  const llm = createSwitchingLLM({ getConfig: () => keys.load(), isOnline, localLLM, onMode: m => { if (m !== mode) { mode = m; send("brain:mode", { mode }); } } });

  const brain = createBrain({
    llm,
    tools: {
      ...createLocalTools(localAgent),
      ...(browserBridge ? createBrowserTools({ bridge: browserBridge }) : {}),
      ...(localAgent.projectWorkspace ? createProjectTools({ root: localAgent.projectWorkspace }) : {}),
      ...(localAgent.projectWorkspace ? createDevTools({ root: localAgent.projectWorkspace }) : {}),
      ...(localAgent.captureScreen ? createVisionTool({
        captureScreen: () => localAgent.captureScreen(), getConfig: () => keys.load(), isOnline,
        getScreenSize: getScreenSize || undefined,
        click: (x, y, double) => localAgent.run((double ? "double click " : "click ") + x + "," + y, { confirmed: true })
      }) : {})
    },
    // Local models on a CPU can take minutes for the first reply (model load + generation).
    limits: { llmTimeoutMs: 240000, toolTimeoutMs: 90000, maxSteps: 30 },
    memory,
    onEvent: event => { try { actionLog?.event(event); } catch {} send("brain:event", event); },
    requestApproval: (request) => new Promise(resolve => {
      const id = String(nextId++);
      pending.set(id, resolve);
      send("brain:approval", { id, tool: request.tool, say: request.say, description: request.description, args: request.args });
    })
  });

  return {
    status() {
      const cfg = keys.load();
      return { hasKey: Boolean(cfg), provider: cfg?.provider || null, localReady: Boolean(localLLM), mode, running: Boolean(running), recommendedLocal: chooseLocalTier() };
    },
    async ask(goal, options = {}) {
      if (running) throw new Error("I'm still working on your last request. Cancel it first or wait a moment.");
      const controller = new AbortController();
      running = { controller };
      actionLog?.startRun(goal, options.source || "text");
      let outcome = { ok: false, reply: "Stopped before finishing." };
      try { outcome = await brain.run(String(goal || ""), { signal: controller.signal, userName, extraSystem: [options.extraSystem || "", browserBridge ? BROWSER_GUIDANCE : ""].filter(Boolean).join("\n") }); return outcome; }
      catch (error) { outcome = { ok: false, reply: String(error?.message || error) }; throw error; }
      finally { actionLog?.endRun(outcome); running = null; for (const resolve of pending.values()) resolve(false); pending.clear(); }
    },
    toolNames() { return Object.keys(tools); },
    recentActions(limit) { return actionLog ? actionLog.recent(limit) : []; },
    clearActions() { actionLog?.clear(); return true; },
    approve(id, approved) {
      const resolve = pending.get(String(id));
      if (!resolve) return false;
      pending.delete(String(id));
      resolve(approved === true);
      return true;
    },
    // Lets a spoken "yes"/"no" answer the oldest waiting approval.
    answerLatest(approved) { const id = pending.keys().next().value; return id === undefined ? false : this.approve(id, approved); },
    hasPendingApproval() { return pending.size > 0; },
    cancel() { running?.controller.abort(); for (const resolve of pending.values()) resolve(false); pending.clear(); },
    // True when the user's own AI key is saved and the PC is online: the brain should plan every request.
    hasOnlineBrain() { try { return Boolean(keys.load()) && Boolean(isOnline()); } catch { return false; } },
    isReady() { return Boolean(keys.load()) || Boolean(localLLM); },
    saveKey: cfg => { const provider = detectProvider(cfg.apiKey, cfg.provider); keys.save({ ...cfg, provider }); return provider; },
    // One tiny request so the user learns immediately whether the key works.
    async testKey() {
      const cfg = keys.load();
      if (!cfg) return { ok: false, message: "No key saved." };
      try {
        const llm = createCloudLLM(cfg);
        await llm({ system: "Reply with the single word ok.", messages: [{ role: "user", content: "ping" }], tools: [], signal: AbortSignal.timeout(20000) });
        return { ok: true, message: "Key works." };
      } catch (e) { return { ok: false, message: String(e?.message || e) }; }
    },
    clearKey: () => keys.clear()
  };
}

// Offline generation with node-llama-cpp. JSON-schema grammar guarantees parseable tool calls.
function createLocalGenerate({ loadModelPath }) {
  let state = null;
  return async function getGenerate() {
    if (!state) {
      const modelPath = await loadModelPath();
      const { getLlama, LlamaChatSession } = await import("node-llama-cpp");
      const llama = await getLlama();
      const model = await llama.loadModel({ modelPath });
      const context = await model.createContext({ contextSize: 4096, sequences: 2 });
      state = { llama, model, context, LlamaChatSession };
    }
    return async (prompt, { grammarSchema, signal } = {}) => {
      const sequence = state.context.getSequence();
      try {
        const session = new state.LlamaChatSession({ contextSequence: sequence });
        const grammar = grammarSchema ? await state.llama.createGrammarForJsonSchema(grammarSchema) : undefined;
        return await session.prompt(prompt, { grammar, maxTokens: 400, temperature: 0.2, signal });
      } finally { sequence.dispose(); }
    };
  };
}

module.exports = { createKeyStore, createFileMemory, createBrainService, createLocalGenerate };
