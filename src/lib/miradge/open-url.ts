const SITE_ALIASES: Record<string, string> = {
  youtube: "https://www.youtube.com/",
  "youtube.com": "https://www.youtube.com/",
  "www.youtube.com": "https://www.youtube.com/",
  google: "https://www.google.com/",
  "google.com": "https://www.google.com/",
  gmail: "https://mail.google.com/",
  "gmail.com": "https://mail.google.com/",
  "mail.google.com": "https://mail.google.com/",
  reddit: "https://www.reddit.com/",
  "reddit.com": "https://www.reddit.com/",
  "www.reddit.com": "https://www.reddit.com/",
  instagram: "https://www.instagram.com/",
  facebook: "https://www.facebook.com/",
  twitter: "https://x.com/",
  x: "https://x.com/",
  linkedin: "https://www.linkedin.com/",
  github: "https://github.com/",
  chatgpt: "https://chatgpt.com/",
};

/**
 * Resolves only a plain "open/visit/go to <site>" request to a safe HTTP(S) URL.
 * It deliberately rejects ordinary words (for example, "open calculator") so
 * non-website tasks continue through the normal MIRADGE chat/agent routing.
 */
export function resolveOpenUrlCommand(command: string): string | null {
  const text = command.trim().replace(/[.!?]+$/, "");
  const match = /^(?:please\\s+)?(?:open|launch|go\\s+to|visit|navigate\\s+to)\\s+(?:the\\s+)?(.+?)(?:\\s+in\\s+(?:a\\s+)?new\\s+tab)?$/i.exec(text);
  const target = match?.[1]?.trim().replace(/[.,!?]+$/, "");
  if (!target) return null;

  const alias = SITE_ALIASES[target.toLowerCase()];
  const candidate = alias ?? (/^https?:\\/\\//i.test(target) ? target : `https://${target}`);

  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;

    const hostname = url.hostname.toLowerCase();
    if (!hostname.includes(".")) return null;
    if (hostname.split(".").some((part) => !part || !/^[a-z0-9-]+$/i.test(part))) return null;

    return url.toString();
  } catch {
    return null;
  }
}
