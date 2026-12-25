"use strict";
const crypto = require("node:crypto");
// Wires the brain to the desktop: key storage (on-device), online/offline switching, approvals,
// small on-disk memory, and an offline model loader. Electron/OS pieces are injected for tests.
const fs = require("node:fs");
const path = require("node:path");
const { createBrain, RISK } = require("./agent-brain.cjs");
const { createExecutionEngine, MODES, normalizeMode } = require("./agent-execution.cjs");
const { createLocalTools } = require("./brain-tools.cjs");
const { createProjectTools, createVisionTool, createDevTools } = require("./brain-pro-tools.cjs");
const { createPhoneTools } = require("./phone-tools.cjs");
const { createBrowserTools, BROWSER_GUIDANCE } = require("./brain-browser-tools.cjs");
const { createDesktopTools, DESKTOP_GUIDANCE } = require("./brain-desktop-tools.cjs");
const { createKeyStore: createVaultStore } = require("./brain-keys.cjs");
const { PROVIDERS, detectProvider, createCloudLLM, createSwitchingLLM, createLocalLLM, chooseLocalTier } = require("./brain-llm.cjs");

// API keys live only in OS-encrypted storage on this PC (see brain-keys.cjs); the renderer never receives them back.
function createKeyStore({ dir, safeStorage }) { return createVaultStore({ dir, safeStorage, providers: PROVIDERS }); }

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

function createBrainService({ phoneTools = null, desktopTools = process.platform === "win32" ? createDesktopTools() : null, getPersonaText = null, localAgent, keys, isOnline, getScreenSize = null, getLocalGenerate = null, memory = null, send = () => {}, userName = "", browserBridge = null, actionLog = null, executionLedger = null, executionModeFile = null }) {
  let mode = "idle";
  let executionMode = "drive";
  if (executionModeFile) { try { executionMode = normalizeMode(JSON.parse(fs.readFileSync(executionModeFile, "utf8")).mode); } catch (error) { if (error.code !== "ENOENT") executionMode = "guide"; } }
  let running = null; // { controller }
  const pending = new Map();
  let nextId = 1;

  const localLLM = getLocalGenerate ? createLocalLLM({ generate: async (prompt, opts) => (await getLocalGenerate())(prompt, opts) }) : null;
  const llm = createSwitchingLLM({ getConfig: () => keys.load(), getConfigs: () => (keys.loadAll ? keys.loadAll() : [keys.load()].filter(Boolean)), onKeyResult: (id, ok, msg, cd) => keys.markResult?.(id, ok, msg, cd), isOnline, localLLM, onMode: m => { if (m !== mode) { mode = m; send("brain:mode", { mode }); } } });

  const baseTools = {
    ...createLocalTools(localAgent),
    ...(browserBridge ? createBrowserTools({ bridge: browserBridge }) : {}),
    ...(desktopTools || {}),
    ...(phoneTools || {}),
    ...(localAgent.projectWorkspace ? createProjectTools({ root: localAgent.projectWorkspace }) : {}),
    ...(localAgent.projectWorkspace ? createDevTools({ root: localAgent.projectWorkspace }) : {}),
    ...(localAgent.captureScreen ? createVisionTool({
      captureScreen: () => localAgent.captureScreen(), getConfig: () => keys.load(), isOnline,
      getScreenSize: getScreenSize || undefined,
      click: (x, y, double) => localAgent.run((double ? "double click " : "click ") + x + "," + y, { confirmed: true })
    }) : {})
  };
  const requestApproval = (request) => new Promise(resolve => {
    const id = String(nextId++);
    pending.set(id, resolve);
    send("brain:approval", { id, tool: request.tool, say: request.reason || request.say || "", description: request.description || "", args: request.args });
  });
  const executionEngine = createExecutionEngine({
    tools: baseTools,
    requestApproval,
    ledger: executionLedger,
    observe: localAgent.captureScreen ? async ({ signal }) => {
      if (signal?.aborted) throw new Error("Cancelled before screen observation.");
      const shot = await localAgent.captureScreen();
      const data = typeof shot === "string" ? shot : shot?.toDataURL?.();
      if (typeof data !== "string" || !data.startsWith("data:image/")) throw new Error("Screen observation was unavailable.");
      return { kind: "screen-fingerprint", sha256: crypto.createHash("sha256").update(data).digest("hex"), capturedAt: Date.now() };
    } : null,
    onEvent: event => { try { actionLog?.event({ state: event.event, ...event }); } catch {} send("brain:execution", event); },
    releaseAll: async () => { try { localAgent.releaseAll?.(); } catch {} }
  });
  const tools = {
    ...baseTools,
    execute_plan: {
      risk: RISK.READ,
      description: "Execute a structured multi-step plan in one orchestration run. Use for tasks with multiple actions. Independent read-only checks may run concurrently; dependent steps run in order. Every state-changing action is gated and every result is recorded. A task is not reported as verified unless a post-action verifier confirms it.",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string", minLength: 1, maxLength: 500 },
          steps: {
            type: "array", minItems: 1, maxItems: 12,
            items: {
              type: "object", additionalProperties: false,
              properties: {
                id: { type: "string", pattern: "^[a-z][a-z0-9_]{1,48}$" },
                tool: { type: "string", enum: Object.keys(baseTools) },
                args: { type: "object" },
                reason: { type: "string", maxLength: 300 },
                dependsOn: { type: "array", items: { type: "string" } }
              },
              required: ["tool", "args"]
            }
          }
        },
        required: ["summary", "steps"],
        additionalProperties: false
      },
      validate: args => { executionEngine.validate(args); return args; },
      execute: async (args, ctx) => JSON.stringify(await executionEngine.run(args, { signal: ctx?.signal, mode: executionMode, context: { goal: ctx?.goal || "" } })),
      verify: (_args, result) => { try { const outcome = JSON.parse(String(result)); const statuses = (outcome.steps || []).map(step => step.status); if (statuses.includes("guided")) return { ok: false, status: "guided" }; if (statuses.includes("preview")) return { ok: false, status: "preview" }; return { ok: outcome.ok === true, completed: outcome.completed === true, verified: outcome.verified === true, unverified: outcome.unverified || 0 }; } catch { return false; } }
    }
  };

  const brain = createBrain({
    llm,
    ...(getPersonaText ? { persona: () => getPersonaText() } : {}),
    tools,
    getExecutionMode: () => executionMode,
    // Local models on a CPU can take minutes for the first reply (model load + generation).
    limits: { llmTimeoutMs: 240000, toolTimeoutMs: 90000, maxSteps: 30 },
    memory,
    onEvent: event => { try { actionLog?.event(event); } catch {} send("brain:event", event); },
    requestApproval
  });

  return {
    status() {
      const cfg = keys.load();
      return { hasKey: Boolean(cfg), provider: cfg?.provider || null, keyCount: keys.count ? keys.count() : (cfg ? 1 : 0), localReady: Boolean(localLLM), mode, executionMode, executionModes: MODES, ledger: executionLedger?.status?.() || null, running: Boolean(running), recommendedLocal: chooseLocalTier() };
    },
    async ask(goal, options = {}) {
      if (running) throw new Error("I'm still working on your last request. Cancel it first or wait a moment.");
      const controller = new AbortController();
      running = { controller };
      actionLog?.startRun(goal, options.source || "text");
      let ledgerStarted = false;
      let outcome = { ok: false, reply: "Stopped before finishing." };
      try {
        const activeConfig = keys.load();
        if (executionLedger) { executionLedger.startRun(goal, options.source || "text", { provider: activeConfig?.provider || (localLLM ? "local" : "none"), model: activeConfig?.model || chooseLocalTier().id }); ledgerStarted = true; }
        outcome = await brain.run(String(goal || ""), { signal: controller.signal, userName, extraSystem: [options.extraSystem || "", browserBridge ? BROWSER_GUIDANCE : "", desktopTools ? DESKTOP_GUIDANCE : ""].filter(Boolean).join("\n") });
        return outcome;
      } catch (error) { outcome = { ok: false, reply: String(error?.message || error) }; throw error; }
      finally { actionLog?.endRun(outcome); if (ledgerStarted) { try { executionLedger.endRun({ ...outcome, durationMs: outcome.durationMs }); } catch {} } running = null; for (const resolve of pending.values()) resolve(false); pending.clear(); }
    },
    recentActions(limit) { return actionLog ? actionLog.recent(limit) : []; },
    recentExecution(limit) { return executionLedger ? executionLedger.recent(limit) : []; },
    verifyExecutionLedger() { return executionLedger?.verify?.() || { ok: true, records: 0 }; },
    setExecutionMode(value) {
      const next = normalizeMode(value);
      if (executionModeFile) {
        fs.mkdirSync(path.dirname(executionModeFile), { recursive: true });
        const temp = executionModeFile + ".tmp";
        fs.writeFileSync(temp, JSON.stringify({ mode: next, updatedAt: Date.now() }), { mode: 0o600 });
        fs.renameSync(temp, executionModeFile);
      }
      executionMode = next;
      send("brain:execution-mode", { executionMode });
      return executionMode;
    },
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
    saveKey: cfg => { const provider = detectProvider(cfg.apiKey, cfg.provider); return { provider, id: keys.save({ ...cfg, provider }) }; },
    listKeys() { return { keys: keys.list ? keys.list() : [], providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, model: p.model, needsBaseUrl: Boolean(p.needsBaseUrl) })) }; },
    removeKey: (id) => keys.remove(String(id || "")),
    moveKey: (id, direction) => keys.move(String(id || ""), direction === "up" ? "up" : "down"),
    // One tiny request so the user learns immediately whether the key works.
    async testKey(id = null) {
      const targets = id ? [keys.get(String(id))].filter(Boolean) : keys.loadAll ? keys.loadAll().slice(0, 1) : [keys.load()].filter(Boolean);
      if (!targets.length) return { ok: false, message: "No key saved." };
      const cfg = targets[0];
      try {
        const llm = createCloudLLM(cfg);
        await llm({ system: "Reply with the single word ok.", messages: [{ role: "user", content: "ping" }], tools: [], signal: AbortSignal.timeout(20000) });
        keys.markResult?.(cfg.id, true, "");
        return { ok: true, message: "Key works." };
      } catch (e) { const m = String(e?.message || e); keys.markResult?.(cfg.id, false, m, 0); return { ok: false, message: m }; }
    },
    // Tests every saved key once so the list shows which are alive.
    async testAllKeys() { const out = []; for (const k of keys.list ? keys.list() : []) out.push({ id: k.id, ...(await this.testKey(k.id)) }); return out; },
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
