"use strict";
// Online/offline model selection for the agent brain.
//  - Online: the user's own API key (kept on this PC) goes straight to their provider.
//  - Offline: a local GGUF model driven with grammar-constrained JSON so a small model still
//    produces valid tool calls. If the cloud call fails for network reasons we fall back to local.
const os = require("node:os");
const { createOpenAICompatibleLLM, createAnthropicLLM } = require("./agent-brain.cjs");

const oa = (label, baseUrl, model, extra = {}) => ({ label, baseUrl, model, kind: "openai", ...extra });
// Every provider here speaks the OpenAI-style chat API except Anthropic. Each key can override the model.
const PROVIDERS = Object.freeze({
  openai: oa("OpenAI", "https://api.openai.com/v1", "gpt-4o-mini"),
  anthropic: { label: "Anthropic (Claude)", baseUrl: "https://api.anthropic.com/v1", model: "claude-haiku-4-5", kind: "anthropic" },
  gemini: oa("Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-flash"),
  deepseek: oa("DeepSeek", "https://api.deepseek.com", "deepseek-chat"),
  mistral: oa("Mistral", "https://api.mistral.ai/v1", "mistral-small-latest"),
  groq: oa("Groq", "https://api.groq.com/openai/v1", "llama-3.3-70b-versatile"),
  cerebras: oa("Cerebras", "https://api.cerebras.ai/v1", "llama-3.3-70b"),
  openrouter: oa("OpenRouter", "https://openrouter.ai/api/v1", "openai/gpt-4o-mini"),
  xai: oa("xAI (Grok)", "https://api.x.ai/v1", "grok-3-mini"),
  together: oa("Together AI", "https://api.together.xyz/v1", "meta-llama/Llama-3.3-70B-Instruct-Turbo"),
  fireworks: oa("Fireworks AI", "https://api.fireworks.ai/inference/v1", "accounts/fireworks/models/llama-v3p3-70b-instruct"),
  sambanova: oa("SambaNova", "https://api.sambanova.ai/v1", "Meta-Llama-3.3-70B-Instruct"),
  nvidia: oa("NVIDIA Nemotron (NIM)", "https://integrate.api.nvidia.com/v1", "nvidia/nemotron-3.5-lightning-30b-a3b"),
  hyperbolic: oa("Hyperbolic", "https://api.hyperbolic.xyz/v1", "meta-llama/Llama-3.3-70B-Instruct"),
  cohere: oa("Cohere", "https://api.cohere.ai/compatibility/v1", "command-a-03-2025"),
  moonshot: oa("Moonshot (Kimi)", "https://api.moonshot.ai/v1", "kimi-k2-0905-preview"),
  qwen: oa("Alibaba Qwen", "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", "qwen-plus"),
  custom: oa("Custom (any OpenAI-compatible API)", "", "", { needsBaseUrl: true })
});

// Pick the strongest local model the PC can run comfortably. Sizes are approximate Q4 GGUF files.
const LOCAL_TIERS = Object.freeze([
  { id: "coder-7b", minRamGb: 12, label: "Qwen2.5-Coder 7B", approxGb: 4.7, repo: "Qwen/Qwen2.5-Coder-7B-Instruct-GGUF", file: "qwen2.5-coder-7b-instruct-q4_k_m.gguf", note: "best offline vibe-coding" },
  { id: "chat-1.5b", minRamGb: 6, label: "Qwen2.5 1.5B Instruct", approxGb: 1.1, repo: "Qwen/Qwen2.5-1.5B-Instruct-GGUF", file: "qwen2.5-1.5b-instruct-q4_k_m.gguf", note: "decent offline assistant" },
  { id: "chat-0.5b", minRamGb: 0, label: "Qwen2.5 0.5B Instruct", approxGb: 0.4, repo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", file: "qwen2.5-0.5b-instruct-q4_k_m.gguf", note: "basic commands and short chat" }
]); // all Apache-2.0 (the 3B is research-only, so it is deliberately not used)

function chooseLocalTier(totalRamBytes = os.totalmem()) {
  const gb = Number(totalRamBytes) / 1024 ** 3;
  return LOCAL_TIERS.find(t => gb >= t.minRamGb) || LOCAL_TIERS[LOCAL_TIERS.length - 1];
}

// Key prefixes that unambiguously identify a provider (plain "sk-" keys are OpenAI or DeepSeek, so the user's choice wins).
function detectProvider(key, chosen) {
  const k = String(key || "").trim();
  if (/^sk-ant-/.test(k)) return "anthropic";
  if (/^sk-or-/.test(k)) return "openrouter";
  if (/^gsk_/.test(k)) return "groq";
  if (/^AIza/.test(k)) return "gemini";
  if (/^xai-/.test(k)) return "xai";
  if (/^nvapi-/.test(k)) return "nvidia";
  if (/^csk-/.test(k)) return "cerebras";
  return PROVIDERS[chosen] ? chosen : "openai";
}

function createCloudLLM(config, fetchImpl = globalThis.fetch) {
  const p = PROVIDERS[config?.provider];
  if (!p || !config.apiKey) throw new Error("Add an API key in MIRADGE settings to use the online brain.");
  const baseUrl = p.needsBaseUrl ? config.baseUrl : p.baseUrl;
  const model = config.model || p.model;
  if (!baseUrl || !model) throw new Error("A custom provider needs an API address and a model name.");
  const base = { fetchImpl, apiKey: config.apiKey, model, baseUrl };
  return p.kind === "anthropic" ? createAnthropicLLM(base) : createOpenAICompatibleLLM(base);
}

// --- Offline: JSON decision schema + tolerant parser -------------------------------------------
function decisionSchema(toolNames) {
  return {
    type: "object",
    properties: {
      type: { enum: ["tool_call", "final"] },
      tool: { enum: ["none", ...toolNames] },
      args_json: { type: "string", maxLength: 1800 },
      say: { type: "string", maxLength: 400 }
    },
    required: ["type", "tool", "args_json", "say"]
  };
}

function parseDecision(text, toolNames) {
  let obj;
  try { obj = JSON.parse(String(text || "").trim()); }
  catch { const m = String(text || "").match(/\{[\s\S]*\}/); try { obj = m ? JSON.parse(m[0]) : null; } catch { obj = null; } }
  if (!obj || typeof obj !== "object") return { type: "final", say: "Sorry, I got tangled up there. Could you say that again?" };
  const say = String(obj.say || "").slice(0, 400);
  if (obj.type === "tool_call" && toolNames.includes(obj.tool)) {
    let args = {};
    try { args = obj.args_json ? JSON.parse(obj.args_json) : {}; } catch { args = {}; }
    if (!args || typeof args !== "object" || Array.isArray(args)) args = {};
    return { type: "tool_call", tool: obj.tool, args, say };
  }
  return { type: "final", say: say || "Done.", details: "", remember: [] };
}

function describeTools(tools) {
  return (tools || []).map(t => "- " + t.name + ": " + t.description + " args=" + JSON.stringify(t.parameters?.properties || {})).join("\n");
}

// `generate(prompt, {grammarSchema, signal})` is injected: it returns the model's raw text.
function createLocalLLM({ generate }) {
  if (typeof generate !== "function") throw new Error("A local generate function is required.");
  return async ({ system, messages, tools, signal }) => {
    const names = (tools || []).map(t => t.name);
    const convo = (messages || []).map(m => (m.role === "assistant" ? "ASSISTANT: " : m.role === "tool" ? "TOOL RESULT: " : "USER: ") + (typeof m.content === "string" ? m.content : JSON.stringify(m.content)) + (m.toolCall ? " [called " + m.toolCall.tool + " " + JSON.stringify(m.toolCall.args) + "]" : "")).join("\n");
    const prompt = system + "\n\nTools:\n" + describeTools(tools) +
      '\n\nReply with ONE JSON object: {"type":"tool_call"|"final","tool":name or "none","args_json":"<JSON string of arguments>","say":"short friendly sentence"}.\n\n' + convo + "\nASSISTANT:";
    const text = await generate(prompt, { grammarSchema: decisionSchema(names), signal });
    return parseDecision(text, names);
  };
}

const NETWORK_ERROR = /fetch failed|network|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|timed out|offline/i;

// How long to leave a failing key alone, by kind of failure.
function classifyKeyError(message) {
  const m = String(message || "");
  if (/401|403|invalid.{0,12}(api )?key|incorrect api key|unauthori[sz]ed|permission/i.test(m)) return { kind: "bad key", cooldownMs: 30 * 60_000 };
  if (/402|429|quota|rate.?limit|insufficient|billing|exceeded|credit|too many/i.test(m)) return { kind: "limit reached", cooldownMs: 5 * 60_000 };
  if (NETWORK_ERROR.test(m) || /5\d\d|overloaded|unavailable/i.test(m)) return { kind: "provider problem", cooldownMs: 30_000 };
  return { kind: "error", cooldownMs: 2 * 60_000 };
}

// Tries every saved key in the user's priority order; a key that fails is parked and the next one is used.
// If nothing online works because of network trouble, falls back to the local model.
function createSwitchingLLM({ getConfig, getConfigs = null, onKeyResult = () => {}, isOnline, cloudFactory = createCloudLLM, localLLM, onMode = () => {} }) {
  return async (input) => {
    const configs = getConfigs ? await Promise.resolve(getConfigs()) : [await Promise.resolve(getConfig())].filter(Boolean);
    const usable = (configs || []).filter((c) => c?.apiKey);
    const online = usable.length > 0 && (await Promise.resolve(isOnline()));
    if (online) {
      const failures = [];
      for (const config of usable) {
        if (input?.signal?.aborted) throw new Error("Stopped.");
        try {
          const out = await cloudFactory(config)(input);
          onKeyResult(config.id, true, "");
          onMode("online");
          return out;
        } catch (error) {
          if (input?.signal?.aborted || error?.name === "AbortError") throw error;
          const message = String(error?.message || error);
          const cls = classifyKeyError(message);
          onKeyResult(config.id, false, cls.kind + ": " + message, cls.cooldownMs);
          failures.push({ config, message, network: NETWORK_ERROR.test(message) });
        }
      }
      if (failures.some((f) => !f.network)) {
        const last = failures.filter((f) => !f.network).pop();
        throw new Error(failures.length > 1 ? "All " + failures.length + " saved keys failed. Last error: " + last.message : last.message);
      }
    }
    if (!localLLM) throw new Error("No online key is set and no offline model is ready. Download the offline model in settings.");
    onMode("offline");
    return localLLM(input);
  };
}

module.exports = { detectProvider, PROVIDERS, LOCAL_TIERS, chooseLocalTier, createCloudLLM, createLocalLLM, createSwitchingLLM, classifyKeyError, parseDecision, decisionSchema };
