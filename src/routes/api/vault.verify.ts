import { createFileRoute } from "@tanstack/react-router";
import {
  authenticatedVaultUser,
  consumeVaultVerifyRateLimit,
  hasTrustedVaultOrigin,
  isVaultProvider,
  saveVerifiedVaultKey,
  verifyProviderKey,
} from "@/lib/miradge/vault.server";

export const Route = createFileRoute("/api/vault/verify")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!hasTrustedVaultOrigin(request)) {
          return Response.json({ error: "Cross-origin vault requests are not allowed." }, { status: 403, headers: { "Cache-Control": "no-store" } });
        }
        if (process.env.MIRADGE_BYO_SCHEMA_READY !== "true") {
          return Response.json({ error: "Safety Vault secure storage is not ready. Your key was not verified or saved." }, {
            status: 503,
            headers: { "Cache-Control": "no-store" },
          });
        }
        const user = await authenticatedVaultUser(request);
        if (!user) {
          return Response.json({ error: "Sign in to manage your Safety Vault." }, {
            status: 401,
            headers: { "Cache-Control": "no-store" },
          });
        }

        let body: { provider?: unknown; apiKey?: unknown };
        try {
          const raw = await request.text();
          if (raw.length > 12_000) {
            return Response.json({ error: "Request is too large." }, { status: 413, headers: { "Cache-Control": "no-store" } });
          }
          body = JSON.parse(raw);
        } catch {
          return Response.json({ error: "A valid JSON request is required." }, { status: 400, headers: { "Cache-Control": "no-store" } });
        }

        if (!isVaultProvider(body.provider) || typeof body.apiKey !== "string") {
          return Response.json({ error: "Choose a supported provider and enter its API key." }, { status: 400, headers: { "Cache-Control": "no-store" } });
        }
        const apiKey = body.apiKey.trim();
        if (apiKey.length < 8 || apiKey.length > 4096 || /[\r\n]/.test(apiKey)) {
          return Response.json({ error: "The API key format or length is invalid." }, { status: 400, headers: { "Cache-Control": "no-store" } });
        }

        // Verification may call billable provider endpoints. Limit it before any outbound request.
        const rateAllowed = await consumeVaultVerifyRateLimit(user.id);
        if (rateAllowed === null) {
          return Response.json({ error: "Credential verification protection is temporarily unavailable. No provider request was started." }, {
            status: 503,
            headers: { "Cache-Control": "no-store" },
          });
        }
        if (!rateAllowed) {
          return Response.json({ error: "Too many key verification attempts. Wait a minute before retrying." }, {
            status: 429,
            headers: { "Cache-Control": "no-store", "Retry-After": "60" },
          });
        }

        const verification = await verifyProviderKey(body.provider, apiKey);
        if (!verification.ok) {
          return Response.json({ error: verification.message }, {
            status: verification.status,
            headers: { "Cache-Control": "no-store" },
          });
        }

        try {
          const credential = await saveVerifiedVaultKey(user.id, body.provider, apiKey);
          return Response.json({ ok: true, credential }, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch (error) {
          return Response.json({
            error: error instanceof Error ? error.message : "Secure storage is not ready. No key was saved.",
          }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
      },
    },
  },
});
