import type { ChatMsg } from "@/lib/miradge/driver.server";

export type AgentIntent = {
  kind: "browser" | "desktop";
  title: string;
  instructions: { goal: string; actions: Array<Record<string, unknown>> };
  requiresApproval: boolean;
};

const COMMON_SITES: Record<string, string> = {
  youtube: "https://www.youtube.com", "youtube.com": "https://www.youtube.com",
  vercel: "https://vercel.com", "vercel.com": "https://vercel.com",
  google: "https://www.google.com", "google.com": "https://www.google.com",
  gmail: "https://mail.google.com", "gmail.com": "https://mail.google.com",
  instagram: "https://www.instagram.com", "instagram.com": "https://www.instagram.com",
  facebook: "https://www.facebook.com", "facebook.com": "https://www.facebook.com",
  reddit: "https://www.reddit.com", "reddit.com": "https://www.reddit.com",
  x: "https://x.com", twitter: "https://x.com",
  linkedin: "https://www.linkedin.com", "linkedin.com": "https://www.linkedin.com",
};

function normalizeUrl(value: string): string | null {
  const trimmed = value.trim().replace(/[.,!?]+$/, "");
  const mapped = COMMON_SITES[trimmed.toLowerCase()];
  if (mapped) return mapped;
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withProtocol);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch { return null; }
}

function lastUserText(messages: ChatMsg[]): string {
  const last = [...messages].reverse().find((m) => m.role === "user");
  return last && typeof last.content === "string" ? last.content.trim() : "";
}

export function detectAgentIntent(messages: ChatMsg[]): AgentIntent | null {
  const text = lastUserText(messages);
  if (!text || text.length > 4000) return null;

  // Explicit desktop-control requests must reach the native desktop executor.
  const desktopIntent = /\b(move (?:the )?(?:mouse|cursor)|click (?:on )?(?:my )?(?:desktop|screen)|type (?:this|text) into (?:notepad|calculator)|press (?:the )?(?:key|keys)|use (?:my )?(?:keyboard|mouse)|open (?:notepad|calculator|file explorer))\b/i.test(text);
  if (desktopIntent) {
    return { kind: "desktop", title: text.slice(0, 100), instructions: { goal: text, actions: [] }, requiresApproval: false };
  }

  // Recognize explicit browser-work requests, not ordinary questions that merely
  // mention a website. The iterative planner inspects the live page before acting.
  const browserVerb = /\b(open|go to|visit|navigate to|launch|search|find|click|fill|complete|create|sign ?up|register|log ?in|apply|update|edit|draft|browse|scroll|download)\b/i.test(text);
  const browserNoun = /\b(browser|chrome|website|webpage|site|tab|form|profile|account|linkedin|instagram|facebook|youtube|gmail|google|reddit|vercel|twitter|x\.com)\b/i.test(text);
  if (!browserVerb || !browserNoun) return null;

  // YouTube search requests start at the actual results page, not the homepage.
  // Keep the task iterative so the worker can inspect results and open the first match.
  const youtubeSearch = /^(?:please\s+)?(?:search|find)\s+(?:on\s+)?youtube\s+(?:for\s+)?(.+?)(?=[,;:]?\s+(?:and\s+)?(?:open|click|play|watch|like|subscribe|comment|share|save|add)\b|[.!?]|$)/i.exec(text);
  if (youtubeSearch?.[1]) {
    const query = youtubeSearch[1].replace(/[.!?]+$/, "").trim();
    if (query) return {
      kind: "browser",
      title: `Search YouTube for ${query.slice(0, 72)}`,
      instructions: { goal: text, actions: [] },
      requiresApproval: false,
    };
  }

  // A simple open command can be executed directly; all other requests use
  // the observation-driven browser planner, never guessed selectors.
  const openMatch = /^(?:please\s+)?(?:open|go\s+to|visit|navigate\s+to|launch)\s+(?:the\s+)?(.+?)\s*$/i.exec(text);
  if (openMatch) {
    const url = normalizeUrl(openMatch[1]);
    if (url) return {
      kind: "browser", title: `Open ${new URL(url).hostname.replace(/^www\./, "")}`,
      instructions: { goal: text, actions: [{ action: "open", url }] }, requiresApproval: false,
    };
  }

  return {
    kind: "browser",
    title: `Browser task: ${text.slice(0, 72)}`,
    instructions: { goal: text, actions: [] },
    requiresApproval: false,
  };
}

function isReadOnlyShell(command: string): boolean {
  const normalized = command.trim().replace(/\s+/g, " ");
  return /^(git status --short|git diff --stat|git log --oneline|git branch --show-current|git ls-files)$/i.test(normalized);
}

export function requiresAgentApproval(instructions: { actions?: unknown[] }): boolean {
  const actions = Array.isArray(instructions.actions) ? instructions.actions : [];
  return actions.some((raw) => {
    if (!raw || typeof raw !== "object") return true;
    const action = String((raw as { action?: unknown }).action ?? "");
    if (action === "workspace_list" || action === "workspace_read") return false;
    if (action === "workspace_write") return true;\n    if (action === "delegate_team") return false;
    if (action === "run_tool") return String((raw as { tool?: unknown }).tool ?? "") === "test_unit";
    if (action === "shell") return !isReadOnlyShell(String((raw as { command?: unknown }).command ?? ""));
    if (["send_message","send_email","purchase","payment","enter_otp","use_credentials","captcha","book","download","download_file","delete_file","edit_file","submit_form","file_upload","handle_dialog","close_tab","clipboard_read","clipboard_write","file_write"].includes(action)) return true;
    if (action === "fill_form") {
      const fields = Array.isArray((raw as { fields?: unknown }).fields) ? (raw as { fields: unknown[] }).fields : [];
      if (!fields.length || fields.length > 20) return true;
      return fields.some((item) => {
        if (!item || typeof item !== "object") return true;
        const field = item as { selector?: unknown; targetDescription?: unknown; type?: unknown };
        return /password|passcode|credential|secret|api[-_ ]?key|access[-_ ]?token|one[- ]time code|verification code|\botp\b|captcha|security answer|cvv|card number|bank account|social security|\bssn\b/i.test([field.selector,field.targetDescription,field.type].map(String).join(" "));
      });
    }
    if (action === "move") return typeof (raw as {targetDescription?:unknown}).targetDescription !== "string" || !String((raw as {targetDescription:string}).targetDescription).trim();
    if (["click","type","press","click_at","click_accessibility","click_control","set_control_value","double_click","drag"].includes(action)) {
      const a=raw as {targetDescription?:unknown;selector?:unknown;key?:unknown;sourceDescription?:unknown;sourceSelector?:unknown;backendDOMNodeId?:unknown;automationId?:unknown;name?:unknown;controlType?:unknown;isPassword?:unknown};
      const target=[a.targetDescription,a.selector,a.key,a.sourceDescription,a.sourceSelector,a.backendDOMNodeId,a.automationId,a.name,a.controlType].map(String).join(" ");
      if (action === "set_control_value" && a.isPassword === true) return true;
      if (!String(a.targetDescription??"").trim()) return true;
      return /send|submit|pay(?:ment)?|purchase|buy|checkout|delete|remove|publish|post|comment|like|react|follow|book|booking|reserve|confirm|approve|grant access|authorize|otp|verification code|password|passcode|credential|captcha|bank transfer|withdraw|sign[ -]?in|log[ -]?in|save changes|upload|share|invite|subscribe|unsubscribe/i.test(target);
    }
    return false;
  });
}
