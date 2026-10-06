import { getDeviceId } from "@/lib/miradge/device";

/**
 * Server-side gate for sign-in, sign-up and password-reset attempts.
 * The server deliberately fails closed when the security counter cannot be checked.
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
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.toLowerCase().includes("too many attempts")) {
      throw error;
    }
    if (message.toLowerCase().includes("security checks are temporarily unavailable")) {
      throw error;
    }
    throw new Error("Security checks are temporarily unavailable. Please retry shortly.");
  }
}
