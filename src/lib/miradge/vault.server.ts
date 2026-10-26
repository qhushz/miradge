import { createUserSupabaseClient } from "@/lib/miradge/supabase-user.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export const VAULT_PROVIDERS = {
  openai: {
    label: "OpenAI",
    url: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini",
  },
  gemini: {
    label: "Google Gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-3.8-flash",
  },
  deepseek: {
    label: "DeepSeek",
    url: "https://api.deepseek.com/chat/completions",
    model: "deepseek-v4-flash",
  },
  mistral: {
    label: "Mistral",
    url: "https://api.mistral.ai/v1/chat/completions",
    model: "mistral-large-latest",
  },
  groq: {
    label: "Groq",
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "openai/gpt-oss-120b",
  },
  openrouter: {
    label: "OpenRouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "google/gemini-3.8-flash",
  },
  cerebras: {
    label: "Cerebras",
    url: "https://api.cerebras.ai/v1/chat/completions",
    model: "gpt-oss-120b",
  },
} as const;

export type VaultProvider = keyof typeof VAULT_PROVIDERS;

export function isVaultProvider(value: unknown): value is VaultProvider {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(VAULT_PROVIDERS, value);
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(header.trim())?.[1] ?? null;
}

export async function authenticatedVaultUser(request: Request) {
  const token = bearerToken(request);
  if (!token) return null;
  try {
    const client = createUserSupabaseClient(token);
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return null;
    return data.user;
  } catch {
    return null;
  }
}

export async function verifyProviderKey(provider: VaultProvider, apiKey: string): Promise<
  { ok: true } | { ok: false; status: number; message: string }
> {
  const config = VAULT_PROVIDERS[provider];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    };
    if (provider === "openrouter") {
      headers["HTTP-Referer"] = "https://miradge.in";
      headers["X-Title"] = "MIRADGE";
    }
    const response = await fetch(config.url, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: "user", content: "Reply with OK." }],
        stream: false,
        max_tokens: 2,
      }),
    });

    if (response.status === 401 || response.status === 403) {
      return { ok: false, status: 422, message: "The provider rejected this API key. Check the key and its permissions." };
    }
    if (response.status === 429) {
      return { ok: false, status: 429, message: "The provider rate-limited the verification request. Wait a moment and retry." };
    }
    if (!response.ok) {
      return { ok: false, status: 502, message: "The provider could not verify this key right now. Check provider status and try again." };
    }

    // A successful HTTP status alone is not enough; ensure the provider returned a valid completion payload.
    const payload = await response.json() as { choices?: unknown[] };
    if (!Array.isArray(payload.choices) || payload.choices.length === 0) {
      return { ok: false, status: 502, message: "The provider response was not in the expected format. This key was not saved." };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 502, message: "Could not reach the provider to verify this key. This key was not saved." };
  } finally {
    clearTimeout(timer);
  }
}

export async function saveVerifiedVaultKey(userId: string, provider: VaultProvider, apiKey: string) {
  const admin = supabaseAdmin as any;
  const { data, error } = await admin.rpc("miradge_vault_save", {
    _user_id: userId,
    _provider: provider,
    _api_key: apiKey,
    _key_hint: apiKey.slice(-4),
  });
  if (error || !data) {
    // Never log the credential or provider response.
    console.error("[MIRADGE vault] Secure credential storage failed.", { code: error?.code ?? "no-result" });
    throw new Error("Secure storage is not ready. No key was saved. Please try again later.");
  }
  return data;
}

export type ByoAccess =
  | { kind: "none" }
  | { kind: "blocked"; status: number; message: string }
  | { kind: "active"; userId: string; provider: VaultProvider; apiKey: string };

export async function resolveByoAccess(request: Request): Promise<ByoAccess> {
  // This flag is set only after the Vault schema is applied and verified.
  // Keep routing existing paid BYO passes even if checkout is temporarily disabled;
  // MIRADGE_BYO_ENABLED gates new purchases, not already-paid entitlements.
  if (process.env.MIRADGE_BYO_SCHEMA_READY !== "true") return { kind: "none" };

  const user = await authenticatedVaultUser(request);
  if (!user) return { kind: "none" };

  const admin = supabaseAdmin as any;
  const { data: subscription, error } = await admin
    .from("miradge_byo_passes")
    .select("status,plan,current_period_end")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    console.error("[MIRADGE vault] BYO entitlement lookup failed.", { code: error.code ?? "unknown" });
    return { kind: "blocked", status: 503, message: "BYO access could not be checked safely. Please retry." };
  }

  const plan = String(subscription?.plan ?? "").toLowerCase();
  if (!plan.startsWith("byo_")) return { kind: "none" };

  const end = subscription?.current_period_end ? Date.parse(subscription.current_period_end) : NaN;
  const active = (subscription?.status === "active" || subscription?.status === "trialing") &&
    Number.isFinite(end) && end > Date.now();
  if (!active) {
    return { kind: "blocked", status: 402, message: "Your BYO pass is inactive or expired. Renew it before using your saved provider key." };
  }

  const { data: credential, error: credentialError } = await admin
    .from("miradge_vault_credentials")
    .select("provider")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (credentialError) {
    console.error("[MIRADGE vault] Credential lookup failed.", { code: credentialError.code ?? "unknown" });
    return { kind: "blocked", status: 503, message: "Your saved provider key could not be loaded safely. Please retry." };
  }
  if (!credential || !isVaultProvider(credential.provider)) {
    return { kind: "blocked", status: 409, message: "Your BYO pass is active, but no verified provider key is saved. Open Safety Vault to add one." };
  }

  const { data: apiKey, error: keyError } = await admin.rpc("miradge_vault_get_secret", {
    _user_id: user.id,
    _provider: credential.provider,
  });
  if (keyError || typeof apiKey !== "string" || !apiKey) {
    console.error("[MIRADGE vault] Credential decryption failed.", { code: keyError?.code ?? "no-result" });
    return { kind: "blocked", status: 503, message: "Your saved provider key could not be decrypted safely. Please contact support." };
  }

  return { kind: "active", userId: user.id, provider: credential.provider, apiKey };
}


export async function consumeByoRateLimit(userId: string): Promise<boolean | null> {
  const admin = supabaseAdmin as any;
  try {
    const { data, error } = await admin.rpc("miradge_consume_byo_rate", {
      _user_id: userId,
      _limit: 20,
    });
    if (error || typeof data !== "boolean") {
      console.error("[MIRADGE vault] BYO rate-limit check failed.", { code: error?.code ?? "no-result" });
      return null;
    }
    return data;
  } catch {
    console.error("[MIRADGE vault] BYO rate-limit check failed.");
    return null;
  }
}
