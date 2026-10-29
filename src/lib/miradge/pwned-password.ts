export type PwnedPasswordResult =
  | { status: "pwned"; count: number }
  | { status: "not_found" }
  | { status: "unavailable"; reason: "timeout" | "network" | "http" | "unsupported" };

/**
 * Check a password against the free Pwned Passwords range API.
 * The full password and full SHA-1 digest stay in this browser. Only the first
 * five digest characters are sent; the remaining 35 characters are matched locally.
 */
export async function checkPwnedPassword(
  password: string,
  fetcher: typeof fetch = fetch,
): Promise<PwnedPasswordResult> {
  if (!password) return { status: "unavailable", reason: "unsupported" };
  if (!globalThis.crypto?.subtle) return { status: "unavailable", reason: "unsupported" };

  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  try {
    const digest = await globalThis.crypto.subtle.digest(
      "SHA-1",
      new TextEncoder().encode(password),
    );
    const fullHash = Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
    const prefix = fullHash.slice(0, 5);
    const suffix = fullHash.slice(5);

    controller = new AbortController();
    timer = setTimeout(() => {
      timedOut = true;
      controller?.abort();
    }, 5000);

    const response = await fetcher(
      `https://api.pwnedpasswords.com/range/${prefix}`,
      {
        method: "GET",
        mode: "cors",
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        headers: {
          Accept: "text/plain",
          "Add-Padding": "true",
        },
        signal: controller.signal,
      },
    );

    if (!response.ok) return { status: "unavailable", reason: "http" };

    const range = await response.text();
    // A malformed/proxy response should not cause unbounded parsing work.
    if (range.length > 2_000_000) return { status: "unavailable", reason: "http" };

    for (const line of range.split(/\r?\n/)) {
      const separator = line.indexOf(":");
      if (separator < 0) continue;

      const candidate = line.slice(0, separator).trim().toUpperCase();
      const countText = line.slice(separator + 1).trim();
      if (!/^[0-9A-F]{35}$/.test(candidate) || !/^\d+$/.test(countText)) continue;

      // Add-Padding responses include synthetic zero-count rows; ignore them.
      const count = Number(countText);
      if (candidate === suffix && Number.isSafeInteger(count) && count > 0) {
        return { status: "pwned", count };
      }
    }

    return { status: "not_found" };
  } catch {
    return { status: "unavailable", reason: timedOut ? "timeout" : "network" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
