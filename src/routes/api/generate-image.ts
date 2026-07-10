import { createFileRoute } from "@tanstack/react-router";

type Body = { prompt?: string };

async function bytesToDataUrl(buf: ArrayBuffer, mime = "image/png"): Promise<string> {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return `data:${mime};base64,${btoa(bin)}`;
}

// ModelsLab — text2img realtime
async function modelslab(prompt: string, key: string): Promise<string | null> {
  const res = await fetch("https://modelslab.com/api/v6/realtime/text2img", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, prompt, width: "1024", height: "1024", samples: "1" }),
  });
  if (!res.ok) return null;
  const j = await res.json().catch(() => null);
  const url = j?.output?.[0] ?? j?.proxy_links?.[0] ?? j?.future_links?.[0];
  return typeof url === "string" ? url : null;
}

// Pixazo — text2img (OpenAI-compatible-ish)
async function pixazo(prompt: string, key: string): Promise<string | null> {
  const res = await fetch("https://api.pixazo.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, size: "1024x1024", n: 1 }),
  });
  if (!res.ok) return null;
  const j = await res.json().catch(() => null);
  const url = j?.data?.[0]?.url ?? j?.data?.[0]?.b64_json;
  if (!url) return null;
  return typeof url === "string" && url.startsWith("http")
    ? url
    : `data:image/png;base64,${url}`;
}

// Stability AI — SD3 core
async function stability(prompt: string, key: string): Promise<string | null> {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("output_format", "png");
  form.append("aspect_ratio", "1:1");
  const res = await fetch(
    "https://api.stability.ai/v2beta/stable-image/generate/core",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, Accept: "image/*" },
      body: form,
    },
  );
  if (!res.ok) return null;
  return bytesToDataUrl(await res.arrayBuffer(), "image/png");
}

// Cloudflare Workers AI — SDXL
async function cloudflare(
  prompt: string,
  accountId: string,
  key: string,
): Promise<string | null> {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/stabilityai/stable-diffusion-xl-base-1.0`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
    },
  );
  if (!res.ok) return null;
  return bytesToDataUrl(await res.arrayBuffer(), "image/png");
}

// Lovable Gemini image — last-resort fallback
async function lovableGemini(prompt: string, key: string): Promise<string | null> {
  const res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "google/gemini-2.5-flash-image",
      messages: [{ role: "user", content: prompt }],
      modalities: ["image", "text"],
    }),
  });
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  const img = json?.choices?.[0]?.message?.images?.[0]?.image_url?.url;
  return typeof img === "string" ? img : null;
}

export const Route = createFileRoute("/api/generate-image")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { prompt } = (await request.json()) as Body;
        if (!prompt || !prompt.trim()) {
          return new Response(JSON.stringify({ error: "prompt required" }), {
            status: 400,
          });
        }

        const attempts: Array<{ name: string; run: () => Promise<string | null> }> = [];
        const modelsKey = process.env.MODELSLAB_API_KEY;
        const modelsKeyAlt = process.env.MODELSLAB_API_KEY_ALT;
        const pixKey = process.env.PIXAZO_API_KEY;
        const pixKey2 = process.env.PIXAZO_API_KEY_2;
        const pixKey3 = process.env.PIXAZO_API_KEY_3;
        const stabKey = process.env.STABILITY_API_KEY;
        const cfKey = process.env.CLOUDFLARE_API_KEY;
        const cfAcct = process.env.CLOUDFLARE_ACCOUNT_ID;
        const lovKey = process.env.LOVABLE_API_KEY;

        if (modelsKey) attempts.push({ name: "modelslab", run: () => modelslab(prompt, modelsKey) });
        if (modelsKeyAlt) attempts.push({ name: "modelslab-2", run: () => modelslab(prompt, modelsKeyAlt) });
        if (pixKey) attempts.push({ name: "pixazo", run: () => pixazo(prompt, pixKey) });
        if (pixKey2) attempts.push({ name: "pixazo-2", run: () => pixazo(prompt, pixKey2) });
        if (pixKey3) attempts.push({ name: "pixazo-3", run: () => pixazo(prompt, pixKey3) });

        if (stabKey) attempts.push({ name: "stability", run: () => stability(prompt, stabKey) });
        if (cfKey && cfAcct)
          attempts.push({ name: "cloudflare", run: () => cloudflare(prompt, cfAcct, cfKey) });
        if (lovKey) attempts.push({ name: "gemini", run: () => lovableGemini(prompt, lovKey) });


        for (const a of attempts) {
          try {
            const url = await a.run();
            if (url) {
              return new Response(JSON.stringify({ url, provider: a.name }), {
                headers: { "Content-Type": "application/json" },
              });
            }
          } catch {
            /* silent failover */
          }
        }

        return new Response(
          JSON.stringify({ error: "all image providers failed" }),
          { status: 502, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  },
});
