// Server-side rate limiting + free-tier quota for MIRADGE.
// 20 requests / minute, 20 free messages then a 2-hour lock.
// Paid subscribers ($2/mo) bypass the free-tier lock entirely.

export const PER_MINUTE = 20;
export const FREE_LIMIT = 20;
export const LOCK_SECONDS = 2 * 60 * 60;

export type QuotaResult = {
  allowed: boolean;
  reason?: "locked" | "rate" | null;
  used: number;
  limit: number;
  lockedUntil?: string | null;
  retryAfter?: number;
  unlimited?: boolean;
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
  const token = bearer(request);
  if (token) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.auth.getUser(token);
      if (data.user) return { subject: `user:${data.user.id}`, userId: data.user.id };
    } catch {
      /* fall through to device */
    }
  }
  const device = (request.headers.get("x-miradge-device") ?? "").slice(0, 64);
  return { subject: `device:${device || "unknown"}`, userId: null };
}

async function isSubscribed(userId: string | null): Promise<boolean> {
  if (!userId) return false;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("subscriptions")
      .select("status, current_period_end")
      .eq("user_id", userId)
      .maybeSingle();
    if (!data) return false;
    if (data.status !== "active" && data.status !== "trialing") return false;
    if (data.current_period_end && new Date(data.current_period_end) < new Date()) return false;
    return true;
  } catch {
    return false;
  }
}

/** Count one request against the caller's limits. */
export async function consumeQuota(request: Request): Promise<QuotaResult> {
  const { subject, userId } = await resolveSubject(request);

  if (await isSubscribed(userId)) {
    return { allowed: true, used: 0, limit: FREE_LIMIT, unlimited: true };
  }

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.rpc("consume_quota", {
      _subject: subject,
      _per_minute: PER_MINUTE,
      _free_limit: FREE_LIMIT,
      _lock_seconds: LOCK_SECONDS,
    });
    if (error || !data) return { allowed: true, used: 0, limit: FREE_LIMIT };
    const r = data as Record<string, unknown>;
    return {
      allowed: Boolean(r.allowed),
      reason: (r.reason as QuotaResult["reason"]) ?? null,
      used: Number(r.used ?? 0),
      limit: Number(r.limit ?? FREE_LIMIT),
      lockedUntil: (r.locked_until as string | null) ?? null,
      retryAfter: r.retry_after ? Number(r.retry_after) : undefined,
    };
  } catch {
    // Never block the user because the counter had a hiccup.
    return { allowed: true, used: 0, limit: FREE_LIMIT };
  }
}

/** Read current usage without counting a request. */
export async function peekQuota(request: Request): Promise<QuotaResult> {
  const { subject, userId } = await resolveSubject(request);
  if (await isSubscribed(userId)) {
    return { allowed: true, used: 0, limit: FREE_LIMIT, unlimited: true };
  }
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.rpc("peek_quota", {
      _subject: subject,
      _free_limit: FREE_LIMIT,
    });
    const r = (data ?? {}) as Record<string, unknown>;
    const lockedUntil = (r.locked_until as string | null) ?? null;
    return {
      allowed: !lockedUntil,
      used: Number(r.used ?? 0),
      limit: Number(r.limit ?? FREE_LIMIT),
      lockedUntil,
    };
  } catch {
    return { allowed: true, used: 0, limit: FREE_LIMIT };
  }
}

/** Standard 429 body for a blocked request. */
export function quotaResponse(q: QuotaResult): Response {
  return new Response(
    JSON.stringify({
      error: q.reason === "rate" ? "rate_limited" : "quota_locked",
      used: q.used,
      limit: q.limit,
      lockedUntil: q.lockedUntil ?? null,
      retryAfter: q.retryAfter ?? null,
      message:
        q.reason === "rate"
          ? "Whoa, slow down bro — 20 messages a minute is the cap. Give it a sec."
          : "You've used your 20 free messages. Unlock unlimited for $2/month, or come back in 2 hours.",
    }),
    { status: 429, headers: { "Content-Type": "application/json" } },
  );
}
