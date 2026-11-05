import { createFileRoute } from "@tanstack/react-router";
import { quotaResponse } from "@/lib/miradge/quota.server";
import { consumeCredit, refundCredit } from "@/lib/miradge/credits.server";
import { LIMITS, badRequest, readJson, requireString } from "@/lib/miradge/validate.server";

type Body = { prompt?: unknown };

const IMAGE_PROVIDER_TIMEOUT_MS = 25_000;
const IMAGE_TOTAL_BUDGET_MS = 120_000;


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
async function modelslab(prompt: string, key: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch("https://modelslab.com/api/v6/realtime/text2img", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, prompt, width: "1024", height: "1024", samples: "1" }),
  });
  if (!res.ok) return null;
  const j = await res.json().catch(() => null);
  const url = j?.output?.[0] ?? j?.proxy_links?.[0] ?? j?.future_links?.[0];
  return typeof url === "string" ? url : null;
}

// Pixazo — text2img (OpenAI-compatible-ish)
async function pixazo(prompt: string, key: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch("https://api.pixazo.com/v1/images/generations", {
    method: "POST",
    signal,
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
async function stability(prompt: string, key: string, signal: AbortSignal): Promise<string | null> {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("output_format", "png");
  form.append("aspect_ratio", "1:1");
  const res = await fetch(
    "https://api.stability.ai/v2beta/stable-image/generate/core",
    {
      method: "POST",
    signal,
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
  signal: AbortSignal,
): Promise<string | null> {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/stabilityai/stable-diffusion-xl-base-1.0`,
    {
      method: "POST",
    signal,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
    },
  );
  if (!res.ok) return null;
  return bytesToDataUrl(await res.arrayBuffer(), "image/png");
}

// Lovable Gemini image — via gateway
async function lovableGemini(prompt: string, key: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
    method: "POST",
    signal,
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
async function geminiDirect(prompt: string, key: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent?key=${key}`,
    {
      method: "POST",
    signal,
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
async function openaiImage(prompt: string, key: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    signal,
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
async function hfFlux(prompt: string, key: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch(
    "https://api-inference.huggingface.co/models/black-forest-labs/FLUX.1-schnell",
    {
      method: "POST",
    signal,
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
async function openrouterImage(prompt: string, key: string, signal: AbortSignal): Promise<string | null> {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    signal,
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
        let prompt: string;
        try {
          const body = await readJson<Body>(request);
          prompt = requireString(body.prompt, LIMITS.prompt, "prompt");
        } catch (err) {
          return badRequest(err);
        }

        const credit = await consumeCredit(request, "images");
        if (!credit.allowed) {
          return quotaResponse({ ...credit, resource: "images" });
        }


        const attempts: Array<{ name: string; run: (signal: AbortSignal) => Promise<string | null> }> = [];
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

        if (modelsKey) attempts.push({ name: "modelslab", run: (signal) => modelslab(prompt, modelsKey, signal) });
        if (modelsKeyAlt) attempts.push({ name: "modelslab-2", run: (signal) => modelslab(prompt, modelsKeyAlt, signal) });
        if (pixKey) attempts.push({ name: "pixazo", run: (signal) => pixazo(prompt, pixKey, signal) });
        if (pixKey2) attempts.push({ name: "pixazo-2", run: (signal) => pixazo(prompt, pixKey2, signal) });
        if (pixKey3) attempts.push({ name: "pixazo-3", run: (signal) => pixazo(prompt, pixKey3, signal) });
        if (stabKey) attempts.push({ name: "stability", run: (signal) => stability(prompt, stabKey, signal) });
        if (cfKey && cfAcct)
          attempts.push({ name: "cloudflare", run: (signal) => cloudflare(prompt, cfAcct, cfKey, signal) });

        // Brain-model fallbacks — text APIs that can also render images
        if (lovKey) attempts.push({ name: "gemini-gateway", run: (signal) => lovableGemini(prompt, lovKey, signal) });
        geminiKeys.forEach((k, i) =>
          attempts.push({ name: `gemini-direct${i ? `-${i + 1}` : ""}`, run: (signal) => geminiDirect(prompt, k, signal) }),
        );
        openaiKeys.forEach((k, i) =>
          attempts.push({ name: `openai${i ? `-${i + 1}` : ""}`, run: (signal) => openaiImage(prompt, k, signal) }),
        );
        openrouterKeys.forEach((k, i) =>
          attempts.push({ name: `openrouter${i ? `-${i + 1}` : ""}`, run: (signal) => openrouterImage(prompt, k, signal) }),
        );
        if (hfKey) attempts.push({ name: "hf-flux", run: (signal) => hfFlux(prompt, hfKey, signal) });

        const totalDeadline = Date.now() + IMAGE_TOTAL_BUDGET_MS;
        for (const a of attempts) {
          const remainingMs = totalDeadline - Date.now();
          if (remainingMs <= 0) break;
          const controller = new AbortController();
          const timeoutMs = Math.min(IMAGE_PROVIDER_TIMEOUT_MS, remainingMs);
          const timer = setTimeout(() => controller.abort(), timeoutMs);
          try {
            const url = await a.run(controller.signal);
            if (url) {
              console.info("[MIRADGE image generation] provider succeeded", { provider: a.name });
              return new Response(JSON.stringify({ url }), {
                headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
              });
            }
          } catch (error) {
            console.warn("[MIRADGE image generation] provider attempt failed", {
              provider: a.name,
              reason: controller.signal.aborted ? "timeout" : error instanceof Error ? error.name : "unknown",
            });
          } finally {
            clearTimeout(timer);
          }
        }

        await refundCredit(request, "images");
        return new Response(
          JSON.stringify({ error: "Traffic is high right now — please retry." }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        );

      },
    },
  },
});
