import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { authenticatedVaultUser, consumeVaultVerifyRateLimit, hasTrustedVaultOrigin, isVaultProvider } from "@/lib/miradge/vault.server";

export const Route = createFileRoute("/api/vault/keys")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (process.env.MIRADGE_BYO_SCHEMA_READY !== "true") {
          return Response.json({ error: "Safety Vault is not ready yet. No credentials were loaded." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
        const user = await authenticatedVaultUser(request);
        if (!user) {
          return Response.json({ error: "Sign in to manage your Safety Vault." }, { status: 401, headers: { "Cache-Control": "no-store" } });
        }
        const admin = supabaseAdmin as any;
        const { data, error } = await admin
          .from("miradge_vault_credentials")
          .select("id,provider,key_hint,verified_at,created_at,updated_at")
          .eq("user_id", user.id)
          .order("updated_at", { ascending: false });
        if (error) {
          console.error("[MIRADGE vault] Credential listing failed.", { code: error.code ?? "unknown" });
          return Response.json({ error: "Saved credentials are temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
        return Response.json({ credentials: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
      },
      DELETE: async ({ request }) => {
        if (!hasTrustedVaultOrigin(request)) {
          return Response.json({ error: "Cross-origin vault requests are not allowed." }, { status: 403, headers: { "Cache-Control": "no-store" } });
        }
        if (process.env.MIRADGE_BYO_SCHEMA_READY !== "true") {
          return Response.json({ error: "Safety Vault is not ready yet. No credentials were changed." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
        const user = await authenticatedVaultUser(request);
        if (!user) {
          return Response.json({ error: "Sign in to manage your Safety Vault." }, { status: 401, headers: { "Cache-Control": "no-store" } });
        }
        const provider = new URL(request.url).searchParams.get("provider");
        if (!isVaultProvider(provider)) {
          return Response.json({ error: "Choose a valid provider." }, { status: 400, headers: { "Cache-Control": "no-store" } });
        }
        const rateAllowed = await consumeVaultVerifyRateLimit(user.id);
        if (rateAllowed === null) {
          return Response.json({ error: "Vault protection is temporarily unavailable. The key was not deleted." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
        if (!rateAllowed) {
          return Response.json({ error: "Too many vault changes. Wait a minute before retrying." }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
        }
        const admin = supabaseAdmin as any;
        const { data, error } = await admin.rpc("miradge_vault_delete", {
          _user_id: user.id,
          _provider: provider,
        });
        if (error) {
          console.error("[MIRADGE vault] Credential deletion failed.", { code: error.code ?? "unknown" });
          return Response.json({ error: "The credential could not be deleted. Please retry." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
        if (data !== true) {
          return Response.json({ error: "No saved credential was found for that provider." }, { status: 404, headers: { "Cache-Control": "no-store" } });
        }
        return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
