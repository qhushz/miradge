"use strict";
// Online/offline model selection for the agent brain.
//  - Online: the user's own API key (kept on this PC) goes straight to their provider.
//  - Offline: a local GGUF model driven with grammar-constrained JSON so a small model still
//    produces valid tool calls. If the cloud call fails for network reasons we fall back to local.
const os = require("node:os");
const { createOpenAICompatibleLLM, createAnthropicLLM } = require("./agent-brain.cjs");

const PROVIDERS = Object.freeze({
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", kind: "openai" },
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", kind: "openai" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini", kind: "openai" },
  anthropic: { label: "Anthropic", baseUrl: "https://api.anthropic.com/v1", model: "claude-haiku-4-5", kind: "anthropic" },
  gemini: { label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash", kind: "openai" },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-chat", kind: "openai" }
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
  return PROVIDERS[chosen] ? chosen : "openai";
}

function createCloudLLM(config, fetchImpl = globalThis.fetch) {
  const p = PROVIDERS[config?.provider];
  if (!p || !config.apiKey) throw new Error("Add an API key in MIRADGE settings to use the online brain.");
  const base = { fetchImpl, apiKey: config.apiKey, model: config.model || p.model, baseUrl: p.baseUrl };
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

// Chooses cloud when a key exists and the PC is online; falls back to local on network failure.
function createSwitchingLLM({ getConfig, isOnline, cloudFactory = createCloudLLM, localLLM, onMode = () => {} }) {
  return async (input) => {
    const config = await Promise.resolve(getConfig());
    const online = config?.apiKey && (await Promise.resolve(isOnline()));
    if (online) {
      try {
        const out = await cloudFactory(config)(input);
        onMode("online");
        return out;
      } catch (error) {
        if (!NETWORK_ERROR.test(String(error?.message || error))) throw error; // bad key etc: tell the user
      }
    }
    if (!localLLM) throw new Error("No online key is set and no offline model is ready. Download the offline model in settings.");
    onMode("offline");
    return localLLM(input);
  };
}

module.exports = { detectProvider, PROVIDERS, LOCAL_TIERS, chooseLocalTier, createCloudLLM, createLocalLLM, createSwitchingLLM, parseDecision, decisionSchema };
