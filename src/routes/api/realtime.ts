import { createFileRoute } from "@tanstack/react-router";
import { consumeQuota, consumeResource, quotaResponse } from "@/lib/miradge/quota.server";
import { MIRADGE_SYSTEM_PROMPT } from "@/lib/miradge/persona";

const REALTIME_MODEL = "gpt-realtime";

export const Route = createFileRoute("/api/realtime")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const quota = await consumeQuota(request);
        if (!quota.allowed) return quotaResponse(quota);

        const audioCredit = await consumeResource(request, "audio_minutes", 1, { endpoint: "realtime" });
        if (!audioCredit.allowed) return quotaResponse(audioCredit);

        const key = process.env["OPENAI_API_KEY"];
        if (!key) {
          return Response.json(
            { error: "Realtime voice is not configured. Add OPENAI_API_KEY on the server." },
            { status: 503 },
          );
        }

        const contentType = request.headers.get("content-type") ?? "";
        if (!contentType.includes("application/json")) {
          return Response.json({ error: "Expected JSON body." }, { status: 400 });
        }

        let body: { sdp?: unknown };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return Response.json({ error: "Invalid JSON." }, { status: 400 });
        }

        if (typeof body.sdp !== "string" || !body.sdp.trim()) {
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
        form.append("sdp", body.sdp);
        form.append("session", new Blob([JSON.stringify(session)], { type: "application/json" }), "session.json");

        const response = await fetch("https://api.openai.com/v1/realtime/calls", {
          method: "POST",
          headers: { Authorization: `Bearer ${key}` },
          body: form,
        });

        const answer = await response.text();
        return new Response(answer, {
          status: response.status,
          headers: {
            "Content-Type": response.headers.get("content-type") ?? "application/sdp",
          },
        });
      },
    },
  },
});
