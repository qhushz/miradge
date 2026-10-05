export type CreditResource = "requests" | "images" | "videos" | "audio_minutes" | "research" | "cowork";
export type CreditReason = "credit_exhausted" | "service_unavailable" | "invalid";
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
  plan: "free" | "pro" | "max";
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

  const device = (request.headers.get("x-miradge-device") || "unknown").slice(0, 64);
  return { subject: "device:" + device, userId: null };
}

export async function consumeCredit(
  request: Request,
  resource: CreditResource,
  units = 1,
): Promise<CreditResult> {
  const id = await resolve(request);
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any).rpc("miradge_consume_credit", {
      _subject: id.subject,
      _user_id: id.userId,
      _resource: resource,
      _units: Math.max(1, Math.ceil(units)),
    });

    if (error || !data) {
      return {
        allowed: false,
        reason: "service_unavailable",
        used: 0,
        limit: 0,
        remaining: 0,
        resource,
      };
    }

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
  } catch {
    return {
      allowed: false,
      reason: "service_unavailable",
      used: 0,
      limit: 0,
      remaining: 0,
      resource,
    };
  }
}

export async function peekCredits(request: Request): Promise<CreditSnapshot | null> {
  const id = await resolve(request);
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any).rpc("miradge_peek_credits", {
      _subject: id.subject,
      _user_id: id.userId,
    });
    return error || !data ? null : (data as CreditSnapshot);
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
    await (supabaseAdmin as any).rpc("miradge_refund_credit", {
      _subject: id.subject,
      _user_id: id.userId,
      _resource: resource,
      _units: Math.max(1, Math.ceil(units)),
    });
  } catch {
    // Refund is best-effort; provider failure has already been contained.
  }
}
