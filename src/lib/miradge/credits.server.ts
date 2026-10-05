export type CreditResource = "requests" | "images" | "videos" | "audio_minutes" | "research" | "cowork";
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
  const token = /^Bearer\s+(.+)$/i.exec(auth.trim())?.[1] || null;
  if (token) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data } = await supabaseAdmin.auth.getUser(token);
      if (data.user) return { subject: "user:" + data.user.id, userId: data.user.id };
    } catch {}
  }
  const device = (request.headers.get("x-miradge-device") || "unknown").slice(0, 64);
  return { subject: "device:" + device, userId: null };
}

export async function consumeCredit(request: Request, resource: CreditResource, units = 1) {
  const id = await resolve(request);
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await (supabaseAdmin as any).rpc("miradge_consume_credit", {
      _subject: id.subject,
      _user_id: id.userId,
      _resource: resource,
      _units: Math.max(1, Math.ceil(units)),
    });
    if (error || !data) return { allowed: false, reason: "service_unavailable", used: 0, limit: 0, remaining: 0, resource };
    return data as { allowed:boolean; reason?:string; used:number; limit:number; remaining:number; resource:CreditResource; plan:string };
  } catch {
    return { allowed: false, reason: "service_unavailable", used: 0, limit: 0, remaining: 0, resource };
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
    return error || !data ? null : data as CreditSnapshot;
  } catch {
    return null;
  }
}


export async function refundCredit(request: Request, resource: CreditResource, units = 1) {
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
    // Refund is best-effort; failure is logged server-side by the deployment.
  }
}
