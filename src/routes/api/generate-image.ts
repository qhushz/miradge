import { createFileRoute } from "@tanstack/react-router";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { consumeCredit, refundCredit } from "@/lib/miradge/credits.server";
import { LIMITS, badRequest, readJson, requireString } from "@/lib/miradge/validate.server";

type Body = { prompt?: unknown };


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

// Lovable Gemini image — via gateway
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

// Direct Google Gemini image (native API) — brain-model fallback
async function geminiDirect(prompt: string, key: string): Promise<string | null> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent?key=${key}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["IMAGE", "TEXT"] },
      }),
    },
  );
  if (!res.ok) return null;
  const j = await res.json().catch(() => null);
  const parts = j?.candidates?.[0]?.content?.parts ?? [];
  for (const p of parts) {
    const data = p?.inlineData?.data ?? p?.inline_data?.data;
    const mime = p?.inlineData?.mimeType ?? p?.inline_data?.mime_type ?? "image/png";
    if (data) return `data:${mime};base64,${data}`;
  }
  return null;
}

// OpenAI gpt-image-1 — brain-model fallback
async function openaiImage(prompt: string, key: string): Promise<string | null> {
  const res = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "gpt-image-1", prompt, size: "1024x1024", n: 1 }),
  });
  if (!res.ok) return null;
  const j = await res.json().catch(() => null);
  const item = j?.data?.[0];
  if (!item) return null;
  if (typeof item.url === "string") return item.url;
  if (typeof item.b64_json === "string") return `data:image/png;base64,${item.b64_json}`;
  return null;
}

// HuggingFace FLUX schnell — brain-model fallback
async function hfFlux(prompt: string, key: string): Promise<string | null> {
  const res = await fetch(
    "https://api-inference.huggingface.co/models/black-forest-labs/FLUX.1-schnell",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ inputs: prompt }),
    },
  );
  if (!res.ok) return null;
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.startsWith("image/")) return null;
  return bytesToDataUrl(await res.arrayBuffer(), ct || "image/png");
}

// OpenRouter image-capable model — brain-model fallback
async function openrouterImage(prompt: string, key: string): Promise<string | null> {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "google/gemini-2.5-flash-image-preview",
      messages: [{ role: "user", content: prompt }],
      modalities: ["image", "text"],
    }),
  });
  if (!res.ok) return null;
  const j = await res.json().catch(() => null);
  const msg = j?.choices?.[0]?.message;
  const img =
    msg?.images?.[0]?.image_url?.url ??
    msg?.images?.[0]?.url ??
    (Array.isArray(msg?.content)
      ? msg.content.find((c: any) => c?.image_url?.url)?.image_url?.url
      : null);
  return typeof img === "string" ? img : null;
}

export const Route = createFileRoute("/api/generate-image")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const quota = await consumeQuota(request);
        if (!quota.allowed) return quotaResponse(quota);

        let prompt: string;
        try {
          const body = await readJson<Body>(request);
          prompt = requireString(body.prompt, LIMITS.prompt, "prompt");
        } catch (err) {
          await refundCredit(request, "requests");
          return badRequest(err);
        }

        const credit = await consumeCredit(request, "images");
        if (!credit.allowed) {
          await refundCredit(request, "requests");
          return quotaResponse({ ...credit, resource: "images" });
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
        const geminiKeys = [
          process.env.GEMINI_API_KEY,
          process.env.GEMINI_API_KEY_2,
          process.env.GEMINI_API_KEY_3,
        ].filter(Boolean) as string[];
        const openaiKeys = [
          process.env.OPENAI_API_KEY,
          process.env.OPENAI_API_KEY_2,
          process.env.OPENAI_API_KEY_3,
        ].filter(Boolean) as string[];
        const openrouterKeys = [
          process.env.OPENROUTER_API_KEY,
          process.env.OPENROUTER_API_KEY_2,
          process.env.OPENROUTER_API_KEY_3,
        ].filter(Boolean) as string[];
        const hfKey = process.env.HUGGINGFACE_API_KEY;

        if (modelsKey) attempts.push({ name: "modelslab", run: () => modelslab(prompt, modelsKey) });
        if (modelsKeyAlt) attempts.push({ name: "modelslab-2", run: () => modelslab(prompt, modelsKeyAlt) });
        if (pixKey) attempts.push({ name: "pixazo", run: () => pixazo(prompt, pixKey) });
        if (pixKey2) attempts.push({ name: "pixazo-2", run: () => pixazo(prompt, pixKey2) });
        if (pixKey3) attempts.push({ name: "pixazo-3", run: () => pixazo(prompt, pixKey3) });
        if (stabKey) attempts.push({ name: "stability", run: () => stability(prompt, stabKey) });
        if (cfKey && cfAcct)
          attempts.push({ name: "cloudflare", run: () => cloudflare(prompt, cfAcct, cfKey) });

        // Brain-model fallbacks — text APIs that can also render images
        if (lovKey) attempts.push({ name: "gemini-gateway", run: () => lovableGemini(prompt, lovKey) });
        geminiKeys.forEach((k, i) =>
          attempts.push({ name: `gemini-direct${i ? `-${i + 1}` : ""}`, run: () => geminiDirect(prompt, k) }),
        );
        openaiKeys.forEach((k, i) =>
          attempts.push({ name: `openai${i ? `-${i + 1}` : ""}`, run: () => openaiImage(prompt, k) }),
        );
        openrouterKeys.forEach((k, i) =>
          attempts.push({ name: `openrouter${i ? `-${i + 1}` : ""}`, run: () => openrouterImage(prompt, k) }),
        );
        if (hfKey) attempts.push({ name: "hf-flux", run: () => hfFlux(prompt, hfKey) });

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

        await refundCredit(request, "images");
        await refundCredit(request, "requests");
        return new Response(
          JSON.stringify({ error: "Traffic is high right now — please retry." }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        );

      },
    },
  },
});
