import { supabase } from "@/integrations/supabase/client";
import { getDeviceId } from "@/lib/miradge/device";

/** fetch() wrapper that always identifies the caller for quota tracking. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("x-miradge-device", getDeviceId());
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers.set("Authorization", `Bearer ${token}`);
  } catch {
    /* guest */
  }
  return fetch(path, { ...init, headers });
}

export type CreditBucket = { used: number; limit: number; remaining: number };
export type QuotaInfo = {

  used: number;
  limit: number;
  lockedUntil: string | null;
  unlimited: boolean;
  periodStart?: string;
  periodEnd?: string | null;
  plan?: "free" | "daily" | "weekly" | "pro" | "max" | "byo";
  credits?: {
    requests: CreditBucket;
    images: CreditBucket;
    videos: CreditBucket;
    audioMinutes: CreditBucket;
    research: CreditBucket;
    cowork: CreditBucket;
  };
};

export async function fetchUsage(): Promise<QuotaInfo | null> {
  try {
    const res = await apiFetch("/api/usage");
    if (!res.ok) return null;
    return (await res.json()) as QuotaInfo;
  } catch {
    return null;
  }
}

export type QuotaError = {
  error: string;
  message: string;
  used: number;
  limit: number;
  lockedUntil: string | null;
};

/** Reads a 429 body; returns null when the response isn't a quota block. */
export async function readQuotaError(res: Response): Promise<QuotaError | null> {
  if (res.status !== 429) return null;
  try {
    return (await res.json()) as QuotaError;
  } catch {
    return null;
  }
}
