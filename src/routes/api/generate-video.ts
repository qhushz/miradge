import { createFileRoute } from "@tanstack/react-router";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { consumeCredit, refundCredit } from "@/lib/miradge/credits.server";
import { LIMITS, badRequest, readJson, requireString } from "@/lib/miradge/validate.server";


const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- Kling (Klingai) ----
async function kling(prompt: string, key: string): Promise<string | null> {
  const submit = await fetch("https://api.klingai.com/v1/videos/text2video", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, duration: "5", aspect_ratio: "16:9" }),
  });
  if (!submit.ok) return null;
  const sj = await submit.json().catch(() => null);
  const id = sj?.data?.task_id;
  if (!id) return null;
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    await sleep(5000);
    const p = await fetch(`https://api.klingai.com/v1/videos/text2video/${id}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!p.ok) continue;
    const pj = await p.json().catch(() => null);
    const status = pj?.data?.task_status;
    if (status === "succeed") {
      return pj?.data?.task_result?.videos?.[0]?.url ?? null;
    }
    if (status === "failed") return null;
  }
  return null;
}

// ---- Hailuo (MiniMax) ----
async function hailuo(prompt: string, key: string): Promise<string | null> {
  const submit = await fetch("https://api.minimaxi.chat/v1/video_generation", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "T2V-01", prompt }),
  });
  if (!submit.ok) return null;
  const sj = await submit.json().catch(() => null);
  const id = sj?.task_id;
  if (!id) return null;
  const deadline = Date.now() + 240_000;
  let fileId: string | null = null;
  while (Date.now() < deadline) {
    await sleep(5000);
    const p = await fetch(
      `https://api.minimaxi.chat/v1/query/video_generation?task_id=${id}`,
      { headers: { Authorization: `Bearer ${key}` } },
    );
    if (!p.ok) continue;
    const pj = await p.json().catch(() => null);
    const status = pj?.status;
    if (status === "Success") {
      fileId = pj?.file_id ?? null;
      break;
    }
    if (status === "Fail") return null;
  }
  if (!fileId) return null;
  const f = await fetch(
    `https://api.minimaxi.chat/v1/files/retrieve?file_id=${fileId}`,
    { headers: { Authorization: `Bearer ${key}` } },
  );
  if (!f.ok) return null;
  const fj = await f.json().catch(() => null);
  return fj?.file?.download_url ?? null;
}

// ---- WaveSpeed ----
async function wavespeed(prompt: string, key: string): Promise<string | null> {
  const submit = await fetch(
    "https://api.wavespeed.ai/api/v3/wavespeed-ai/wan-2.1/t2v-480p",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, size: "832*480", duration: 5 }),
    },
  );
  if (!submit.ok) return null;
  const sj = await submit.json().catch(() => null);
  const id = sj?.data?.id;
  if (!id) return null;
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    await sleep(4000);
    const p = await fetch(
      `https://api.wavespeed.ai/api/v3/predictions/${id}/result`,
      { headers: { Authorization: `Bearer ${key}` } },
    );
    if (!p.ok) continue;
    const pj = await p.json().catch(() => null);
    const status = pj?.data?.status;
    if (status === "completed") return pj?.data?.outputs?.[0] ?? null;
    if (status === "failed") return null;
  }
  return null;
}

// ---- PixVerse ----
async function pixverse(prompt: string, key: string): Promise<string | null> {
  const submit = await fetch("https://app-api.pixverse.ai/openapi/v2/video/text/generate", {
    method: "POST",
    headers: {
      "API-KEY": key,
      "Ai-trace-id": crypto.randomUUID(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ prompt, quality: "540p", duration: 5, model: "v3.5" }),
  });
  if (!submit.ok) return null;
  const sj = await submit.json().catch(() => null);
  const id = sj?.Resp?.video_id;
  if (!id) return null;
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    await sleep(5000);
    const p = await fetch(
      `https://app-api.pixverse.ai/openapi/v2/video/result/${id}`,
      {
        headers: { "API-KEY": key, "Ai-trace-id": crypto.randomUUID() },
      },
    );
    if (!p.ok) continue;
    const pj = await p.json().catch(() => null);
    const status = pj?.Resp?.status;
    if (status === 1) return pj?.Resp?.url ?? null;
    if (status === 7 || status === 8) return null;
  }
  return null;
}

// ---- Vidu ----
async function vidu(prompt: string, key: string): Promise<string | null> {
  const submit = await fetch("https://api.vidu.com/ent/v2/text2video", {
    method: "POST",
    headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "vidu2.0", style: "general", prompt, duration: 4 }),
  });
  if (!submit.ok) return null;
  const sj = await submit.json().catch(() => null);
  const id = sj?.task_id;
  if (!id) return null;
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    await sleep(5000);
    const p = await fetch(`https://api.vidu.com/ent/v2/tasks/${id}/creations`, {
      headers: { Authorization: `Token ${key}` },
    });
    if (!p.ok) continue;
    const pj = await p.json().catch(() => null);
    const state = pj?.state;
    if (state === "success") return pj?.creations?.[0]?.url ?? null;
    if (state === "failed") return null;
  }
  return null;
}

export const Route = createFileRoute("/api/generate-video")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const quota = await consumeQuota(request, { failClosed: true });
        if (!quota.allowed) return quotaResponse(quota);

        let prompt: string;
        try {
          const body = await readJson<{ prompt?: unknown }>(request);
          prompt = requireString(body.prompt, LIMITS.prompt, "prompt");
        } catch (err) {
          await refundCredit(request, "requests");
          return badRequest(err);
        }

        const credit = await consumeCredit(request, "videos");
        if (!credit.allowed) {
          await refundCredit(request, "requests");
          return quotaResponse({ ...credit, resource: "videos" });
        }


        const attempts: Array<{ name: string; run: () => Promise<string | null> }> = [];
        const klingKey = process.env.KLING_API_KEY;
        const klingKey2 = process.env.KLING_API_KEY_2;
        const klingKey3 = process.env.KLING_API_KEY_3;
        const hailKey = process.env.HAILUO_API_KEY;
        const hailKeyAlt = process.env.HAILUO_API_KEY_ALT;
        const wsKey = process.env.WAVESPEED_API_KEY;
        const pxKey = process.env.PIXVERSE_API_KEY;
        const viduKey = process.env.VIDU_API_KEY;

        if (klingKey) attempts.push({ name: "kling", run: () => kling(prompt, klingKey) });
        if (klingKey2) attempts.push({ name: "kling-2", run: () => kling(prompt, klingKey2) });
        if (klingKey3) attempts.push({ name: "kling-3", run: () => kling(prompt, klingKey3) });

        if (hailKey) attempts.push({ name: "hailuo", run: () => hailuo(prompt, hailKey) });
        if (hailKeyAlt) attempts.push({ name: "hailuo-2", run: () => hailuo(prompt, hailKeyAlt) });
        if (wsKey) attempts.push({ name: "wavespeed", run: () => wavespeed(prompt, wsKey) });
        if (pxKey) attempts.push({ name: "pixverse", run: () => pixverse(prompt, pxKey) });
        if (viduKey) attempts.push({ name: "vidu", run: () => vidu(prompt, viduKey) });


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

        await refundCredit(request, "videos");
        await refundCredit(request, "requests");
        return new Response(
          JSON.stringify({ error: "all video providers failed" }),
          { status: 502, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  },
});
