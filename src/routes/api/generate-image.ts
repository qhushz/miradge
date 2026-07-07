import { createFileRoute } from "@tanstack/react-router";

type Body = { prompt?: string };

async function stability(prompt: string, key: string): Promise<string | null> {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("output_format", "png");
  form.append("aspect_ratio", "1:1");
  const res = await fetch("https://api.stability.ai/v2beta/stable-image/generate/core", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, Accept: "image/*" },
    body: form,
  });
  if (!res.ok) return null;
  const buf = new Uint8Array(await res.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
  const b64 = btoa(bin);
  return `data:image/png;base64,${b64}`;
}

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
  const json = await res.json();
  const img = json.choices?.[0]?.message?.images?.[0]?.image_url?.url;
  return img ?? null;
}

export const Route = createFileRoute("/api/generate-image")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { prompt } = (await request.json()) as Body;
        if (!prompt || !prompt.trim()) {
          return new Response(JSON.stringify({ error: "prompt required" }), { status: 400 });
        }

        const stabKey = process.env.STABILITY_API_KEY;
        const lovKey = process.env.LOVABLE_API_KEY;

        let url: string | null = null;
        let provider = "none";
        if (stabKey) {
          try {
            url = await stability(prompt, stabKey);
            if (url) provider = "stability";
          } catch {
            /* fallthrough */
          }
        }
        if (!url && lovKey) {
          try {
            url = await lovableGemini(prompt, lovKey);
            if (url) provider = "gemini";
          } catch {
            /* fallthrough */
          }
        }

        if (!url) {
          return new Response(JSON.stringify({ error: "all image providers failed" }), {
            status: 502,
          });
        }
        return new Response(JSON.stringify({ url, provider }), {
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  },
});
