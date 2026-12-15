export function normalizeAgentBase(value, fallback = "https://www.miradge.in") {
  const raw = typeof value === "string" && value.trim() ? value.trim() : fallback;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  if (hasScheme && !/^https?:\/\//i.test(raw)) {
    throw new TypeError("MIRADGE agent URL must use HTTP or HTTPS.");
  }
  const input = hasScheme ? raw : "https://" + raw;
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new TypeError("MIRADGE agent URL must use HTTP or HTTPS.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TypeError("MIRADGE agent URL must use HTTP or HTTPS.");
  }
  if (url.username || url.password) {
    throw new TypeError("MIRADGE agent URL must not contain credentials.");
  }

  const host = url.hostname.toLowerCase();
  const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(host);
  const isProduction = host === "miradge.in" || host === "www.miradge.in";
  const isPreview = host === "miradge-n2zt.vercel.app" || host === "miradge-n2zt-khushverse.vercel.app" || /^miradge-n2zt-[a-z0-9-]+-khushverse\.vercel\.app$/.test(host);
  if (!isLocal && !isProduction && !isPreview) {
    throw new TypeError("MIRADGE agent URL must use a trusted MIRADGE domain or localhost.");
  }
  if (!isLocal && url.port) {
    throw new TypeError("Public MIRADGE agent URLs cannot use a custom port.");
  }
  if (isProduction) {
    url.hostname = "www.miradge.in";
    url.protocol = "https:";
  } else if (isPreview) {
    url.protocol = "https:";
  }
  return url.origin;
}

export function selectFreshBrowserTasks(
  tasks,
  { now = Date.now(), activeIds = [], slots = 3, maxAgeMs = 15 * 60 * 1000 } = {},
) {
  const active = activeIds instanceof Set ? activeIds : new Set(activeIds);
  const limit = Math.max(0, Math.floor(Number(slots) || 0));
  if (!Array.isArray(tasks) || limit === 0) return [];
  return tasks.filter((task) => {
    if (
      task?.kind !== "browser" ||
      task?.status !== "pending" ||
      typeof task.id !== "string" ||
      active.has(task.id)
    ) return false;
    // A user-approved task can be old by created_at but is newly eligible
    // after its updated_at timestamp is refreshed by the approval transition.
    const lastActivity = Date.parse(task.updated_at || task.created_at || "");
    return Number.isFinite(lastActivity) && now - lastActivity <= maxAgeMs;
  }).slice(0, limit);
}


export function youtubeShortcutCompletion({
  searchVerified,
  wantsFirstResult,
  firstResultVerified,
  remainingGoal = "",
}) {
  if (!searchVerified) return null;
  const remaining = String(remainingGoal || "").trim();
  if (!wantsFirstResult) return remaining ? null : "search";
  const afterFirstResult = remaining
    .replace(/^(?:(?:and|then|than)\s+)?(?:search it\s+and\s+)?(?:open|click|play|watch)\s+(?:the\s+)?(?:1st|first|top)\s+(?:results?|resulst|video)\b/i, "")
    .replace(/^[\s,;:.!?]+/, "")
    .replace(/^(?:(?:and|then|than)\s+)/i, "")
    .trim();
  return firstResultVerified && !afterFirstResult ? "first-result" : null;
}


// Resolve a plain one-step navigation request locally without AI planning.
export function resolveSimpleNavigationGoal(value) {
  const goal = String(value || "").trim().replace(/[.!?]+$/, "").trim();
  const match = /^(?:please\s+)?(?:open|go to|visit|navigate to)\s+([a-z0-9.-]+)(?:\s+(?:website|site))?$/i.exec(goal);
  if (!match) return null;
  const target = match[1].toLowerCase().replace(/^www\./, "");
  const aliases = {
    youtube: "https://www.youtube.com/",
    google: "https://www.google.com/",
    gmail: "https://mail.google.com/",
    facebook: "https://www.facebook.com/",
    instagram: "https://www.instagram.com/",
    reddit: "https://www.reddit.com/",
    x: "https://x.com/",
    twitter: "https://x.com/",
    linkedin: "https://www.linkedin.com/",
    github: "https://github.com/",
    chatgpt: "https://chatgpt.com/"
  };
  if (aliases[target]) return aliases[target];
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(target)) return null;
  return "https://" + target + "/";
}


// Resolve exact, single-search browser commands without an AI planning round-trip.
// Compound requests intentionally fall through to the full planner.
export function resolveFastBrowserSearchGoal(value) {
  const goal = String(value || "").trim().replace(/[.!?]+$/, "").trim();
  const match = /^(?:please\s+)?(?:search\s+(?:the\s+)?(web|google|youtube)\s+for|find\s+(?:on\s+)?(google|youtube)\s+)(.+)$/i.exec(goal);
  if (!match) return null;
  const provider = String(match[1] || match[2] || "google").toLowerCase();
  const query = String(match[3] || "").trim();
  if (!query || query.length > 300 || /\bthen\b|\band\s+(?:open|click|watch|play|send|buy|delete)\b/i.test(query)) return null;
  const url = provider === "youtube"
    ? "https://www.youtube.com/results?search_query=" + encodeURIComponent(query)
    : "https://www.google.com/search?q=" + encodeURIComponent(query);
  return { provider: provider === "web" ? "google" : provider, query, url };
}
