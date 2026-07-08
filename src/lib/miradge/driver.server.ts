// MIRADGE Universal Driver — silent failover across text providers.
// All providers speak OpenAI-compatible /chat/completions with SSE streaming.

export type ChatMsg = { role: "system" | "user" | "assistant"; content: string };

type Provider = {
  name: string;
  url: string;
  model: string;
  keyEnv: string;
  extraHeaders?: (key: string) => Record<string, string>;
};

// Order = preference. Gemini first (user's default), then silent failover.
const PROVIDERS: Provider[] = [
  {
    name: "gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-2.0-flash",
    keyEnv: "GEMINI_API_KEY",
  },
  {
    name: "openai",
    url: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini",
    keyEnv: "OPENAI_API_KEY",
  },
  {
    name: "deepseek",
    url: "https://api.deepseek.com/v1/chat/completions",
    model: "deepseek-chat",
    keyEnv: "DEEPSEEK_API_KEY",
  },
  {
    name: "cerebras",
    url: "https://api.cerebras.ai/v1/chat/completions",
    model: "llama-3.3-70b",
    keyEnv: "CEREBRAS_API_KEY",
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
    name: "lovable-gemini",
    url: "https://ai.gateway.lovable.dev/v1/chat/completions",
    model: "google/gemini-3-flash-preview",
    keyEnv: "LOVABLE_API_KEY",
  },
];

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

/**
 * Try providers in order. Returns a ReadableStream<Uint8Array> that emits
 * plain UTF-8 text chunks (the assistant's tokens). If a provider starts
 * streaming but yields zero content, we still fail over to the next one.
 */
export async function streamMiradge(messages: ChatMsg[]): Promise<{
  stream: ReadableStream<Uint8Array>;
  provider: string;
}> {
  const controller = new AbortController();
  let lastErr = "no providers available";

  for (const p of PROVIDERS) {
    const key = process.env[p.keyEnv];
    if (!key) continue;
    try {
      const res = await callProvider(p, key, messages, controller.signal);
      if (!res.ok || !res.body) {
        lastErr = `${p.name}: ${res.status}`;
        continue;
      }
      // Probe the stream: if the first read fails or yields nothing before
      // close, treat as a failed provider and continue silently.
      const probed = await probeStream(res.body);
      if (!probed) {
        lastErr = `${p.name}: empty stream`;
        continue;
      }
      return { stream: parseSSE(probed), provider: p.name };
    } catch (err) {
      lastErr = `${p.name}: ${(err as Error).message}`;
      continue;
    }
  }

  const encoder = new TextEncoder();
  const errStream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(
        encoder.encode(
          `Every channel is down right now. (${lastErr})\n\nGive it a moment and try again.`,
        ),
      );
      ctrl.close();
    },
  });
  return { stream: errStream, provider: "error" };
}

/**
 * Peek the first chunk. If the upstream body ends without any bytes,
 * return null so the caller can fail over. Otherwise return a fresh
 * ReadableStream that replays the peeked chunk then the rest.
 */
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
