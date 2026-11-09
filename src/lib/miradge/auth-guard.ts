import { getDeviceId } from "@/lib/miradge/device";

/**
 * Enforce MIRADGE's auxiliary auth throttle before calling Supabase Auth.
 * Supabase's own provider-side rate limits and CAPTCHA remain mandatory,
 * because a public client can call Supabase Auth without this UI helper.
 */
export async function guardAuthAttempt(action: "signin" | "signup" | "reset", email: string) {
  let res: Response;
  try {
    res = await fetch("/api/auth-guard", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-miradge-device": getDeviceId(),
      },
      body: JSON.stringify({ action, email }),
      cache: "no-store",
    });
  } catch {
    throw new Error("MIRADGE security checks are unavailable. Please retry in a moment.");
  }

  const body = (await res.json().catch(() => null)) as
    | { allowed?: boolean; message?: string }
    | null;

  if (res.status === 429) {
    throw new Error(body?.message ?? "Too many attempts. Try again in 2 minutes.");
  }
  if (res.ok && body?.allowed === true) return;

  throw new Error(body?.message ?? "MIRADGE security checks are unavailable. Please retry in a moment.");
}
