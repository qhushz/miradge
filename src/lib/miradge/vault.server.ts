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
    model: "deepseek-flash",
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

type ProviderErrorPayload = {
  error?: {
    code?: unknown;
    status?: unknown;
    type?: unknown;
    message?: unknown;
  };
  message?: unknown;
};

function safeProviderErrorCode(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload as ProviderErrorPayload;
  const candidate = value.error && typeof value.error === "object"
    ? value.error.code ?? value.error.status ?? value.error.type
    : undefined;
  if (typeof candidate !== "string" || !/^[a-zA-Z0-9_.-]{1,80}$/.test(candidate)) return null;
  return candidate;
}

function providerFailureMessage(provider: VaultProvider, status: number, code: string | null): string {
  if (status === 401 && code === "invalid_api_key") {
    return "The provider rejected this API key as invalid. Check that it is copied completely and belongs to the selected provider. No key was saved.";
  }
  if (status === 401 || status === 403) {
    return "The provider rejected this API key or its permissions. Check the key and that it is enabled for API access. No key was saved.";
  }
  if (status === 402) {
    if (provider === "cerebras") {
      return "Cerebras requires an active subscription or available credits for this account or organization. Check Cerebras billing and confirm the key belongs to the account you funded. No key was saved.";
    }
    return "The provider requires billing or available credits before this key can be used. Check the provider account. No key was saved.";
  }
  if (status === 429) {
    return "The provider rate-limited or quota-limited verification. Check your provider quota and retry later.";
  }
  if (status === 400 || status === 404 || status === 422) {
    if (provider === "gemini") {
      return "Google Gemini rejected the verification request. The configured model or request may not be available for this key. No key was saved.";
    }
    return "The provider rejected the verification request. Its configured model may be unavailable to this key. No key was saved.";
  }
  if (status >= 500) {
    return "The provider is temporarily unavailable. No key was saved; retry later.";
  }
  return "The provider could not verify this key. No key was saved.";
}

export async function verifyProviderKey(provider: VaultProvider, apiKey: string): Promise<
  { ok: true } | { ok: false; status: number; message: string }
> {
  const config = VAULT_PROVIDERS[provider];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    };
    if (provider === "openrouter") {
      headers["HTTP-Referer"] = "https://miradge.in";
      headers["X-Title"] = "MIRADGE";
    }

    // Credential verification should test whether the provider accepts the key,
    // not whether a tiny billable completion succeeds. Exhausted credits or a
    // temporary model outage must not make a valid credential impossible to save.
    // Keep the existing live completion probe for Groq and OpenRouter unchanged.
    const useModelListProbe = provider !== "groq" && provider !== "openrouter";
    const endpoint = useModelListProbe
      ? config.url.replace(/\/chat\/completions\/?$/, "/models")
      : config.url;
    const response = await fetch(endpoint, {
      method: useModelListProbe ? "GET" : "POST",
      headers,
      signal: controller.signal,
      ...(useModelListProbe ? {} : {
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: "user", content: "Reply with OK." }],
          stream: false,
          max_tokens: 8,
          ...(provider === "gemini" ? { reasoning_effort: "low" } : {}),
        }),
      }),
    });

    if (!response.ok) {
      let code: string | null = null;
      try {
        const payload = await response.json() as unknown;
        code = safeProviderErrorCode(payload);
      } catch {
        // Provider may return non-JSON errors; status-based handling still applies.
      }
      console.warn("[MIRADGE vault] Provider key verification rejected.", {
        provider,
        httpStatus: response.status,
        providerErrorCode: code ?? "unavailable",
      });
      const status = response.status === 429 ? 429 : response.status === 402 ? 402 : response.status === 401 || response.status === 403 ? 422 : 502;
      return {
        ok: false,
        status,
        message: providerFailureMessage(provider, response.status, code),
      };
    }

    let payload: { choices?: unknown[]; data?: unknown[]; models?: unknown[] };
    try {
      payload = await response.json() as typeof payload;
    } catch {
      console.warn("[MIRADGE vault] Provider verification returned invalid JSON.", { provider, httpStatus: response.status });
      return { ok: false, status: 502, message: "The provider returned an unreadable response. This key was not saved." };
    }

    const validResponse = useModelListProbe
      ? Array.isArray(payload.data) || Array.isArray(payload.models)
      : Array.isArray(payload.choices) && payload.choices.length > 0;
    if (!validResponse) {
      console.warn("[MIRADGE vault] Provider verification returned an unexpected payload.", { provider, httpStatus: response.status });
      return { ok: false, status: 502, message: "The provider response was not in the expected format. This key was not saved." };
    }
    return { ok: true };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    console.warn("[MIRADGE vault] Provider verification request failed.", {
      provider,
      failure: timedOut ? "timeout" : "network_or_fetch_error",
    });
    return {
      ok: false,
      status: 502,
      message: timedOut
        ? "Provider verification timed out after 15 seconds. Check provider status and retry; no key was saved."
        : "Could not reach the provider to verify this key. Check your connection or provider status; no key was saved.",
    };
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

export type ByoCredential = { provider: VaultProvider; apiKey: string };
export type ByoAccess =
  | { kind: "none" }
  | { kind: "blocked"; status: number; message: string }
  | { kind: "active"; userId: string; provider: VaultProvider; apiKey: string; credentials: ByoCredential[] };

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

  const { data: credentials, error: credentialError } = await admin
    .from("miradge_vault_credentials")
    .select("provider,updated_at")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  if (credentialError) {
    console.error("[MIRADGE vault] Credential lookup failed.", { code: credentialError.code ?? "unknown" });
    return { kind: "blocked", status: 503, message: "Your saved provider keys could not be loaded safely. Please retry." };
  }
  const valid = (credentials ?? []).filter((item: { provider: string }) => isVaultProvider(item.provider));
  if (!valid.length) return { kind: "blocked", status: 400, message: "Please add a verified API key or switch to Normal Mode." };

  const resolved: ByoCredential[] = [];
  for (const credential of valid) {
    const { data: apiKey, error: keyError } = await admin.rpc("miradge_vault_get_secret", {
      _user_id: user.id,
      _provider: credential.provider,
    });
    if (!keyError && typeof apiKey === "string" && apiKey) {
      resolved.push({ provider: credential.provider, apiKey });
    } else {
      console.warn("[MIRADGE vault] A saved credential could not be decrypted.", { provider: credential.provider, code: keyError?.code ?? "no-result" });
    }
  }
  if (!resolved.length) {
    console.error("[MIRADGE vault] No saved credentials could be decrypted safely.");
    return { kind: "blocked", status: 503, message: "Your saved provider keys could not be decrypted safely. Please contact support." };
  }
  return { kind: "active", userId: user.id, provider: resolved[0].provider, apiKey: resolved[0].apiKey, credentials: resolved };;
}


export async function consumeVaultVerifyRateLimit(userId: string): Promise<boolean | null> {
  const admin = supabaseAdmin as any;
  try {
    const { data, error } = await admin.rpc("miradge_consume_vault_verify_rate", {
      _user_id: userId,
      _limit: 5,
    });
    if (error || typeof data !== "boolean") {
      console.error("[MIRADGE vault] Verification rate-limit check failed.", { code: error?.code ?? "no-result" });
      return null;
    }
    return data;
  } catch {
    console.error("[MIRADGE vault] Verification rate-limit check failed.");
    return null;
  }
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
