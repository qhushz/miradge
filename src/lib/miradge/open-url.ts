const SITE_ALIASES: Record<string, string> = {
  youtube: "https://www.youtube.com/",
  "youtube.com": "https://www.youtube.com/",
  "www.youtube.com": "https://www.youtube.com/",
  google: "https://www.google.com/",
  "google search": "https://www.google.com/",
  "google.com": "https://www.google.com/",
  gmail: "https://mail.google.com/",
  "gmail.com": "https://mail.google.com/",
  "mail.google.com": "https://mail.google.com/",
  calendar: "https://calendar.google.com/",
  "google calendar": "https://calendar.google.com/",
  "calendar.google.com": "https://calendar.google.com/",
  "google keep": "https://keep.google.com/",
  "keep.google.com": "https://keep.google.com/",
  "google cloud console": "https://console.cloud.google.com/",
  "cloud console": "https://console.cloud.google.com/",
  "console.cloud.google.com": "https://console.cloud.google.com/",
  "google cloud storage": "https://console.cloud.google.com/storage/browser",
  "google drive": "https://drive.google.com/",
  "google docs": "https://docs.google.com/",
  "google sheets": "https://sheets.google.com/",
  "google slides": "https://slides.google.com/",
  "google forms": "https://forms.google.com/",
  "google meet": "https://meet.google.com/",
  "google maps": "https://maps.google.com/",
  "google photos": "https://photos.google.com/",
  "google classroom": "https://classroom.google.com/",
  "google contacts": "https://contacts.google.com/",
  "google translate": "https://translate.google.com/",
  "google play": "https://play.google.com/",
  "google admin console": "https://admin.google.com/",
  "google search console": "https://search.google.com/search-console/",
  "google analytics": "https://analytics.google.com/analytics/web/",
  "google looker studio": "https://lookerstudio.google.com/",
  "google ai studio": "https://aistudio.google.com/",
  "google colab": "https://colab.research.google.com/",
  "google firebase console": "https://console.firebase.google.com/",
  "google apps script": "https://script.google.com/",
  "google notebooklm": "https://notebooklm.google.com/",
  reddit: "https://www.reddit.com/",
  "reddit.com": "https://www.reddit.com/",
  "www.reddit.com": "https://www.reddit.com/",
  instagram: "https://www.instagram.com/",
  insta: "https://www.instagram.com/",
  "instagram.com": "https://www.instagram.com/",
  facebook: "https://www.facebook.com/",
  twitter: "https://x.com/",
  x: "https://x.com/",
  linkedin: "https://www.linkedin.com/",
  github: "https://github.com/",
  chatgpt: "https://chatgpt.com/",
  claude: "https://claude.ai/",
  perplexity: "https://www.perplexity.ai/",
  gemini: "https://gemini.google.com/",
  "google gemini": "https://gemini.google.com/",
  "microsoft teams": "https://teams.microsoft.com/",
  "ms teams": "https://teams.microsoft.com/",
  outlook: "https://outlook.office.com/mail/",
  "outlook mail": "https://outlook.office.com/mail/",
  onedrive: "https://onedrive.live.com/",
  "microsoft word": "https://www.office.com/launch/word",
  "word online": "https://www.office.com/launch/word",
  "microsoft excel": "https://www.office.com/launch/excel",
  "excel online": "https://www.office.com/launch/excel",
  "microsoft powerpoint": "https://www.office.com/launch/powerpoint",
  "powerpoint online": "https://www.office.com/launch/powerpoint",
  "microsoft 365": "https://www.office.com/",
  "azure portal": "https://portal.azure.com/",
  "aws console": "https://console.aws.amazon.com/",
  "cloudflare dashboard": "https://dash.cloudflare.com/",
  "vercel dashboard": "https://vercel.com/dashboard",
  "supabase dashboard": "https://supabase.com/dashboard",
};

function safeHttpUrl(candidate: string): string | null {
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

/**
 * Resolves straightforward website navigation without involving the local agent.
 * Profile-by-name requests open the platform's search results; they do not guess
 * a username or claim to have found the person's verified profile.
 */
export function resolveOpenUrlCommand(command: string): string | null {
  const text = command.trim().replace(/[.!?]+$/, "");
  const profileMatch = /^(?:please\s+)?(?:open|find|show|search for)\s+(?:(?:instagram|insta|tiktok|tik tok|x|twitter|facebook|youtube|linkedin|reddit)\s+)?profile of\s+(.+?)\s+(?:on|in)\s+(instagram|insta|tiktok|tik tok|x|twitter|facebook|youtube|linkedin|reddit)(?:\s+in\s+(?:a\s+)?new\s+tab)?$/i.exec(text);
  if (profileMatch) {
    const name = profileMatch[1].trim().replace(/[.,!?]+$/, "").slice(0, 120);
    const platform = profileMatch[2].toLowerCase().replace(/\s+/g, " ");
    if (!name || /^(?:https?:|javascript:|data:)/i.test(name)) return null;
    const query = encodeURIComponent(name);
    const searchUrls: Record<string, string> = {
      instagram: "https://www.instagram.com/explore/search/keyword/?q=" + query,
      insta: "https://www.instagram.com/explore/search/keyword/?q=" + query,
      tiktok: "https://www.tiktok.com/search/user?q=" + query,
      "tik tok": "https://www.tiktok.com/search/user?q=" + query,
      x: "https://x.com/search?q=" + query + "&f=user",
      twitter: "https://x.com/search?q=" + query + "&f=user",
      facebook: "https://www.facebook.com/search/people/?q=" + query,
      youtube: "https://www.youtube.com/results?search_query=" + query,
      linkedin: "https://www.linkedin.com/search/results/people/?keywords=" + query,
      reddit: "https://www.reddit.com/search/?q=" + query + "&type=user",
    };
    return safeHttpUrl(searchUrls[platform]);
  }

  const alternateProfileMatch = /^(?:please\s+)?(?:open|show|find)\s+(.+?)['’]s\s+(instagram|insta|tiktok|twitter|x|facebook|youtube|linkedin|reddit)\s+profile(?:\s+in\s+(?:a\s+)?new\s+tab)?$/i.exec(text);
  if (alternateProfileMatch) {
    const name = alternateProfileMatch[1].trim().slice(0, 120);
    const platform = alternateProfileMatch[2].toLowerCase();
    if (!name) return null;
    const searchUrls: Record<string, string> = {
      instagram: "https://www.instagram.com/explore/search/keyword/?q=" + encodeURIComponent(name),
      insta: "https://www.instagram.com/explore/search/keyword/?q=" + encodeURIComponent(name),
      tiktok: "https://www.tiktok.com/search/user?q=" + encodeURIComponent(name),
      twitter: "https://x.com/search?q=" + encodeURIComponent(name) + "&f=user",
      x: "https://x.com/search?q=" + encodeURIComponent(name) + "&f=user",
      facebook: "https://www.facebook.com/search/people/?q=" + encodeURIComponent(name),
      youtube: "https://www.youtube.com/results?search_query=" + encodeURIComponent(name),
      linkedin: "https://www.linkedin.com/search/results/people/?keywords=" + encodeURIComponent(name),
      reddit: "https://www.reddit.com/search/?q=" + encodeURIComponent(name) + "&type=user",
    };
    return safeHttpUrl(searchUrls[platform]);
  }

  const searchMatch = /^(?:please\s+)?(?:open|go to|visit|search)\s+(instagram|insta|tiktok|tik tok|x|twitter|facebook|youtube|linkedin|reddit)\s+and\s+search\s+for\s+(.+?)(?:\s+in\s+(?:a\s+)?new\s+tab)?$/i.exec(text);
  if (searchMatch) {
    const platform = searchMatch[1].toLowerCase().replace(/\s+/g, " ");
    const query = encodeURIComponent(searchMatch[2].trim().replace(/[.!?]+$/, "").slice(0, 120));
    const searchUrls: Record<string, string> = {
      instagram: "https://www.instagram.com/explore/search/keyword/?q=" + query,
      insta: "https://www.instagram.com/explore/search/keyword/?q=" + query,
      tiktok: "https://www.tiktok.com/search?q=" + query,
      "tik tok": "https://www.tiktok.com/search?q=" + query,
      x: "https://x.com/search?q=" + query,
      twitter: "https://x.com/search?q=" + query,
      facebook: "https://www.facebook.com/search/top/?q=" + query,
      youtube: "https://www.youtube.com/results?search_query=" + query,
      linkedin: "https://www.linkedin.com/search/results/all/?keywords=" + query,
      reddit: "https://www.reddit.com/search/?q=" + query,
    };
    return safeHttpUrl(searchUrls[platform]);
  }

  const match = /^(?:please\s+)?(?:open|launch|go\s+to|visit|navigate\s+to)\s+(?:the\s+)?(.+?)(?:\s+in\s+(?:a\s+)?new\s+tab)?$/i.exec(text);
  const target = match?.[1]?.trim().replace(/[.,!?]+$/, "");
  if (!target) return null;

  const normalizedTarget = target.toLowerCase().replace(/\s+/g, " ").trim();
  const nativeAppTargets = new Set([
    "file explorer",
    "windows explorer",
    "explorer",
    "settings",
    "windows settings",
    "system settings",
    "calculator",
    "notepad",
    "chrome",
    "google chrome",
    "browser",
    "terminal",
    "command prompt",
    "powershell",
    "task manager",
    "paint",
    "camera",
    "photos",
    "wordpad",
  ]);
  // Keep local-app commands on the computer-agent path. Otherwise the generic
  // multi-word search fallback would wrongly send "open File Explorer" to Google.
  if (nativeAppTargets.has(normalizedTarget)) return null;

  const alias = SITE_ALIASES[normalizedTarget];
  if (!alias && !/^https?:\/\//i.test(target) && /\s/.test(target)) {
    // "open Diljit Dosanjh" is a search target, not a hostname. Search the web
    // instead of sending an unrecognized person/name into the computer-agent queue.
    return safeHttpUrl("https://www.google.com/search?q=" + encodeURIComponent(target));
  }
  const candidate = alias ?? (/^https?:\/\//i.test(target) ? target : "https://" + target);
  return safeHttpUrl(candidate);
}
