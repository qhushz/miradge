import { createFileRoute } from "@tanstack/react-router";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { consumeCredit, refundCredit } from "@/lib/miradge/credits.server";
import { MIRADGE_SYSTEM_PROMPT } from "@/lib/miradge/persona";

const REALTIME_MODEL = "gpt-realtime";
const AUDIO_RESERVATION_MINUTES = 5;

export const Route = createFileRoute("/api/realtime")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const declaredLength = Number(request.headers.get("content-length") ?? "0");
        if (declaredLength > 512 * 1024) {
          return Response.json({ error: "Realtime request is too large." }, { status: 413 });
        }

        const quota = await consumeQuota(request);
        if (!quota.allowed) return quotaResponse(quota);
        const credit = await consumeCredit(request, "audio_minutes", AUDIO_RESERVATION_MINUTES);
        if (!credit.allowed) {
          await refundCredit(request, "requests");
          return quotaResponse({ ...credit, resource: "audio_minutes" });
        }

        const keys = [
          process.env["OPENAI_API_KEY"],
          process.env["OPENAI_API_KEY_2"],
          process.env["OPENAI_API_KEY_3"],
        ].filter((value): value is string => Boolean(value));

        if (keys.length === 0) {
          await refundCredit(request, "audio_minutes", AUDIO_RESERVATION_MINUTES);
          await refundCredit(request, "requests");
          return Response.json(
            { error: "Realtime voice is not configured." },
            { status: 503 },
          );
        }

        const contentType = request.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          await refundCredit(request, "audio_minutes", AUDIO_RESERVATION_MINUTES);
          await refundCredit(request, "requests");
          return Response.json({ error: "Expected JSON body." }, { status: 400 });
        }

        let body: { sdp?: unknown };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          await refundCredit(request, "audio_minutes", AUDIO_RESERVATION_MINUTES);
          await refundCredit(request, "requests");
          return Response.json({ error: "Invalid JSON." }, { status: 400 });
        }

        if (typeof body.sdp !== "string" || !body.sdp.trim() || body.sdp.length > 400_000) {
          await refundCredit(request, "audio_minutes", AUDIO_RESERVATION_MINUTES);
          await refundCredit(request, "requests");
          return Response.json({ error: "SDP offer required." }, { status: 400 });
        }

        const session = {
          type: "realtime",
          model: REALTIME_MODEL,
          instructions:
            MIRADGE_SYSTEM_PROMPT +
            "\n\nVOICE MODE: Speak naturally, briefly, directly, and confidently. Keep the Architect relationship and MIRADGE personality, but do not force jokes into serious conversations. Never claim an action happened unless a tool confirms it. For website-opening requests, use the MIRADGE command tool. If a tool is unavailable, say so.",
          audio: {
            input: {
              noise_reduction: { type: "near_field" },
              transcription: { model: "gpt-4o-mini-transcribe", language: "en" },
              turn_detection: {
                type: "server_vad",
                create_response: true,
                interrupt_response: true,
                silence_duration_ms: 500,
              },
            },
            output: {
              voice: "marin",
              speed: 1,
            },
          },
          tools: [
            {
              type: "function",
              name: "run_miradge_command",
              description:
                "Queue a browser/agent command when the user explicitly asks MIRADGE to open or navigate to a website.",
              parameters: {
                type: "object",
                properties: {
                  command: { type: "string", description: "The exact user command, e.g. 'open youtube'." },
                },
                required: ["command"],
                additionalProperties: false,
              },
            },
          ],
          tool_choice: "auto",
        };

        const form = new FormData();
        form.append("sdp", new Blob([body.sdp], { type: "application/sdp" }), "offer.sdp");
        form.append("session", new Blob([JSON.stringify(session)], { type: "application/json" }), "session.json");

        let lastStatus = 503;
        let lastAnswer = "";

        for (const key of keys) {
          try {
            const response = await fetch("https://api.openai.com/v1/realtime/calls", {
              method: "POST",
              headers: { Authorization: `Bearer ${key}` },
              body: form,
            });
            lastStatus = response.status;
            lastAnswer = await response.text();
            if (response.ok) {
              return new Response(lastAnswer, {
                status: response.status,
                headers: {
                  "Content-Type": response.headers.get("content-type") ?? "application/sdp",
                  "Cache-Control": "no-store",
                },
              });
            }
          } catch {
            // Rotate to the next configured OpenAI key.
          }
        }

        await refundCredit(request, "audio_minutes", AUDIO_RESERVATION_MINUTES);
        await refundCredit(request, "requests");
        return new Response(
          JSON.stringify({ error: "Live voice is temporarily unavailable." }),
          { status: lastStatus >= 500 ? 503 : lastStatus, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } },
        );
      },
    },
  },
});
