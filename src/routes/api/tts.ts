import { createFileRoute } from "@tanstack/react-router";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { consumeCredit, refundCredit } from "@/lib/miradge/credits.server";
import {
  LIMITS,
  badRequest,
  optionalString,
  readJson,
  requireString,
} from "@/lib/miradge/validate.server";

type Body = { text?: unknown; voice?: unknown; mood?: unknown };

// Delivery styles, picked by the app from how the reply feels. Allow-listed numbers only; never passed through raw.
const MOODS: Record<string, { stability: number; style: number; speed: number }> = {
  warm: { stability: 0.42, style: 0.5, speed: 1.0 },
  dry: { stability: 0.6, style: 0.3, speed: 0.96 },
  excited: { stability: 0.3, style: 0.8, speed: 1.08 },
  calm: { stability: 0.68, style: 0.12, speed: 0.95 },
};


// Voice catalogue exposed to the UI. Each entry maps to a provider-specific id.
const VOICES: Record<string, { eleven: string; minimax: string; openai: string }> = {
  aria: { eleven: "9BWtsMINqrJLrRacOk9x", minimax: "English_graceful_lady", openai: "shimmer" },
  roger: { eleven: "CwhRBWXzGAHq8TQ4Fs17", minimax: "English_ManWithDeepVoice", openai: "onyx" },
  sarah: { eleven: "EXAVITQu4vr4xnSDxMaL", minimax: "English_Soft-spokenGirl", openai: "nova" },
  george: { eleven: "JBFqnCBsd6RMkjVDRZzb", minimax: "English_Wiselector", openai: "echo" },
  charlie: { eleven: "IKne3meq5aSn9XLyUdCD", minimax: "English_PlayfulMan", openai: "fable" },
  lily: { eleven: "pFZP5JQG7iQjIQuC4Bku", minimax: "English_SweetGirl", openai: "alloy" },
};

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function hexToBase64(hex: string): string {
  const clean = hex.trim();
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.substr(i * 2, 2), 16);
  }
  return toBase64(bytes.buffer);
}

async function elevenlabs(text: string, voiceId: string, mood = MOODS.warm): Promise<string | null> {
  const key = process.env["ELEVENLABS_API_KEY"];
  if (!key) return null;
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        model_id: "eleven_multilingual_v2",
        voice_settings: { stability: mood.stability, similarity_boost: 0.8, style: mood.style, speed: mood.speed, use_speaker_boost: true },
      }),
    },
  );
  if (!res.ok) return null;
  return `data:audio/mpeg;base64,${toBase64(await res.arrayBuffer())}`;
}

async function minimax(text: string, voiceId: string): Promise<string | null> {
  const key = process.env["MINIMAX_API_KEY"];
  const group = process.env["MINIMAX_GROUP_ID"];
  if (!key) return null;
  const url = group
    ? `https://api.minimax.io/v1/t2a_v2?GroupId=${group}`
    : "https://api.minimax.io/v1/t2a_v2";
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "speech-02-turbo",
      text,
      stream: false,
      voice_setting: { voice_id: voiceId, speed: 1, vol: 1, pitch: 0 },
      audio_setting: { sample_rate: 32000, bitrate: 128000, format: "mp3", channel: 1 },
    }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { data?: { audio?: string } };
  const hex = json?.data?.audio;
  if (!hex) return null;
  return `data:audio/mpeg;base64,${hexToBase64(hex)}`;
}

async function lovableTts(text: string, voice: string): Promise<string | null> {
  const key = process.env["LOVABLE_API_KEY"];
  if (!key) return null;
  const res = await fetch("https://ai.gateway.lovable.dev/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "openai/gpt-4o-mini-tts",
      input: text,
      voice,
      response_format: "mp3",
    }),
  });
  if (!res.ok) return null;
  return `data:audio/mpeg;base64,${toBase64(await res.arrayBuffer())}`;
}

export const Route = createFileRoute("/api/tts")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const quota = await consumeQuota(request, { failClosed: true });
        if (!quota.allowed) return quotaResponse(quota);
        let audioUnits = 1;
        let mood = MOODS.warm;

        let clipped: string;
        let voice: string;
        try {
          const body = await readJson<Body>(request);
          clipped = requireString(body.text, LIMITS.ttsText, "text");
          audioUnits = Math.max(1, Math.ceil(clipped.length / 900));
          voice = optionalString(body.voice, 32);
          mood = MOODS[optionalString(body.mood, 16)] ?? MOODS.warm;
        } catch (err) {
          await refundCredit(request, "requests");
          return badRequest(err);
        }
        // Voice is an allow-list key only — never passed through to a provider raw.
        const picked = VOICES[voice] ?? VOICES.aria;
        const credit = await consumeCredit(request, "audio_minutes", audioUnits);
        if (!credit.allowed) {
          await refundCredit(request, "requests");
          return quotaResponse({ ...credit, resource: "audio_minutes" });
        }


        for (const attempt of [
          () => elevenlabs(clipped, picked.eleven, mood),
          () => minimax(clipped, picked.minimax),
          () => lovableTts(clipped, picked.openai),
        ]) {
          try {
            const audio = await attempt();
            if (audio) {
              return new Response(JSON.stringify({ audio }), {
                headers: { "Content-Type": "application/json" },
              });
            }
          } catch {
            continue;
          }
        }
        await refundCredit(request, "audio_minutes", audioUnits);
        await refundCredit(request, "requests");
        return new Response(
          JSON.stringify({ error: "Online voice providers are unavailable.", code: "TTS_PROVIDER_UNAVAILABLE" }),
          { status: 503, headers: { "Content-Type": "application/json" } },
        );
      },
    },
  },
});
