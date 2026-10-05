import { getDeviceId } from "@/lib/miradge/device";

/**
 * Ask the server whether this email/device may attempt a credential action.
 * 5 attempts per 2 minutes for sign-in, sign-up and password reset.
 * Throws with a user-facing message when throttled.
 */
export async function guardAuthAttempt(action: "signin" | "signup" | "reset", email: string) {
  try {
    const res = await fetch("/api/auth-guard", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-miradge-device": getDeviceId(),
      },
      body: JSON.stringify({ action, email }),
      cache: "no-store",
    });

    const body = (await res.json().catch(() => null)) as { message?: string } | null;

    if (res.status === 429) {
      throw new Error(body?.message ?? "Too many attempts. Try again in 2 minutes.");
    }

    if (!res.ok || body?.allowed !== true) {
      throw new Error(
        body?.message ?? "Security checks are temporarily unavailable. Please retry shortly.",
      );
    }
  } catch (err) {
    if (err instanceof Error) throw err;
    throw new Error("Security checks are temporarily unavailable. Please retry shortly.");
  }
}
