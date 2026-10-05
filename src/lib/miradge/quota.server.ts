// Server-side request rate limiting + monthly resource credits.
// Expensive operations fail closed when the accounting service is unavailable.

export const PER_MINUTE = 20;

async function guestIpHash(value: string): Promise<string> {
  const data = new TextEncoder().encode(value + ":miradge-guest");
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type CreditResource =
  | "requests"
  | "images"
  | "videos"
  | "audio_minutes"
  | "research"
  | "cowork";

export type CreditBucket = { used: number; limit: number; remaining: number };
export type CreditSnapshot = {
  plan: "free" | "pro" | "max";
  periodStart: string;
  requests: CreditBucket;
  images: CreditBucket;
  videos: CreditBucket;
  audio_minutes: CreditBucket;
  research: CreditBucket;
  cowork: CreditBucket;
};

export type QuotaResult = {
  allowed: boolean;
  reason?: "rate" | "credit_exhausted" | "service_unavailable" | null;
  used: number;
  limit: number;
  remaining?: number;
  retryAfter?: number;
  resource?: CreditResource;
};

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  return /^Bearer\\s+(.+)$/i.exec(value.trim())?.[1] ?? null;
}

export async function resolveSubject(request: Request): Promise<{ subject: string; userId: string | null }> {
  const token = bearer(request);
  if (token) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.auth.getUser(token);
      if (data.user) return { subject: "user:" + data.user.id, userId: data.user.id };
    } catch {
      // Fall through to guest identity.
    }
  }

  const device = (request.headers.get("x-miradge-device") ?? "").slice(0, 64);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const ipHash = ip
    ? createHash("sha256").update(ip + ":miradge-guest").digest("hex").slice(0, 24)
    : "unknown";
  return { subject: \`device:\${device || "unknown"}:ip:\${ipHash}\`, userId: null };
}

async function creditsRpc(
  request: Request,
  resource: CreditResource,
  units: number,
  metadata: Record<string, unknown> = {},
): Promise<QuotaResult> {
  const { subject, userId } = await resolveSubject(request);

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { data, error } = await db.rpc("consume_credits", {
      _subject: subject,
      _user_id: userId,
      _resource: resource,
      _units: Math.max(1, Math.ceil(units)),
      _metadata: metadata,
    });

    if (error || !data) {
      console.error("[MIRADGE credits] accounting unavailable", { resource, userId, error: error?.message });
      return { allowed: false, reason: "service_unavailable", used: 0, limit: 0, remaining: 0, resource };
    }

    const result = data as Record<string, unknown>;
    return {
      allowed: Boolean(result.allowed),
      reason: (result.reason as QuotaResult["reason"]) ?? null,
      used: Number(result.used ?? 0),
      limit: Number(result.limit ?? 0),
      remaining: Number(result.remaining ?? 0),
      resource,
    };
  } catch (error) {
    console.error("[MIRADGE credits] accounting exception", { resource, userId, error });
    return { allowed: false, reason: "service_unavailable", used: 0, limit: 0, remaining: 0, resource };
  }
}

export function consumeResource(
  request: Request,
  resource: CreditResource,
  units = 1,
  metadata: Record<string, unknown> = {},
) {
  return creditsRpc(request, resource, units, metadata);
}

export async function refundResource(
  request: Request,
  resource: CreditResource,
  units = 1,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  const { subject, userId } = await resolveSubject(request);
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    await db.rpc("refund_credits", {
      _subject: subject,
      _user_id: userId,
      _resource: resource,
      _units: Math.max(1, Math.ceil(units)),
      _metadata: metadata,
    });
  } catch (error) {
    console.error("[MIRADGE credits] refund failed", { resource, userId, error });
  }
}

export async function consumeQuota(request: Request): Promise<QuotaResult> {
  const credit = await consumeResource(request, "requests", 1, { endpoint: "request" });
  if (!credit.allowed) return credit;

  const { subject } = await resolveSubject(request);
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { data, error } = await db.rpc("consume_quota", {
      _subject: subject,
      _per_minute: PER_MINUTE,
      _free_limit: 1000000,
      _lock_seconds: 60,
    });

    if (error || !data) {
      await refundResource(request, "requests", 1, { reason: "rate-limit-service-failure" });
      return { allowed: false, reason: "service_unavailable", used: 0, limit: credit.limit, remaining: credit.remaining, resource: "requests" };
    }

    const result = data as Record<string, unknown>;
    if (!Boolean(result.allowed)) {
      await refundResource(request, "requests", 1, { reason: "rate-limited" });
      return {
        allowed: false,
        reason: "rate",
        used: Number(result.used ?? 0),
        limit: credit.limit,
        remaining: credit.remaining,
        retryAfter: Number(result.retry_after ?? 1),
        resource: "requests",
      };
    }

    return credit;
  } catch {
    await refundResource(request, "requests", 1, { reason: "rate-limit-exception" });
    return { allowed: false, reason: "service_unavailable", used: 0, limit: credit.limit, remaining: credit.remaining, resource: "requests" };
  }
}

export async function peekCredits(request: Request): Promise<CreditSnapshot | null> {
  const { subject, userId } = await resolveSubject(request);
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { data, error } = await db.rpc("peek_credits", { _subject: subject, _user_id: userId });
    if (error || !data) return null;
    return data as CreditSnapshot;
  } catch {
    return null;
  }
}

export function quotaResponse(q: QuotaResult): Response {
  const status = q.reason === "service_unavailable" ? 503 : 429;
  const message =
    q.reason === "rate"
      ? "MIRADGE is rate-limiting this session. Try again in a moment."
      : q.reason === "credit_exhausted"
        ? \`Your \${q.resource ?? "request"} credits are exhausted for this plan period.\`
        : "MIRADGE could not verify your usage allowance. Please retry shortly.";

  return Response.json(
    {
      error: q.reason ?? "quota_blocked",
      message,
      used: q.used,
      limit: q.limit,
      remaining: q.remaining ?? Math.max(0, q.limit - q.used),
      retryAfter: q.retryAfter ?? null,
      resource: q.resource ?? "requests",
    },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}
