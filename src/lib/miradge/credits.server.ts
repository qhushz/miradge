import { createHmac } from "node:crypto";

export type CreditResource = "requests" | "images" | "videos" | "audio_minutes" | "research" | "cowork";
export type CreditReason = "credit_exhausted" | "service_unavailable" | "invalid" | "rate";
export type CreditResult = {
  allowed: boolean;
  reason?: CreditReason | null;
  used: number;
  limit: number;
  remaining: number;
  resource: CreditResource;
  plan?: string;
};

export type CreditBucket = { used: number; limit: number; remaining: number };
export type CreditSnapshot = {
  plan: "free" | "daily" | "weekly" | "pro" | "max" | "byo";
  periodStart: string;
  requests: CreditBucket;
  images: CreditBucket;
  videos: CreditBucket;
  audio_minutes: CreditBucket;
  research: CreditBucket;
  cowork: CreditBucket;
};

async function resolve(request: Request) {
  const auth = request.headers.get("authorization") || "";
  const token =
    /^Bearer\s+(.+)$/i.exec(auth.trim())?.[1] ||
    request.headers.get("X-MIRADGE-AGENT-TOKEN")?.trim() ||
    null;

  if (token) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.auth.getUser(token);
      if (data.user) return { subject: "user:" + data.user.id, userId: data.user.id };
    } catch {}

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
    } catch {}
  }

  const device = (request.headers.get("x-miradge-device") || "unknown").slice(0, 64);
  return { subject: "device:" + device, userId: null };
}

function unavailable(resource: CreditResource): CreditResult {
  return { allowed: false, reason: "service_unavailable", used: 0, limit: 0, remaining: 0, resource };
}

type GuestIpLimitResult = {
  allowed: boolean;
  reason: "rate" | "service_unavailable" | null;
  used: number;
  limit: number;
  remaining: number;
};

const guestIpLimitCache = new WeakMap<Request, Promise<GuestIpLimitResult>>();
const byoRateCache = new WeakMap<Request, Promise<CreditResult>>();

/**
 * Add a shared abuse ceiling for guests so changing X-MIRADGE-DEVICE cannot
 * create unlimited independent request buckets. Only Vercel's normalized
 * x-real-ip is used and the IP is HMACed before it is stored as a quota subject.
 * Signed-in users and paired agents keep their account-level limits.
 */
async function consumeGuestIpLimit(request: Request): Promise<GuestIpLimitResult> {
  const cached = guestIpLimitCache.get(request);
  if (cached) return cached;

  const pending = (async (): Promise<GuestIpLimitResult> => {
    const sourceIp = (request.headers.get("x-real-ip") ?? "").trim().slice(0, 64);
    if (!sourceIp) {
      // Vercel sets x-real-ip in production. Local development keeps the existing
      // device limiter; deployed requests fail closed if the trusted IP is missing.
      if (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") {
        return { allowed: true, reason: null, used: 0, limit: 600, remaining: 600 };
      }
      return { allowed: false, reason: "service_unavailable", used: 0, limit: 0, remaining: 0 };
    }

    const hmacKey =
      process.env.SUPABASE_SECRET_KEY_2 ||
      process.env.SUPABASE_SERVICE_ROLE_KEY_2 ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!hmacKey) {
      return { allowed: false, reason: "service_unavailable", used: 0, limit: 0, remaining: 0 };
    }

    const ipHash = createHmac("sha256", hmacKey).update(sourceIp).digest("hex").slice(0, 32);
    const subject = "guest-ip:" + ipHash;

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data, error } = await (supabaseAdmin as any).rpc("consume_quota", {
        _subject: subject,
        _per_minute: 60,
        _free_limit: 600,
        _lock_seconds: 600,
      });
      if (error || !data) {
        return { allowed: false, reason: "service_unavailable", used: 0, limit: 0, remaining: 0 };
      }

      const result = data as Record<string, unknown>;
      const used = Number(result.used ?? 0);
      const limit = Number(result.limit ?? 600);
      const allowed = Boolean(result.allowed);
      const reason = allowed
        ? null
        : result.reason === "rate" || result.reason === "locked"
          ? "rate"
          : "service_unavailable";

      return {
        allowed,
        reason,
        used,
        limit,
        remaining: Math.max(0, limit - used),
      };
    } catch {
      return { allowed: false, reason: "service_unavailable", used: 0, limit: 0, remaining: 0 };
    }
  })();

  guestIpLimitCache.set(request, pending);
  return pending;
}

async function legacyConsume(request: Request, id: { subject: string }, units: number, resource: CreditResource): Promise<CreditResult> {
  // Keep MIRADGE usable on the existing Lovable-managed Supabase backend while
  // the newer credit RPCs are absent. This is intentionally fail-closed except
  // for the legacy request quota that previously powered chat.
  if (resource !== "requests") return unavailable(resource);

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any).rpc("consume_quota", {
      _subject: id.subject,
      _per_minute: 20,
      _free_limit: 20,
      _lock_seconds: 7200,
    });
    if (error || !data) return unavailable(resource);

    const result = data as Record<string, unknown>;
    const used = Number(result.used ?? 0);
    const limit = Number(result.limit ?? 20);
    const allowed = Boolean(result.allowed);

    return {
      allowed,
      reason: allowed ? null : "credit_exhausted",
      used,
      limit,
      remaining: Math.max(0, limit - used),
      resource,
      plan: "free",
    };
  } catch {
    return unavailable(resource);
  }
}

export async function consumeCredit(
  request: Request,
  resource: CreditResource,
  units = 1,
): Promise<CreditResult> {
  const id = await resolve(request);

  // BYO is a time-limited pass, not a credit wallet. While it is active,
  // allow provider-backed usage without consuming MIRADGE credits and enforce
  // a strict account-wide ceiling of 20 chat requests per rolling minute.
  if (id.userId !== null) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const admin = supabaseAdmin as any;
      const { data: byoPass, error: byoError } = await admin
        .from("miradge_byo_passes")
        .select("status,current_period_end")
        .eq("user_id", id.userId)
        .maybeSingle();
      if (byoError) return unavailable(resource);
      const byoActive = byoPass?.status === "active" &&
        typeof byoPass.current_period_end === "string" &&
        new Date(byoPass.current_period_end).getTime() > Date.now();
      if (byoActive) {
        if (resource !== "requests") {
          return { allowed: true, reason: null, used: 0, limit: 0, remaining: 0, resource, plan: "byo" };
        }
        let rateResult = byoRateCache.get(request);
        if (!rateResult) {
          rateResult = (async (): Promise<CreditResult> => {
            const { data: rateAllowed, error: rateError } = await admin.rpc("miradge_consume_byo_rate", {
              _user_id: id.userId,
              _limit: 20,
            });
            if (rateError || typeof rateAllowed !== "boolean") return unavailable("requests");
            const { data: rateRow } = await admin
              .from("miradge_byo_rate_limits")
              .select("request_count")
              .eq("user_id", id.userId)
              .maybeSingle();
            const used = Number(rateRow?.request_count ?? 0);
            return {
              allowed: rateAllowed,
              reason: rateAllowed ? null : "rate",
              used,
              limit: 20,
              remaining: Math.max(0, 20 - used),
              resource: "requests",
              plan: "byo",
            };
          })();
          byoRateCache.set(request, rateResult);
        }
        const result = await rateResult;
        return { ...result, resource };
      }
    } catch {
      return unavailable(resource);
    }
  }

  // Apply the guest IP bucket once per HTTP request, even when a route reserves
  // multiple resource credits. Authenticated users retain per-account metering.
  if (id.userId === null) {
    const guestLimit = await consumeGuestIpLimit(request);
    if (!guestLimit.allowed) {
      return {
        ...guestLimit,
        resource,
      };
    }
  }

  // Chat must stay compatible with the original Lovable-managed Supabase quota.
  // Prefer the legacy request bucket first; it is the backend that powered the
  // working MIRADGE chat before the new multi-wallet credit layer.
  if (resource === "requests" && id.userId === null) {
    const legacy = await legacyConsume(request, id, units, resource);
    if (legacy.reason !== "service_unavailable") return legacy;
  }

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any).rpc("miradge_consume_credit", {
      _subject: id.subject,
      _user_id: id.userId,
      _resource: resource,
      _units: Math.max(1, Math.ceil(units)),
    });

    if (!error && data) {
      const result = data as Record<string, unknown>;
      const rawReason = result.reason;
      const reason: CreditReason | null =
        rawReason === "credit_exhausted" || rawReason === "invalid" || rawReason === "service_unavailable"
          ? rawReason
          : null;

      return {
        allowed: Boolean(result.allowed),
        reason,
        used: Number(result.used ?? 0),
        limit: Number(result.limit ?? 0),
        remaining: Number(result.remaining ?? 0),
        resource,
        plan: typeof result.plan === "string" ? result.plan : undefined,
      };
    }

    return id.userId === null ? legacyConsume(request, id, units, resource) : unavailable(resource);
  } catch {
    return id.userId === null ? legacyConsume(request, id, units, resource) : unavailable(resource);
  }
}

export async function peekCredits(request: Request): Promise<CreditSnapshot | null> {
  const id = await resolve(request);

  if (id.userId !== null) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: byoPass, error } = await (supabaseAdmin as any)
        .from("miradge_byo_passes")
        .select("status,current_period_end")
        .eq("user_id", id.userId)
        .maybeSingle();
      if (error) return null;
      if (byoPass?.status === "active" &&
          typeof byoPass.current_period_end === "string" &&
          new Date(byoPass.current_period_end).getTime() > Date.now()) {
        const empty = { used: 0, limit: 0, remaining: 0 };
        return {
          plan: "byo",
          periodStart: new Date().toISOString(),
          requests: { used: 0, limit: 20, remaining: 20 },
          images: empty,
          videos: empty,
          audio_minutes: empty,
          research: empty,
          cowork: empty,
        };
      }
    } catch {
      return null;
    }
  }

  // Signed-in users must read the same subscription-backed wallet that
  // consumeCredit enforces. The legacy quota is retained only for guests.
  if (id.userId === null) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const legacy = await (supabaseAdmin as any).rpc("peek_quota", {
        _subject: id.subject,
        _free_limit: 20,
      });
      if (!legacy.error && legacy.data) {
        const result = legacy.data as Record<string, unknown>;
        const used = Number(result.used ?? 0);
        const limit = Number(result.limit ?? 20);
        return {
          plan: "free",
          periodStart: new Date().toISOString(),
          requests: { used, limit, remaining: Math.max(0, limit - used) },
          images: { used: 0, limit: 0, remaining: 0 },
          videos: { used: 0, limit: 0, remaining: 0 },
          audio_minutes: { used: 0, limit: 0, remaining: 0 },
          research: { used: 0, limit: 0, remaining: 0 },
          cowork: { used: 0, limit: 0, remaining: 0 },
        };
      }
    } catch {}
  }

  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any).rpc("miradge_peek_credits", {
      _subject: id.subject,
      _user_id: id.userId,
    });

    if (!error && data) {
      const raw = data as Record<string, unknown>;
      const bucket = (key: string): CreditBucket => {
        const value = (raw[key] && typeof raw[key] === "object" ? raw[key] : {}) as Record<string, unknown>;
        const used = Number(value.used ?? 0);
        const limit = Number(value.limit ?? 0);
        return { used, limit, remaining: Math.max(0, limit - used) };
      };
      const plan = ["free", "daily", "weekly", "pro", "max"].includes(String(raw.plan)) ? raw.plan as CreditSnapshot["plan"] : "free";
      return {
        plan,
        periodStart: typeof raw.periodStart === "string" ? raw.periodStart : new Date().toISOString(),
        requests: bucket("requests"),
        images: bucket("images"),
        videos: bucket("videos"),
        audio_minutes: bucket("audio_minutes"),
        research: bucket("research"),
        cowork: bucket("cowork"),
      };
    }

    // Do not fall back to the guest quota for an authenticated account:
    // that would conceal a broken paid-credit wallet and misreport entitlements.
    if (id.userId !== null) return null;
    const legacy = await (supabaseAdmin as any).rpc("peek_quota", {
      _subject: id.subject,
      _free_limit: 20,
    });
    if (legacy.error || !legacy.data) return null;
    const result = legacy.data as Record<string, unknown>;
    const used = Number(result.used ?? 0);
    const limit = Number(result.limit ?? 20);
    const bucket = { used, limit, remaining: Math.max(0, limit - used) };
    return {
      plan: "free",
      periodStart: new Date().toISOString(),
      requests: bucket,
      images: { used: 0, limit: 0, remaining: 0 },
      videos: { used: 0, limit: 0, remaining: 0 },
      audio_minutes: { used: 0, limit: 0, remaining: 0 },
      research: { used: 0, limit: 0, remaining: 0 },
      cowork: { used: 0, limit: 0, remaining: 0 },
    };
  } catch {
    return null;
  }
}

export async function refundCredit(
  request: Request,
  resource: CreditResource,
  units = 1,
): Promise<void> {
  const id = await resolve(request);
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any).rpc("miradge_refund_credit", {
      _subject: id.subject,
      _user_id: id.userId,
      _resource: resource,
      _units: Math.max(1, Math.ceil(units)),
    });
    if (!error && data) return;
  } catch {}

  // Legacy quota has no refund RPC. Keep this path best-effort and do not
  // expose a second database or require a separate server.
}
