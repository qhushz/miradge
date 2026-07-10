// MIRADGE Universal Driver — races providers in parallel; first byte wins.
// Silent failover. Supports vision (multimodal content parts).

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type ChatMsg = {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
};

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
    model: "llama-3.3-70b",
    keyEnv: "CEREBRAS_API_KEY",
  },
  {
    name: "cerebras-2",
    url: "https://api.cerebras.ai/v1/chat/completions",
    model: "llama-3.3-70b",
    keyEnv: "CEREBRAS_API_KEY_2",
  },
  {
    name: "cerebras-3",
    url: "https://api.cerebras.ai/v1/chat/completions",
    model: "llama-3.3-70b",
    keyEnv: "CEREBRAS_API_KEY_3",
  },

  {
    name: "groq",
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "llama-3.3-70b-versatile",
    keyEnv: "GROQ_API_KEY",
  },
  {
    name: "groq-2",
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "llama-3.3-70b-versatile",
    keyEnv: "GROQ_API_KEY_2",
  },
  {
    name: "gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-2.0-flash",
    keyEnv: "GEMINI_API_KEY",
    vision: true,
  },
  {
    name: "gemini-2",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-2.0-flash",
    keyEnv: "GEMINI_API_KEY_2",
    vision: true,
  },
  {
    name: "gemini-3",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-2.0-flash",
    keyEnv: "GEMINI_API_KEY_3",
    vision: true,
  },
  {
    name: "deepseek",
    url: "https://api.deepseek.com/v1/chat/completions",
    model: "deepseek-chat",
    keyEnv: "DEEPSEEK_API_KEY",
  },
  {
    name: "deepseek-2",
    url: "https://api.deepseek.com/v1/chat/completions",
    model: "deepseek-chat",
    keyEnv: "DEEPSEEK_API_KEY_2",
  },
  {
    name: "deepseek-3",
    url: "https://api.deepseek.com/v1/chat/completions",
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
    model: "command-r-plus",
    keyEnv: "COHERE_API_KEY",
  },
  {
    name: "openrouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "google/gemini-2.0-flash-exp:free",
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
    model: "google/gemini-2.0-flash-exp:free",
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
    model: "google/gemini-2.0-flash-exp:free",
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
      temperature: 0.85,
    }),
  });
}

type Attempt = {
  provider: string;
  stream: ReadableStream<Uint8Array>;
  controller: AbortController;
};

async function tryProvider(p: Provider, messages: ChatMsg[]): Promise<Attempt> {
  const key = process.env[p.keyEnv];
  if (!key) throw new Error(`${p.name}:no-key`);
  const controller = new AbortController();
  const res = await callProvider(p, key, messages, controller.signal);
  if (!res.ok || !res.body) {
    controller.abort();
    throw new Error(`${p.name}:${res.status}`);
  }
  const probed = await probeStream(res.body);
  if (!probed) {
    controller.abort();
    throw new Error(`${p.name}:empty`);
  }
  return { provider: p.name, stream: probed, controller };
}

/**
 * Race N providers in parallel; whichever emits the first byte wins.
 * Losers get aborted. If all fail, fall back to remaining ones sequentially.
 */
export async function streamMiradge(messages: ChatMsg[]): Promise<{
  stream: ReadableStream<Uint8Array>;
  provider: string;
}> {
  const needsVision = hasVision(messages);
  const usable = PROVIDERS.filter(
    (p) => process.env[p.keyEnv] && (!needsVision || p.vision),
  );

  if (usable.length === 0) return trafficStream();

  // Race the top 4 fastest that have keys.
  const racers = usable.slice(0, 4);
  const rest = usable.slice(4);

  const attempts = racers.map((p) => tryProvider(p, messages));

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
    return { stream: parseSSE(winner.stream), provider: winner.provider };
  } catch {
    // All racers failed. Try the rest sequentially.
    for (const p of rest) {
      try {
        const att = await tryProvider(p, messages);
        return { stream: parseSSE(att.stream), provider: att.provider };
      } catch {
        continue;
      }
    }
    return trafficStream();
  }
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
  const { done, value } = await reader.read();
  if (done || !value || value.length === 0) {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
    return null;
  }
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(value);
      try {
        while (true) {
          const { done: d, value: v } = await reader.read();
          if (d) break;
          if (v) controller.enqueue(v);
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

function parseSSE(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = "";

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (!data || data === "[DONE]") continue;
            try {
              const json = JSON.parse(data);
              const delta =
                json.choices?.[0]?.delta?.content ??
                json.choices?.[0]?.message?.content ??
                "";
              if (delta) controller.enqueue(encoder.encode(delta));
            } catch {
              /* ignore parse noise */
            }
          }
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}
