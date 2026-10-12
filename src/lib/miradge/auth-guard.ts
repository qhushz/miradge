import { getDeviceId } from "@/lib/miradge/device";

/**
 * Best-effort server-side throttle for sign-in, sign-up and password reset.
 *
 * The auth provider remains the authority for credentials, email verification,
 * and its own abuse protections. If our auxiliary quota counter is unavailable,
 * do not lock every legitimate user out of authentication. Explicit 429
 * responses are still enforced.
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
    // The guard is an auxiliary control. Network/server outages must not
    // prevent users from reaching Supabase Auth's own protections.
    console.warn("[auth] Auth throttle unavailable; continuing to Supabase Auth.");
    return;
  }

  const body = (await res.json().catch(() => null)) as
    | { allowed?: boolean; message?: string }
    | null;

  if (res.status === 429) {
    throw new Error(body?.message ?? "Too many attempts. Try again in 2 minutes.");
  }

  if (res.ok && body?.allowed === true) return;

  // Fail open only for the auxiliary security counter. Supabase Auth still
  // validates credentials, enforces confirmation, and applies provider limits.
  console.warn(
    "[auth] Auth throttle returned an unavailable/invalid response; continuing to Supabase Auth.",
    { status: res.status },
  );
}
