import { createFileRoute } from "@tanstack/react-router";

type Body = { prompt?: string };

async function wavespeed(prompt: string, key: string): Promise<string | null> {
  const submit = await fetch(
    "https://api.wavespeed.ai/api/v3/wavespeed-ai/wan-2.1/t2v-480p",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prompt, size: "832*480", duration: 5 }),
    },
  );
  if (!submit.ok) return null;
  const submitJson = await submit.json();
  const id = submitJson?.data?.id;
  if (!id) return null;

  const deadline = Date.now() + 240_000; // 4 min
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 4000));
    const poll = await fetch(
      `https://api.wavespeed.ai/api/v3/predictions/${id}/result`,
      { headers: { Authorization: `Bearer ${key}` } },
    );
    if (!poll.ok) continue;
    const pj = await poll.json();
    const status = pj?.data?.status;
    if (status === "completed") {
      const out = pj?.data?.outputs?.[0];
      if (out) return out as string;
      return null;
    }
    if (status === "failed") return null;
  }
  return null;
}

export const Route = createFileRoute("/api/generate-video")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { prompt } = (await request.json()) as Body;
        if (!prompt || !prompt.trim()) {
          return new Response(JSON.stringify({ error: "prompt required" }), { status: 400 });
        }

        const wsKey = process.env.WAVESPEED_API_KEY;
        if (!wsKey) {
          return new Response(
            JSON.stringify({ error: "video provider not configured" }),
            { status: 503 },
          );
        }

        let url: string | null = null;
        try {
          url = await wavespeed(prompt, wsKey);
        } catch {
          /* ignore */
        }

        if (!url) {
          return new Response(
            JSON.stringify({ error: "video generation failed or timed out" }),
            { status: 502 },
          );
        }
        return new Response(JSON.stringify({ url, provider: "wavespeed" }), {
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  },
});
