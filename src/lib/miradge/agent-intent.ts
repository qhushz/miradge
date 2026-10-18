import type { ChatMsg } from "@/lib/miradge/driver.server";
import { resolveOpenUrlCommand } from "./open-url.ts";

export type AgentIntent = {
  kind: "browser" | "desktop";
  title: string;
  instructions: { actions: Array<Record<string, unknown>>; goal?: string };
  requiresApproval: boolean;
};

export function detectAgentIntent(messages: ChatMsg[]): AgentIntent | null {
  const last = [...messages].reverse().find((m) => m.role === "user");
  if (!last || typeof last.content !== "string") return null;

  // Keep chat-driven agent handoff aligned with the direct navigation resolver.
  // This supports profile/search requests as well as simple site aliases and URLs.
  const url = resolveOpenUrlCommand(last.content);
  if (!url) return null;

  let hostname: string;
  try {
    hostname = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }

  const searchOrProfileRequest = /\\b(profile|search for)\\b/i.test(last.content) || new URL(url).search.length > 0;

  return {
    kind: "browser",
    title: searchOrProfileRequest ? `Find: ${last.content.trim().slice(0, 160)}` : `Open ${hostname}`,
    // Search/profile tasks must use the iterative planner and verify the result;
    // a single "open URL" action is not proof that the requested profile was found.
    instructions: searchOrProfileRequest
      ? { actions: [], goal: `Open ${url} and complete this request: ${last.content.trim()}` }
      : { actions: [{ action: "open", url }] },
    requiresApproval: false,
  };
}

function isReadOnlyShell(command: string): boolean {
  const normalized = command.trim().replace(/\s+/g, " ");
  // Shell metacharacters and command substitution can turn an apparently read-only
  // command into arbitrary execution, so they always require approval.
  if (!normalized || /[;&|<>\`\n\r]/.test(normalized) || /\$\(|\$\{/.test(normalized)) return false;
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
    if (["send_message", "send_email", "purchase", "payment", "enter_otp", "use_credentials", "captcha", "book", "delete_file", "edit_file", "submit_form", "mcp_call"].includes(action)) return true;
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
