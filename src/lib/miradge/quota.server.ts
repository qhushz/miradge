// Request-level protection for MIRADGE.
// Every billable operation consumes one request credit plus its resource credit.
// A short server-side rate limit remains in place to protect provider capacity.

import { consumeCredit, peekCredits, refundCredit } from "@/lib/miradge/credits.server";

export const PER_MINUTE = 20;

export type QuotaReason =
  | "locked"
  | "rate"
  | "credit_exhausted"
  | "service_unavailable"
  | null;

export type QuotaResult = {
  allowed: boolean;
  reason?: QuotaReason;
  used: number;
  limit: number;
  lockedUntil?: string | null;
  retryAfter?: number;
  unlimited?: boolean;
  resource?: string;
  plan?: string;
  remaining?: number;
};

function bearer(request: Request): string | null {
  const h = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

/** Resolve who is making this request: signed-in user id, else device id. */
export async function resolveSubject(
  request: Request,
): Promise<{ subject: string; userId: string | null }> {
  const token =
    bearer(request) ??
    request.headers.get("X-MIRADGE-AGENT-TOKEN")?.trim() ??
    null;

  if (token) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.auth.getUser(token);
      if (data.user) return { subject: "user:" + data.user.id, userId: data.user.id };
    } catch {
      // Try paired-agent authentication below.
    }

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { createHash } = await import("node:crypto");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const db = supabaseAdmin as any;
      const { data: device } = await db
        .from("agent_devices")
        .select("user_id,revoked_at,expires_at")
        .eq("token_hash", tokenHash)
        .maybeSingle();
      if (device && !device.revoked_at && (!device.expires_at || new Date(device.expires_at) > new Date())) {
        return { subject: "user:" + device.user_id, userId: device.user_id };
      }
    } catch {
      // Fall through to anonymous device identity.
    }
  }

  const device = (request.headers.get("x-miradge-device") ?? "").trim().slice(0, 64);
  return { subject: "device:" + (device || "unknown"), userId: null };
}

async function rateLimit(request: Request, subject: string): Promise<QuotaResult | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.rpc("consume_quota", {
      _subject: subject,
      _per_minute: PER_MINUTE,
      // The old quota table is retained only as a minute-level guard.
      // Monthly entitlement is enforced by miradge_credit_core.
      _free_limit: 1000000,
      _lock_seconds: 60,
    });

    if (error || !data) {
      return {
        allowed: false,
        reason: "service_unavailable",
        used: 0,
        limit: 0,
      };
    }

    const r = data as Record<string, unknown>;
    if (!Boolean(r.allowed)) {
      return {
        allowed: false,
        reason: r.reason === "rate" ? "rate" : "locked",
        used: Number(r.used ?? 0),
        limit: Number(r.limit ?? 0),
        lockedUntil: (r.locked_until as string | null) ?? null,
        retryAfter: r.retry_after ? Number(r.retry_after) : undefined,
      };
    }

    return null;
  } catch {
    return {
      allowed: false,
      reason: "service_unavailable",
      used: 0,
      limit: 0,
    };
  }
}

/**
 * Reserve one request credit and enforce the short burst limiter.
 * This is intentionally fail-closed: provider/accounting outages must never
 * turn into unlimited free API usage.
 */
export async function consumeQuota(request: Request): Promise<QuotaResult> {
  const { subject } = await resolveSubject(request);

  const requestCredit = await consumeCredit(request, "requests");
  if (!requestCredit.allowed) {
    return {
      ...requestCredit,
      resource: "requests",
    };
  }

  const limited = await rateLimit(request, subject);
  if (limited) {
    await refundCredit(request, "requests");
    return limited;
  }

  return {
    allowed: true,
    used: requestCredit.used,
    limit: requestCredit.limit,
    remaining: requestCredit.remaining,
    unlimited: false,
    plan: requestCredit.plan,
  };
}

/** The usage page already reads the authoritative monthly credit ledger. */
export async function peekQuota(request: Request): Promise<QuotaResult> {
  const credits = await peekCredits(request);
  if (!credits) {
    return {
      allowed: false,
      reason: "service_unavailable",
      used: 0,
      limit: 0,
    };
  }

  return {
    allowed: true,
    used: credits.requests.used,
    limit: credits.requests.limit,
    remaining: credits.requests.remaining,
    unlimited: false,
    plan: credits.plan,
  };
}

function resourceLabel(resource?: string): string {
  switch (resource) {
    case "requests":
      return "request";
    case "images":
      return "image";
    case "videos":
      return "video";
    case "audio_minutes":
      return "voice";
    case "research":
      return "research";
    case "cowork":
      return "Cowork";
    default:
      return "resource";
  }
}

/** Standard response for usage/rate blocks. */
export function quotaResponse(q: QuotaResult): Response {
  if (q.reason === "service_unavailable") {
    return new Response(
      JSON.stringify({
        error: "usage_unavailable",
        message: "MIRADGE usage protection is temporarily unavailable. No API work was started; please retry shortly.",
      }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  const label = resourceLabel(q.resource);

  return new Response(
    JSON.stringify({
      error: q.reason === "rate" ? "rate_limited" : "credit_exhausted",
      reason: q.reason,
      resource: q.resource ?? null,
      used: q.used,
      limit: q.limit,
      remaining: q.remaining ?? Math.max(0, q.limit - q.used),
      lockedUntil: q.lockedUntil ?? null,
      retryAfter: q.retryAfter ?? 60,
      plan: q.plan ?? null,
      message:
        q.reason === "rate"
          ? "MIRADGE is protecting the connection from a request spike. Give it a moment and retry."
          : "Your " + label + " allowance is exhausted for this billing period. Upgrade or wait for the next reset.",
    }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": String(q.retryAfter ?? 60),
        "Cache-Control": "no-store",
      },
    },
  );
}
