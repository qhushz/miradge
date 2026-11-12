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
    model: "gemini-2.5-flash",
  },
  deepseek: {
    label: "DeepSeek",
    url: "https://api.deepseek.com/chat/completions",
    model: "deepseek-chat",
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
    model: "google/gemini-2.5-flash",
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

// Browser mutations must originate from the same origin as the API endpoint.
// Non-browser callers without an Origin header still require a valid bearer token.
export function hasTrustedVaultOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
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
  { ok: true; latencyMs: number } | { ok: false; status: number; message: string; latencyMs: number }
> {
  const config = VAULT_PROVIDERS[provider];
  const controller = new AbortController();
  const started = Date.now();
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

    // A key is healthy only when the exact model and request format used by BYO
    // can produce real content. Listing models alone does not prove chat works.
    const response = await fetch(config.url, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: "user", content: "Reply with only OK." }],
        stream: false,
        max_tokens: 12,
        ...(provider === "gemini" ? { reasoning_effort: "low" } : {}),
      }),
    });

    if (!response.ok) {
      let code: string | null = null;
      try {
        code = safeProviderErrorCode(await response.json() as unknown);
      } catch {
        // Status-only diagnostics are safer and still useful.
      }
      console.warn("[MIRADGE vault] Provider generation probe rejected.", {
        provider,
        httpStatus: response.status,
        providerErrorCode: code ?? "unavailable",
      });
      return {
        ok: false,
        status: response.status === 429 ? 429 : response.status === 402 ? 402 : response.status === 401 || response.status === 403 ? 422 : 502,
        message: providerFailureMessage(provider, response.status, code),
        latencyMs: Date.now() - started,
      };
    }

    let payload: { choices?: Array<{ message?: { content?: unknown } }> };
    try {
      payload = await response.json() as typeof payload;
    } catch {
      console.warn("[MIRADGE vault] Provider generation probe returned invalid JSON.", { provider, httpStatus: response.status });
      return { ok: false, status: 502, message: "The provider returned an unreadable generation response.", latencyMs: Date.now() - started };
    }

    const content = payload.choices?.[0]?.message?.content;
    const hasContent = typeof content === "string"
      ? content.trim().length > 0
      : Array.isArray(content) && content.some((part) => Boolean(part && typeof part === "object" && "text" in part && typeof (part as {text?: unknown}).text === "string" && (part as {text: string}).text.trim()));
    if (!hasContent) {
      console.warn("[MIRADGE vault] Provider generation probe returned no content.", { provider, httpStatus: response.status });
      return { ok: false, status: 502, message: "The key was accepted, but the configured model did not generate a usable reply.", latencyMs: Date.now() - started };
    }
    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    console.warn("[MIRADGE vault] Provider generation probe failed.", {
      provider,
      failure: timedOut ? "timeout" : "network_or_fetch_error",
    });
    return {
      ok: false,
      status: 502,
      message: timedOut
        ? "The model generation test timed out after 15 seconds. Retry later."
        : "Could not complete a model generation test. Check provider status and network access.",
      latencyMs: Date.now() - started,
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

export async function resolveByoAccessForUserId(userId: string): Promise<ByoAccess> {
  if (!userId) return { kind: "none" };
  const admin = supabaseAdmin as any;
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("ai_mode")
    .eq("id", userId)
    .maybeSingle();
  if (profileError) {
    console.error("[MIRADGE vault] AI mode lookup failed for agent execution.", { code: profileError.code ?? "unknown" });
    return { kind: "blocked", status: 503, message: "Your AI Mode preference could not be checked safely. Please retry." };
  }
  if (profile?.ai_mode !== "byo") return { kind: "none" };

  // BYO must fail closed if its schema is not ready. Never route an account
  // explicitly set to BYO through MIRADGE platform provider keys.
  if (process.env.MIRADGE_BYO_SCHEMA_READY !== "true") {
    return { kind: "blocked", status: 503, message: "BYO protection is not ready. No platform provider was used." };
  }

  // MIRADGE_BYO_ENABLED gates new purchases, not already-paid entitlements.

  const { data: subscription, error } = await admin
    .from("miradge_byo_passes")
    .select("status,plan,current_period_end")
    .eq("user_id", userId)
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
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });

  if (credentialError) {
    console.error("[MIRADGE vault] Credential lookup failed.", { code: credentialError.code ?? "unknown" });
    return { kind: "blocked", status: 503, message: "Your saved provider keys could not be loaded safely. Please retry." };
  }
  const valid = (credentials ?? []).filter(
    (item: { provider: string }): item is { provider: VaultProvider } => isVaultProvider(item.provider),
  );
  if (!valid.length) return { kind: "blocked", status: 400, message: "Please add a verified API key or switch to Normal Mode." };

  // Decrypt independent saved provider credentials concurrently. Serial RPCs
  // made BYO startup latency grow linearly with the number of saved keys.
  const resolved = (await Promise.all(valid.map(async (credential: { provider: VaultProvider }) => {
    const { data: apiKey, error: keyError } = await admin.rpc("miradge_vault_get_secret", {
      _user_id: userId,
      _provider: credential.provider,
    });
    if (!keyError && typeof apiKey === "string" && apiKey) {
      return { provider: credential.provider, apiKey } satisfies ByoCredential;
    }
    console.warn("[MIRADGE vault] A saved credential could not be decrypted safely.", {
      provider: credential.provider,
      code: keyError?.code ?? "no-result",
    });
    return null;
  }))).filter((credential): credential is ByoCredential => credential !== null);
  if (!resolved.length) {
    console.error("[MIRADGE vault] No saved credentials could be decrypted safely.");
    return { kind: "blocked", status: 503, message: "Your saved provider keys could not be decrypted safely. Please contact support." };
  }
  return { kind: "active", userId, provider: resolved[0].provider, apiKey: resolved[0].apiKey, credentials: resolved };
}

export async function resolveByoAccess(request: Request): Promise<ByoAccess> {
  const user = await authenticatedVaultUser(request);
  return user ? resolveByoAccessForUserId(user.id) : { kind: "none" };
}


export async function consumeVaultVerifyRateLimit(
  userId: string,
  cost = 1,
  limit = 5,
): Promise<boolean | null> {
  const admin = supabaseAdmin as any;
  try {
    const { data, error } = await admin.rpc("miradge_consume_vault_verify_rate_weighted", {
      _user_id: userId,
      _cost: cost,
      _limit: limit,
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
