import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  authenticatedVaultUser,
  consumeVaultVerifyRateLimit,
  hasTrustedVaultOrigin,
  isVaultProvider,
  verifyProviderKey,
} from "@/lib/miradge/vault.server";

export const Route = createFileRoute("/api/vault/health")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!hasTrustedVaultOrigin(request)) {
          return Response.json({ error: "Cross-origin vault requests are not allowed." }, { status: 403, headers: { "Cache-Control": "no-store" } });
        }
        if (process.env.MIRADGE_BYO_SCHEMA_READY !== "true") {
          return Response.json({ error: "Safety Vault is not ready yet." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
        const user = await authenticatedVaultUser(request);
        if (!user) {
          return Response.json({ error: "Sign in to check saved provider keys." }, { status: 401, headers: { "Cache-Control": "no-store" } });
        }

        const admin = supabaseAdmin as any;
        const { data: credentials, error } = await admin
          .from("miradge_vault_credentials")
          .select("provider,updated_at")
          .eq("user_id", user.id)
          .order("updated_at", { ascending: false });

        if (error) {
          console.error("[MIRADGE vault] Health-check credential listing failed.", { code: error.code ?? "unknown" });
          return Response.json({ error: "Saved credentials could not be loaded safely." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }

        // Count provider probes, not just button presses: one health request can
        // trigger multiple billable upstream generations. Fail closed before any provider call.
        const providerCount = Math.max(1, Math.min((credentials ?? []).length, 10));
        const allowed = await consumeVaultVerifyRateLimit(user.id, providerCount, 10);
        if (allowed === null) {
          return Response.json({ error: "Health checks are temporarily unavailable. No provider requests were started." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
        if (!allowed) {
          return Response.json({ error: "Provider health-check budget reached. Wait a minute before checking again." }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
        }

        const results = await Promise.all((credentials ?? []).map(async (credential: { provider: string; updated_at: string }) => {
          const provider = credential.provider;
          if (!isVaultProvider(provider)) return { provider, status: "unavailable", latencyMs: null, checkedAt: new Date().toISOString(), reason: "Unsupported provider" };
          const started = Date.now();
          try {
            const { data: apiKey, error: keyError } = await admin.rpc("miradge_vault_get_secret", { _user_id: user.id, _provider: provider });
            if (keyError || typeof apiKey !== "string" || !apiKey) {
              return { provider, status: "unavailable", latencyMs: Date.now() - started, checkedAt: new Date().toISOString(), reason: "Saved key could not be decrypted" };
            }
            const check = await verifyProviderKey(provider, apiKey);
            return {
              provider,
              status: check.ok ? "healthy" : "unavailable",
              latencyMs: check.latencyMs,
              checkedAt: new Date().toISOString(),
              reason: check.ok ? "Model generated a test reply successfully." : check.message,
            };
          } catch {
            return { provider, status: "unavailable", latencyMs: Date.now() - started, checkedAt: new Date().toISOString(), reason: "Health check failed unexpectedly" };
          }
        }));

        return Response.json({ results }, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
