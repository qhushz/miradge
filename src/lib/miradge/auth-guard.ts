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
      headers: { "Content-Type": "application/json", "x-miradge-device": getDeviceId() },
      body: JSON.stringify({ action, email }),
    });
    if (res.status === 429) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      throw new Error(body?.message ?? "Too many attempts. Try again in 2 minutes.");
    }
  } catch (err) {
    if (err instanceof Error && err.message.toLowerCase().includes("too many")) throw err;
    // Network hiccup on the throttle check shouldn't block a legit login.
  }
}
