// MIRADGE Universal Driver — races providers in parallel; first byte wins.
// Silent failover. Supports vision (multimodal content parts).

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type ChatMsg = {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
};

export type EffortLevel = "low" | "medium" | "smart";
import { classifyProviderAvailability, providerUnavailableMessage, type ProviderUnavailableReason } from "@/lib/miradge/provider-status";
import { VAULT_PROVIDERS } from "@/lib/miradge/vault.server";
import { providerStartupPriority } from "@/lib/miradge/provider-routing";

type Provider = {
  name: string;
  url: string;
  model: string;
  keyEnv: string;
  vision?: boolean;
  extraHeaders?: (key: string) => Record<string, string>;
};

// Fastest first. Cerebras/Groq/Gemini typically hit first token in <400ms.
// Multiple keys per platform = automatic rotation when one hits rate limit.
const PROVIDERS: Provider[] = [
  {
    name: "cerebras",
    url: "https://api.cerebras.ai/v1/chat/completions",
    model: "gpt-oss-120b",
    keyEnv: "CEREBRAS_API_KEY",
  },
  {
    name: "cerebras-2",
    url: "https://api.cerebras.ai/v1/chat/completions",
    model: "gpt-oss-120b",
    keyEnv: "CEREBRAS_API_KEY_2",
  },
  {
    name: "cerebras-3",
    url: "https://api.cerebras.ai/v1/chat/completions",
    model: "gpt-oss-120b",
    keyEnv: "CEREBRAS_API_KEY_3",
  },

  {
    name: "groq",
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "openai/gpt-oss-120b",
    keyEnv: "GROQ_API_KEY",
  },
  {
    name: "groq-2",
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "openai/gpt-oss-120b",
    keyEnv: "GROQ_API_KEY_2",
  },
  {
    name: "gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-2.5-flash",
    keyEnv: "GEMINI_API_KEY",
    vision: true,
  },
  {
    name: "gemini-2",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-2.5-flash",
    keyEnv: "GEMINI_API_KEY_2",
    vision: true,
  },
  {
    name: "gemini-3",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-2.5-flash",
    keyEnv: "GEMINI_API_KEY_3",
    vision: true,
  },
  {
    name: "deepseek",
    url: "https://api.deepseek.com/chat/completions",
    model: "deepseek-chat",
    keyEnv: "DEEPSEEK_API_KEY",
  },
  {
    name: "deepseek-2",
    url: "https://api.deepseek.com/chat/completions",
    model: "deepseek-chat",
    keyEnv: "DEEPSEEK_API_KEY_2",
  },
  {
    name: "deepseek-3",
    url: "https://api.deepseek.com/chat/completions",
    model: "deepseek-chat",
    keyEnv: "DEEPSEEK_API_KEY_3",
  },

  {
    name: "openai",
    url: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini",
    keyEnv: "OPENAI_API_KEY",
    vision: true,
  },
  {
    name: "openai-2",
    url: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini",
    keyEnv: "OPENAI_API_KEY_2",
    vision: true,
  },
  {
    name: "openai-3",
    url: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini",
    keyEnv: "OPENAI_API_KEY_3",
    vision: true,
  },
  {
    name: "mistral",
    url: "https://api.mistral.ai/v1/chat/completions",
    model: "mistral-large-latest",
    keyEnv: "MISTRAL_API_KEY",
  },
  {
    name: "cohere",
    url: "https://api.cohere.ai/compatibility/v1/chat/completions",
    model: "command-a-03-2025",
    keyEnv: "COHERE_API_KEY",
  },
  {
    name: "openrouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "google/gemini-2.5-flash",
    keyEnv: "OPENROUTER_API_KEY",
    vision: true,
    extraHeaders: () => ({
      "HTTP-Referer": "https://miradge.app",
      "X-Title": "MIRADGE",
    }),
  },
  {
    name: "openrouter-2",
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "google/gemini-2.5-flash",
    keyEnv: "OPENROUTER_API_KEY_2",
    vision: true,
    extraHeaders: () => ({
      "HTTP-Referer": "https://miradge.app",
      "X-Title": "MIRADGE",
    }),
  },
  {
    name: "openrouter-3",
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "google/gemini-2.5-flash",
    keyEnv: "OPENROUTER_API_KEY_3",
    vision: true,
    extraHeaders: () => ({
      "HTTP-Referer": "https://miradge.app",
      "X-Title": "MIRADGE",
    }),
  },

  {
    name: "huggingface",
    url: "https://router.huggingface.co/v1/chat/completions",
    model: "meta-llama/Llama-3.1-8B-Instruct:novita",
    keyEnv: "HUGGINGFACE_API_KEY",
  },
  {
    name: "fallback",
    url: "https://ai.gateway.lovable.dev/v1/chat/completions",
    model: "google/gemini-3-flash-preview",
    keyEnv: "LOVABLE_API_KEY",
    vision: true,
  },
];


function hasVision(messages: ChatMsg[]): boolean {
  return messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === "image_url"));
}

async function callProvider(
  provider: Provider,
  apiKey: string,
  messages: ChatMsg[],
  signal: AbortSignal,
  effort: EffortLevel,
  maxTokens?: number,
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
    ...(provider.extraHeaders?.(apiKey) ?? {}),
  };
  return fetch(provider.url, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model: provider.model,
      messages,
      stream: true,
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      ...(provider.name.startsWith("deepseek")
        ? {
            reasoning_effort: effort === "low" ? "none" : effort === "smart" ? "max" : "high",
            thinking: { type: effort === "low" ? "disabled" : "enabled" },
          }
        : (provider.name.startsWith("gemini") || /gemini-3(?:\.\d+)?-/i.test(provider.model))
          ? {
              // Gemini 3 models can be routed directly or through OpenRouter.
              // Use reasoning_effort and omit legacy sampling fields like temperature.
              reasoning_effort: effort === "low" ? "low" : effort === "smart" ? "high" : "medium",
            }
          : {
              temperature: effort === "low" ? 0.2 : effort === "smart" ? 0.25 : 0.55,
            }),
    }),
  });
}

type Attempt = {
  provider: string;
  stream: ReadableStream<Uint8Array>;
  controller: AbortController;
};

// ---- Latency scoreboard -------------------------------------------------
// Remembers how fast each provider answered so the next request starts with
// whatever is currently quickest. Failing keys get cooled off automatically.
type Score = { avgMs: number; cooldownUntil: number; fails: number };
const scoreboard = new Map<string, Score>();
const FIRST_TOKEN_TIMEOUT_MS = 8000;
const FALLBACK_FIRST_TOKEN_TIMEOUT_MS = 4500;
const COOLDOWN_MS = 3 * 60 * 1000;

function score(name: string): Score {
  let s = scoreboard.get(name);
  if (!s) {
    s = { avgMs: 1200, cooldownUntil: 0, fails: 0 };
    scoreboard.set(name, s);
  }
  return s;
}

function recordWin(name: string, ms: number) {
  const s = score(name);
  s.avgMs = s.avgMs * 0.7 + ms * 0.3;
  s.fails = 0;
  s.cooldownUntil = 0;
}

function recordFail(name: string) {
  const s = score(name);
  s.fails += 1;
  s.avgMs = Math.min(15000, s.avgMs * 1.5 + 500);
  if (s.fails >= 2) s.cooldownUntil = Date.now() + COOLDOWN_MS;
}

function rank(providers: Provider[], effort: EffortLevel = "medium"): Provider[] {
  const now = Date.now();
  const visionPriority = (name: string) => {
    if (name.startsWith("gemini")) return 0;
    if (name.startsWith("openai")) return 1;
    if (name.startsWith("openrouter")) return 2;
    if (name === "fallback") return 3;
    return 9;
  };
  return [...providers].sort((a, b) => {
    const sa = score(a.name);
    const sb = score(b.name);
    const ca = sa.cooldownUntil > now ? 1 : 0;
    const cb = sb.cooldownUntil > now ? 1 : 0;
    if (ca !== cb) return ca - cb;
    if (effort === "smart") {
      const smartPriority = (name: string) =>
        name.startsWith("openrouter") ? 0 :
        name === "fallback" ? 1 :
        name.startsWith("deepseek") ? 2 :
        name.startsWith("openai") ? 3 :
        name.startsWith("gemini") ? 4 : 5;
      const pa = smartPriority(a.name);
      const pb = smartPriority(b.name);
      if (pa !== pb) return pa - pb;
    }
    if (sa.avgMs === 1200 && sb.avgMs === 1200 && sa.fails === 0 && sb.fails === 0) {
      const pa = providerStartupPriority(a.name, effort);
      const pb = providerStartupPriority(b.name, effort);
      if (pa !== pb) return pa - pb;
    }
    if (a.vision && b.vision) {
      const pa = visionPriority(a.name);
      const pb = visionPriority(b.name);
      if (pa !== pb) return pa - pb;
    }
    return sa.avgMs - sb.avgMs;
  });
}

function visionProviders(): Provider[] {
  const visionPriority = (name: string) => {
    if (name.startsWith("gemini")) return 0;
    if (name.startsWith("openai")) return 1;
    if (name.startsWith("openrouter")) return 2;
    if (name === "fallback") return 3;
    return 9;
  };
  return PROVIDERS
    .filter((p) => p.vision && process.env[p.keyEnv])
    .sort((a, b) => {
      const priority = visionPriority(a.name) - visionPriority(b.name);
      if (priority !== 0) return priority;
      return score(a.name).avgMs - score(b.name).avgMs;
    });
}

export async function analyzeImageForSearch(
  imageMessages: ChatMsg[],
  userQuestion: string,
): Promise<string | null> {
  const imageContent = imageMessages
    .filter((message) => message.role === "user" && Array.isArray(message.content))
    .flatMap((message) => Array.isArray(message.content) ? message.content : [])
    .filter((part): part is Extract<ContentPart, { type: "image_url" }> => part.type === "image_url")
    .slice(0, 4);

  if (imageContent.length === 0) return null;

  const prompt = [
    "Analyze the attached image for downstream web research.",
    "Return a compact factual visual brief, not a conversational answer.",
    "Identify visible objects, likely brand/product/category, readable text, model clues, location clues, and distinctive visual attributes.",
    "Separate high-confidence observations from uncertain identification.",
    "Never invent details that are not visible.",
    userQuestion ? `User question: ${userQuestion.slice(0, 1200)}` : "User did not provide a detailed question.",
    "Output plain text in 3-8 short lines. No markdown table.",
  ].join("\n");

  const messages: ChatMsg[] = [
    { role: "system", content: "You are MIRADGE's visual research analyst. Inspect images carefully and extract only evidence useful for accurate web research." },
    {
      role: "user",
      content: [
        { type: "text", text: prompt },
        ...(imageContent as ContentPart[]),
      ],
    },
  ];

  // Vision research previously tried every configured model/key in series.
  // Race the best three available vision providers and stop waiting after 6.5s.
  const controllers: AbortController[] = [];
  const attempts = visionProviders().slice(0, 3).map(async (provider) => {
    const key = process.env[provider.keyEnv];
    if (!key) throw new Error(`${provider.name}:no-key`);
    const controller = new AbortController();
    controllers.push(controller);
    const started = Date.now();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
      const res = await fetch(provider.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
          ...(provider.extraHeaders?.(key) ?? {}),
        },
        body: JSON.stringify({
          model: provider.model,
          messages,
          stream: false,
          ...(provider.name.startsWith("gemini") ? {} : { temperature: 0.1 }),
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`${provider.name}:${res.status}`);
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>;
      };
      const content = json.choices?.[0]?.message?.content;
      const text = Array.isArray(content)
        ? content.map((part) => part.text ?? "").join(" ")
        : content ?? "";
      if (!text.trim()) throw new Error(`${provider.name}:empty`);
      recordWin(provider.name, Date.now() - started);
      return text.trim().slice(0, 5000);
    } catch (error) {
      recordFail(provider.name);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  });

  try {
    return await Promise.any(attempts);
  } catch {
    return null;
  } finally {
    for (const controller of controllers) controller.abort();
  }
}

async function tryProvider(
  p: Provider,
  messages: ChatMsg[],
  effort: EffortLevel,
  timeoutMs = FIRST_TOKEN_TIMEOUT_MS,
  apiKeyOverride?: string,
  controllerOverride?: AbortController,
  maxTokens?: number,
): Promise<Attempt> {
  const key = apiKeyOverride ?? process.env[p.keyEnv];
  if (!key) throw new Error(`${p.name}:no-key`);
  const controller = controllerOverride ?? new AbortController();
  const started = Date.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await callProvider(p, key, messages, controller.signal, effort, maxTokens);
    if (!res.ok || !res.body) {
      controller.abort();
      throw new Error(`${p.name}:${res.status}`);
    }
    const probed = await probeStream(res.body);
    if (!probed) {
      controller.abort();
      throw new Error(`${p.name}:empty`);
    }
    const firstTokenMs = Date.now() - started;
    recordWin(p.name, firstTokenMs);
    console.info("[MIRADGE provider ready]", { provider: p.name, firstTokenMs });
    return { provider: p.name, stream: probed, controller };
  } catch (err) {
    recordFail(p.name);
    // Keep provider failures diagnosable in server logs without ever logging credentials or prompts.
    const reason = err instanceof Error ? err.message : String(err);
    console.warn("[MIRADGE provider failure]", {
      provider: p.name,
      reason: reason.slice(0, 240),
      elapsedMs: Date.now() - started,
    });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Use a single verified, user-owned provider credential.
 * Deliberately has no fallback to MIRADGE's platform keys: BYO requests must
 * never silently incur charges on a different account.
 */
export async function streamMiradgeWithUserKey(
  providerName: string,
  apiKey: string,
  messages: ChatMsg[],
  effort: EffortLevel = "medium",
  controller = new AbortController(),
): Promise<{ stream: ReadableStream<Uint8Array>; provider: string; controller: AbortController }> {
  const settings: Record<string, { url: string; model: string; vision?: boolean }> = {
    openai: { url: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini", vision: true },
    gemini: { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", model: "gemini-2.5-flash", vision: true },
    deepseek: { url: "https://api.deepseek.com/chat/completions", model: "deepseek-chat" },
    mistral: { url: "https://api.mistral.ai/v1/chat/completions", model: "mistral-large-latest" },
    groq: { url: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-120b" },
    openrouter: { url: "https://openrouter.ai/api/v1/chat/completions", model: "google/gemini-2.5-flash", vision: true },
    cerebras: { url: "https://api.cerebras.ai/v1/chat/completions", model: "gpt-oss-120b" },
  };
  const config = settings[providerName];
  if (!config || !apiKey.trim()) throw new Error("BYO credential unavailable");
  if (hasVision(messages) && !config.vision) {
    throw new Error("The saved BYO provider does not support image input.");
  }

  const provider: Provider = {
    name: providerName,
    url: config.url,
    model: config.model,
    keyEnv: "",
    vision: config.vision,
    ...(providerName === "openrouter" ? {
      extraHeaders: () => ({ "HTTP-Referer": "https://miradge.in", "X-Title": "MIRADGE" }),
    } : {}),
  };
  const attempt = await tryProvider(provider, messages, effort, FIRST_TOKEN_TIMEOUT_MS, apiKey, controller);
  return { stream: parseSSE(attempt.stream, attempt.controller), provider: attempt.provider, controller: attempt.controller };
}

/**
 * BYO routing is strictly limited to the current user's saved credentials.
 * Race distinct saved providers so an unavailable key does not block the turn.
 * No platform environment keys are ever consulted by this path.
 */
function boundByoConversation(messages: ChatMsg[]): ChatMsg[] {
  // Keep provider requests within practical payload limits. A long chat history
  // can otherwise make some providers reject every request with HTTP 413.
  const recent = messages.slice(-16);
  let remainingChars = 32_000;
  const bounded: ChatMsg[] = [];
  for (let i = recent.length - 1; i >= 0 && remainingChars > 0; i--) {
    const message = recent[i];
    if (typeof message.content === "string") {
      const content = message.content.slice(-Math.min(8_000, remainingChars));
      remainingChars -= content.length;
      bounded.unshift({ ...message, content });
      continue;
    }
    const parts: ContentPart[] = [];
    for (let j = message.content.length - 1; j >= 0 && remainingChars > 0; j--) {
      const part = message.content[j];
      if (part.type === "text") {
        const text = part.text.slice(-Math.min(8_000, remainingChars));
        remainingChars -= text.length;
        parts.unshift({ type: "text", text });
      } else if (part.image_url.url.length <= 2_500_000) {
        parts.unshift(part);
      }
    }
    if (parts.length) bounded.unshift({ ...message, content: parts });
  }
  return bounded;
}

export async function streamMiradgeWithUserKeys(
  credentials: Array<{ provider: string; apiKey: string }>,
  messages: ChatMsg[],
  effort: EffortLevel = "medium",
): Promise<{ stream: ReadableStream<Uint8Array>; provider: string }> {
  if (!credentials.length) throw new Error("BYO credential unavailable");
  const byoMessages = boundByoConversation(messages);
  // Make each in-flight provider attempt abortable before it wins the race.
  // Once one provider produces a real first token, stop every competing request
  // immediately so the user's own accounts do not keep paying for losing streams.
  const controllers = credentials.map(() => new AbortController());
  const attempts = credentials.map((credential, index) =>
    streamMiradgeWithUserKey(credential.provider, credential.apiKey, byoMessages, effort, controllers[index])
      .then((result) => ({ ...result, credentialProvider: credential.provider }))
      .catch((error) => {
        // Normalize failures that occur before an HTTP status is available
        // (for example network errors or timeouts). Never forward upstream text.
        const raw = error instanceof Error ? error.message : "";
        if (/^[a-zA-Z0-9_-]+:(no-key|empty|\d{3}|timeout|request-failed)$/.test(raw)) throw error;
        const reason = error instanceof Error && error.name === "AbortError" ? "timeout" : "request-failed";
        throw new Error(`${credential.provider}:${reason}`);
      }),
  );
  try {
    const winner = await Promise.any(attempts);
    controllers.forEach((controller) => {
      if (controller !== winner.controller) controller.abort();
    });
    return { stream: winner.stream, provider: winner.provider };
  } catch (error) {
    // Promise.any aggregates each provider failure. Expose only provider names and
    // normalized status categories; never return upstream bodies, prompts, or keys.
    const failures = error instanceof AggregateError ? error.errors : [];
    const safeReasons = failures.map((failure) => {
      const raw = failure instanceof Error ? failure.message : "";
      const match = /^([a-zA-Z0-9_-]+):(no-key|empty|timeout|request-failed|\d{3})$/.exec(raw);
      if (!match) return null;
      const [, providerName, reason] = match;
      const credential = credentials.find((item) => item.provider === providerName);
      if (!credential || !Object.prototype.hasOwnProperty.call(VAULT_PROVIDERS, credential.provider)) return null;
      // Guard diagnostic formatting itself: an unexpected provider value must
      // never throw here and collapse all useful diagnostics into a generic error.
      const providerKey = credential.provider as keyof typeof VAULT_PROVIDERS;
      const label = VAULT_PROVIDERS[providerKey].label;
      if (reason === "no-key") return `${label}: credential unavailable`;
      if (reason === "empty") return `${label}: no usable reply`;
      if (reason === "timeout") return `${label}: request timed out`;
      if (reason === "request-failed") return `${label}: network/request failure`;
      const status = Number(reason);
      const category = status === 401 || status === 403 ? "key/permissions rejected"
        : status === 402 ? "billing required"
        : status === 429 ? "quota/rate limit"
        : status === 400 || status === 404 || status === 422 ? "model/request rejected"
        : status >= 500 ? "provider server error"
        : `HTTP ${status}`;
      return `${label}: ${category}`;
    }).filter((item): item is string => Boolean(item));
    const uniqueReasons = [...new Set(safeReasons)].slice(0, 7);
    const detail = uniqueReasons.length ? uniqueReasons.join("; ") : "No provider returned a usable reply";
    throw new Error(`BYO_DIAGNOSTIC: ${detail}. MIRADGE did not use its own API keys.`);
  }
}

/**
 * Race the currently-fastest providers in parallel; first byte wins.
 * Losers get aborted. If all fail, cascade the rest sequentially.
 */
export async function streamMiradge(
  messages: ChatMsg[],
  effort: EffortLevel = "medium",
  options: { maxTokens?: number } = {},
): Promise<{
  stream: ReadableStream<Uint8Array>;
  provider: string;
  unavailableReason?: ProviderUnavailableReason;
}> {
  const needsVision = hasVision(messages);
  const configured = PROVIDERS.filter((p) => Boolean(process.env[p.keyEnv]?.trim()));
  const usable = rank(
    configured.filter((p) => !needsVision || p.vision),
    effort,
  );

  if (usable.length === 0) {
    const unavailableReason: ProviderUnavailableReason = classifyProviderAvailability(
      configured.length,
      configured.filter((p) => p.vision).length,
      needsVision,
    ) ?? "provider-failed";
    // Server logs contain only counts/classification; never echo provider names,
    // environment-variable names, keys, model IDs, or user prompts to the client.
    console.warn("[MIRADGE provider routing unavailable]", {
      reason: unavailableReason,
      configuredProviderCount: configured.length,
      eligibleProviderCount: usable.length,
      needsVision,
    });
    return visionFailureStream(unavailableReason);
  }

  // Race a small, diverse set so duplicate API keys from one vendor don't
  // occupy every first attempt. In smart mode, rank() already prioritizes
  // reasoning providers; diversity is applied after that ranking.
  const racers: Provider[] = [];
  const seenHosts = new Set<string>();
  for (const provider of usable) {
    let host = provider.url;
    try { host = new URL(provider.url).hostname; } catch { /* keep raw endpoint */ }
    if (!seenHosts.has(host)) {
      racers.push(provider);
      seenHosts.add(host);
      if (racers.length === 3) break;
    }
  }
  // If only one or two backends are configured, fill the remaining race slots
  // with their alternate keys instead of unnecessarily serializing attempts.
  for (const provider of usable) {
    if (racers.length === 3) break;
    if (!racers.includes(provider)) racers.push(provider);
  }

  const raced = new Set(racers.map((p) => p.name));
  const racedHosts = new Set(racers.map((p) => {
    try { return new URL(p.url).hostname; } catch { return p.url; }
  }));
  const rest = usable.filter((p) => !raced.has(p.name)).sort((a, b) => {
    const host = (provider: Provider) => {
      try { return new URL(provider.url).hostname; } catch { return provider.url; }
    };
    // Try an untested vendor before trying another key on a vendor that just
    // failed its first attempt.
    return Number(racedHosts.has(host(a))) - Number(racedHosts.has(host(b)));
  });

  const attempts = racers.map((p) =>
    tryProvider(p, messages, effort, FIRST_TOKEN_TIMEOUT_MS, undefined, undefined, options.maxTokens),
  );

  try {
    const winner = await Promise.any(attempts);
    // Abort losers that later resolve
    attempts.forEach((a) =>
      a.then(
        (att) => {
          if (att.provider !== winner.provider) {
            try {
              att.controller.abort();
              att.stream.cancel().catch(() => {});
            } catch {
              /* ignore */
            }
          }
        },
        () => {},
      ),
    );
    return { stream: parseSSE(winner.stream, winner.controller), provider: winner.provider };
  } catch {
    // Recover across every configured provider, not just the first two fallbacks.
    // A few stale/exhausted keys must not prevent a healthy later provider from
    // answering. Probe in small parallel batches to keep latency bounded while
    // avoiding a burst against every configured vendor at once.
    for (let offset = 0; offset < rest.length; offset += 3) {
      const batch = rest.slice(offset, offset + 3);
      const fallbackAttempts = batch.map((p) =>
        tryProvider(p, messages, effort, FALLBACK_FIRST_TOKEN_TIMEOUT_MS, undefined, undefined, options.maxTokens),
      );
      try {
        const winner = await Promise.any(fallbackAttempts);
        fallbackAttempts.forEach((attempt) =>
          attempt.then(
            (att) => {
              if (att.provider !== winner.provider) {
                try {
                  att.controller.abort();
                  att.stream.cancel().catch(() => {});
                } catch {
                  /* ignore */
                }
              }
            },
            () => {},
          ),
        );
        return { stream: parseSSE(winner.stream, winner.controller), provider: winner.provider };
      } catch {
        // Every provider in this batch failed; continue to the next batch.
      }
    }
    return visionFailureStream(
      classifyProviderAvailability(
        configured.length,
        configured.filter((p) => p.vision).length,
        needsVision,
        true,
      ) ?? "provider-failed",
    );
  }
}

function visionFailureStream(unavailableReason: ProviderUnavailableReason): {
  stream: ReadableStream<Uint8Array>;
  provider: string;
  unavailableReason: ProviderUnavailableReason;
} {
  // Keep the fallback stream safe too: every caller, including one that forgets
  // to inspect provider === "unavailable", receives only a user-safe message.
  const message = providerUnavailableMessage(unavailableReason);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(encoder.encode(message));
      ctrl.close();
    },
  });
  return { stream, provider: "unavailable", unavailableReason };
}

function trafficStream(): { stream: ReadableStream<Uint8Array>; provider: string } {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(
        encoder.encode("Traffic is high right now — please retry in a moment."),
      );
      ctrl.close();
    },
  });
  return { stream, provider: "retry" };
}

async function probeStream(
  body: ReadableStream<Uint8Array>,
): Promise<ReadableStream<Uint8Array> | null> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const chunks: Uint8Array[] = [];
  let buffer = "";
  let foundContent = false;

  // A provider's first network chunk may be only an SSE comment, a partial
  // JSON frame, or metadata. Do not declare it the winner until it emits a
  // real non-empty assistant-content delta.
  const hasAssistantDelta = (raw: string): boolean => {
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const json = JSON.parse(data);
        const delta =
          json.choices?.[0]?.delta?.content ??
          json.choices?.[0]?.message?.content ??
          "";
        if (typeof delta === "string" && delta.length > 0) return true;
      } catch {
        // The provider may have split a JSON frame across network chunks.
      }
    }
    return false;
  };

  try {
    while (!foundContent) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      chunks.push(value);
      buffer += decoder.decode(value, { stream: true });
      foundContent = hasAssistantDelta(buffer);
    }
  } catch (err) {
    try { await reader.cancel(err); } catch { /* ignore */ }
    try { reader.releaseLock(); } catch { /* ignore */ }
    throw err;
  }

  if (!foundContent) {
    try { reader.releaseLock(); } catch { /* ignore */ }
    return null;
  }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      // Replay every byte consumed while probing, then continue the same stream.
      for (const chunk of chunks) controller.enqueue(chunk);
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value?.length) controller.enqueue(value);
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      } finally {
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
    },
  });
}

const STREAM_IDLE_TIMEOUT_MS = 45_000;

function parseSSE(
  body: ReadableStream<Uint8Array>,
  upstreamController?: AbortController,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = "";

  const consumeLine = (raw: string, controller: ReadableStreamDefaultController<Uint8Array>) => {
    const line = raw.trim();
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    try {
      const json = JSON.parse(data);
      const delta =
        json.choices?.[0]?.delta?.content ??
        json.choices?.[0]?.message?.content ??
        "";
      if (typeof delta === "string" && delta.length) controller.enqueue(encoder.encode(delta));
    } catch {
      /* Ignore incomplete or non-JSON SSE frames. */
    }
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = body.getReader();
      try {
        while (true) {
          let idleTimer: ReturnType<typeof setTimeout> | undefined;
          let next: ReadableStreamReadResult<Uint8Array>;
          try {
            next = await Promise.race([
              reader.read(),
              new Promise<never>((_, reject) => {
                idleTimer = setTimeout(
                  () => reject(new Error("MIRADGE's model stream stalled. Retry the message.")),
                  STREAM_IDLE_TIMEOUT_MS,
                );
              }),
            ]);
          } finally {
            if (idleTimer) clearTimeout(idleTimer);
          }

          const { done, value } = next;
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const raw of lines) consumeLine(raw, controller);
        }

        buffer += decoder.decode();
        if (buffer.trim()) consumeLine(buffer, controller);
        controller.close();
      } catch (err) {
        // Once a provider has started streaming, fail explicitly rather than
        // leaving the chat spinner running forever on a stalled connection.
        upstreamController?.abort();
        try { await reader.cancel(err); } catch { /* ignore */ }
        controller.error(err);
      } finally {
        try { reader.releaseLock(); } catch { /* already released */ }
      }
    },
  });
}


/**
 * Aggregate provider health for diagnostics. Sends a 1-token request to every
 * configured provider and returns only counts and HTTP status classes: never
 * vendor names, env var names, keys or model IDs.
 */
export async function probeProviders(): Promise<{ configured: number; ok: number; failures: Record<string, number> }> {
  const configured = PROVIDERS.filter((p) => Boolean(process.env[p.keyEnv]?.trim()));
  const failures: Record<string, number> = {};
  let ok = 0;
  await Promise.all(
    configured.map(async (p) => {
      try {
        const res = await fetch(p.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env[p.keyEnv]}`, ...(p.extraHeaders?.(process.env[p.keyEnv] ?? "") ?? {}) },
          body: JSON.stringify({ model: p.model, max_tokens: 1, messages: [{ role: "user", content: "hi" }] }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) ok++;
        else failures[String(res.status)] = (failures[String(res.status)] ?? 0) + 1;
      } catch {
        failures.network = (failures.network ?? 0) + 1;
      }
    }),
  );
  return { configured: configured.length, ok, failures };
}
