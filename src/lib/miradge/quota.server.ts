// Server-side request rate limiting + metered credits for MIRADGE.

import { createHash } from "node:crypto";

export const PER_MINUTE = 20;

export type CreditResource =
  | "requests"
  | "images"
  | "videos"
  | "audio_minutes"
  | "research"
  | "cowork";

export type CreditBucket = {
  used: number;
  limit: number;
  remaining: number;
};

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
  reason?: "locked" | "rate" | "credit_exhausted" | "service_unavailable" | null;
  used: number;
  limit: number;
  lockedUntil?: string | null;
  retryAfter?: number;
  unlimited?: boolean;
  resource?: CreditResource;
  remaining?: number;
};

function bearer(request: Request): string | null {
  const h = request.headers.get("authorization") ?? "";
  const m = /^Bearer\\s+(.+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

export async function resolveSubject(
  request: Request,
): Promise<{ subject: string; userId: string | null }> {
  const token = bearer(request);
  if (token) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.auth.getUser(token);
      if (data.user) return { subject: \`user:\${data.user.id}\`, userId: data.user.id };
    } catch {
      // Fall through to device identity.
    }
  }

  const device = (request.headers.get("x-miradge-device") ?? "").slice(0, 64);
  return { subject: \`device:\${device || "unknown"}\`, userId: null };
}

async function creditRpc(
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
      _units: units,
      _metadata: metadata,
    });

    if (error || !data) {
      console.error("[MIRADGE credits] consume failed", {
        resource,
        userId,
        error: error?.message,
      });
      return {
        allowed: false,
        reason: "service_unavailable",
        used: 0,
        limit: 0,
        resource,
        remaining: 0,
      };
    }

    const r = data as Record<string, unknown>;
    return {
      allowed: Boolean(r.allowed),
      reason: (r.reason as QuotaResult["reason"]) ?? null,
      used: Number(r.used ?? 0),
      limit: Number(r.limit ?? 0),
      remaining: Number(r.remaining ?? 0),
      resource,
    };
  } catch (error) {
    console.error("[MIRADGE credits] consume exception", { resource, userId, error });
    return {
      allowed: false,
      reason: "service_unavailable",
      used: 0,
      limit: 0,
      resource,
      remaining: 0,
    };
  }
}

export async function consumeResource(
  request: Request,
  resource: CreditResource,
  units = 1,
  metadata: Record<string, unknown> = {},
): Promise<QuotaResult> {
  return creditRpc(request, resource, Math.max(1, Math.ceil(units)), metadata);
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

  // Keep a fast per-minute limiter in the existing counter table. Its monthly
  // allowance is no longer the billing boundary; credits above are authoritative.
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
      return {
        allowed: false,
        reason: "service_unavailable",
        used: credit.used,
        limit: credit.limit,
        resource: "requests",
        remaining: credit.remaining,
      };
    }

    const r = data as Record<string, unknown>;
    if (!Boolean(r.allowed)) {
      await refundResource(request, "requests", 1, { reason: "rate-limited" });
      return {
        allowed: false,
        reason: "rate",
        used: Number(r.used ?? 0),
        limit: credit.limit,
        retryAfter: Number(r.retry_after ?? 1),
        resource: "requests",
        remaining: credit.remaining,
      };
    }

    return credit;
  } catch (error) {
    console.error("[MIRADGE quota] rate limiter failed", { error });
    await refundResource(request, "requests", 1, { reason: "rate-limit-exception" });
    return {
      allowed: false,
      reason: "service_unavailable",
      used: credit.used,
      limit: credit.limit,
      resource: "requests",
      remaining: credit.remaining,
    };
  }
}

export async function peekCredits(request: Request): Promise<CreditSnapshot | null> {
  const { subject, userId } = await resolveSubject(request);
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { data, error } = await db.rpc("peek_credits", {
      _subject: subject,
      _user_id: userId,
    });
    if (error || !data) return null;
    return data as CreditSnapshot;
  } catch {
    return null;
  }
}

export async function peekQuota(request: Request): Promise<QuotaResult> {
  const credits = await peekCredits(request);
  if (!credits) {
    return {
      allowed: false,
      reason: "service_unavailable",
      used: 0,
      limit: 0,
      lockedUntil: null,
      unlimited: false,
    };
  }
  return {
    allowed: credits.requests.remaining > 0,
    used: credits.requests.used,
    limit: credits.requests.limit,
    lockedUntil: null,
    unlimited: false,
    resource: "requests",
    remaining: credits.requests.remaining,
  };
}

export function quotaResponse(q: QuotaResult): Response {
  const status = q.reason === "service_unavailable" ? 503 : 429;
  const message =
    q.reason === "rate"
      ? "MIRADGE is rate-limiting this session. Try again in a moment."
      : q.reason === "credit_exhausted"
        ? \`Your \${q.resource ?? "request"} credits are exhausted for this plan period.\`
        : "MIRADGE could not verify your usage allowance. Please retry shortly.";

  return new Response(
    JSON.stringify({
      error: q.reason ?? "quota_blocked",
      message,
      used: q.used,
      limit: q.limit,
      remaining: q.remaining ?? Math.max(0, q.limit - q.used),
      lockedUntil: q.lockedUntil ?? null,
      retryAfter: q.retryAfter ?? null,
      resource: q.resource ?? "requests",
    }),
    {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    },
  );
}
