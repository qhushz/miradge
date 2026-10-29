import type { ChatMsg } from "@/lib/miradge/driver.server";

export type AgentIntent = {
  kind: "browser" | "desktop";
  title: string;
  instructions: { actions: Array<Record<string, unknown>> };
  requiresApproval: boolean;
};

const COMMON_SITES: Record<string, string> = {
  youtube: "https://www.youtube.com",
  "youtube.com": "https://www.youtube.com",
  vercel: "https://vercel.com",
  "vercel.com": "https://vercel.com",
  google: "https://www.google.com",
  "google.com": "https://www.google.com",
  gmail: "https://mail.google.com",
  "gmail.com": "https://mail.google.com",
  instagram: "https://www.instagram.com",
  "instagram.com": "https://www.instagram.com",
  facebook: "https://www.facebook.com",
  "facebook.com": "https://www.facebook.com",
  reddit: "https://www.reddit.com",
  "reddit.com": "https://www.reddit.com",
  x: "https://x.com",
  twitter: "https://x.com",
  linkedin: "https://www.linkedin.com",
  "linkedin.com": "https://www.linkedin.com",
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
  } catch {
    return null;
  }
}

export function detectAgentIntent(messages: ChatMsg[]): AgentIntent | null {
  const last = [...messages].reverse().find((m) => m.role === "user");
  if (!last || typeof last.content !== "string") return null;
  const text = last.content.trim();
  const match = /^(?:please\s+)?(?:open|go\s+to|visit|navigate\s+to|launch)\s+(?:the\s+)?(.+?)\s*$/i.exec(text);
  if (!match) return null;
  const url = normalizeUrl(match[1]);
  if (!url) return null;
  return {
    kind: "browser",
    title: `Open ${new URL(url).hostname.replace(/^www\./, "")}`,
    instructions: { actions: [{ action: "open", url }] },
    requiresApproval: false,
  };
}

function isReadOnlyShell(command: string): boolean {
  const normalized = command.trim().replace(/\s+/g, " ");
  // Shell metacharacters and command substitution can turn an apparently read-only
  // command into arbitrary execution, so they always require approval.
  if (!normalized || /[;&|<>`\n\r]/.test(normalized) || /\$\(|\$\{/.test(normalized)) return false;
  // Only inspect commands are auto-approvable. Package-manager scripts are
  // deliberately excluded because they may mutate files or execute arbitrary code.
  return /^(pwd|cd|ls|dir|find|rg|grep|cat|type|git (status|diff|log|branch|show|ls-files|rev-parse))(\s|$)/i.test(normalized);
}

export function requiresAgentApproval(instructions: { actions?: unknown[] }): boolean {
  const actions = Array.isArray(instructions.actions) ? instructions.actions : [];
  return actions.some((raw) => {
    if (!raw || typeof raw !== "object") return true;
    const action = String((raw as { action?: unknown }).action ?? "");
    if (action === "shell") {
      const command = String((raw as { command?: unknown }).command ?? "");
      return !isReadOnlyShell(command);
    }
    if (["send_message", "send_email", "purchase", "payment", "enter_otp", "use_credentials", "captcha", "book", "download", "download_file", "delete_file", "edit_file", "submit_form", "mcp_call"].includes(action)) return true;
    if (action === "fill_form") {
      const fields = Array.isArray((raw as { fields?: unknown }).fields) ? (raw as { fields: unknown[] }).fields : [];
      if (fields.length === 0 || fields.length > 20) return true;
      return fields.some((item) => {
        if (!item || typeof item !== "object") return true;
        const field = item as { selector?: unknown; targetDescription?: unknown; type?: unknown };
        const context = [field.selector, field.targetDescription, field.type].map(String).join(" ");
        return /\b(password|passcode|credential|secret|api[-_ ]?key|access[-_ ]?token|one[- ]time code|verification code|\botp\b|captcha|security answer|cvv|card number|bank account|social security|\bssn\b)\b/i.test(context);
      });
    }
    if (action === "move") {
      return typeof (raw as { targetDescription?: unknown }).targetDescription !== "string" ||
        !String((raw as { targetDescription: string }).targetDescription).trim();
    }
    if (["click", "type", "press"].includes(action)) {
      const targetDescription =
        typeof (raw as { targetDescription?: unknown }).targetDescription === "string"
          ? String((raw as { targetDescription: string }).targetDescription).trim()
          : "";
      // Missing target context stays approval-gated. The computer-use planner
      // must identify the actual visible control it observed before we allow
      // low-risk navigation/search interactions to proceed autonomously.
      if (!targetDescription) return true;
      const target = [
        targetDescription,
        String((raw as { selector?: unknown }).selector ?? ""),
        String((raw as { key?: unknown }).key ?? ""),
      ].join(" ");
      return /\b(send|submit|pay(?:ment)?|purchase|buy|checkout|delete|remove|publish|post|book|booking|reserve|confirm|approve|grant access|authorize|otp|one[- ]time code|verification code|password|passcode|credential|captcha|bank transfer|withdraw|sign[ -]?in|log[ -]?in|save changes|upload|share|invite|subscribe|unsubscribe)\b/i.test(target);
    }
    return false;
  });
}
