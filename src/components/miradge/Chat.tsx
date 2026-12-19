import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Square,
  Menu,
  ImageIcon,
  Video,
  Paperclip,
  X,
  Copy,
  Check,
  Pencil,
  RefreshCw,
  Mic,
  MicOff,
  ThumbsUp,
  ThumbsDown,
  Share2,
  Volume2,
  MoreHorizontal,
  Download,
  Wand2,
  GitBranch,
  ExternalLink,
  BookOpen,
  Code2,
  Coffee,
  Lightbulb,
  PenLine,
  Brain,
} from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Markdown } from "@/lib/miradge/markdown";
import { extractVideoFrames } from "@/lib/miradge/video-frames";
import { exportDocx, exportPdf } from "@/lib/miradge/file-export";
import { extractDocumentText, isSupportedDocumentFile } from "@/lib/miradge/file-intelligence";
import { sanitizeImageForChat } from "@/lib/miradge/image-safety";
import { BrandMark, BrandStatus } from "@/components/miradge/BrandMark";
import { NotificationCenter } from "@/components/miradge/NotificationCenter";
import { apiFetch, readQuotaError } from "@/lib/miradge/api";
import { supabase } from "@/integrations/supabase/client";
import { resolveOpenUrlCommand } from "@/lib/miradge/open-url";
import { detectGmailCommand, type GmailCommand } from "@/lib/miradge/email-intent";
import { VOICE_OPTIONS as VOICES, readDefaultVoice, isMiradgeVoiceId, DEFAULT_VOICE_STORAGE_KEY, type MiradgeVoiceId } from "@/lib/miradge/voice-preferences";
import {
  createThread,
  deleteMessage,
  deleteMessagesFrom,
  listMessages,
  renameThread,
  saveMessage,
  touchThread,
  updateMessageContent,
  type Message,
} from "@/lib/miradge/db";

type ChatMode = "chat" | "cowork" | "agent";
type PersonaMode = "default" | "coach" | "sprinter" | "operator" | "analyst" | "mirror" | "scholar" | "closer" | "realist";
type PendingGmailDraft = { id: string; to: string; subject: string; account: string | null };

function startSystemVoiceFallback(text: string): boolean {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
    return false;
  }
  const speech = window.speechSynthesis;
  if (!speech) return false;
  speech.cancel();
  const utterance = new SpeechSynthesisUtterance(text.slice(0, 12_000));
  utterance.lang = typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US";
  speech.speak(utterance);
  return true;
}

function makePrompts(base: string[], endings: string[]): string[] {
  const prompts: string[] = [];
  for (const prompt of base) {
    for (const ending of endings) {
      prompts.push(`${prompt} ${ending}`);
    }
  }
  return prompts;
}

const SCHEDULE_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function resolveScheduledSendAt(timeText: string, dateText: string | null): Date | null {
  const match = /(\d{1,2})\s*:\s*(\d{2})\s*(a\.?m\.?|p\.?m\.?)/i.exec(timeText);
  if (!match) return null;
  const hour12 = Number(match[1]);
  const minute = Number(match[2]);
  if (hour12 < 1 || hour12 > 12 || minute < 0 || minute > 59) return null;
  const suffix = match[3].toLowerCase().startsWith("p") ? "pm" : "am";
  const hour = (hour12 % 12) + (suffix === "pm" ? 12 : 0);

  const now = new Date();
  const target = new Date(now);
  target.setHours(0, 0, 0, 0);
  const hasExplicitDate = Boolean(dateText);

  if (dateText) {
    const lowered = dateText.toLowerCase();
    if (lowered.includes("tomorrow")) {
      target.setDate(target.getDate() + 1);
    } else if (!lowered.includes("today")) {
      const dateMatch = /(?:(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})|([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?)(?:,?\s+(\d{4}))?/i.exec(dateText);
      if (!dateMatch) return null;
      const day = Number(dateMatch[1] ?? dateMatch[4]);
      const monthText = (dateMatch[2] ?? dateMatch[3] ?? "").toLowerCase();
      const month = SCHEDULE_MONTHS.findIndex((name) => name.startsWith(monthText));
      if (month < 0 || day < 1 || day > 31) return null;
      let year = dateMatch[5] ? Number(dateMatch[5]) : now.getFullYear();
      target.setFullYear(year, month, day);
      if (target.getMonth() !== month || target.getDate() !== day) return null;
      if (!dateMatch[5] && target.getTime() < new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) {
        year += 1;
        target.setFullYear(year, month, day);
      }
    }
  }

  target.setHours(hour, minute, 0, 0);
  if (target.getTime() < now.getTime() + 30_000) {
    if (hasExplicitDate) return null;
    target.setDate(target.getDate() + 1);
    target.setHours(hour, minute, 0, 0);
  }
  return target;
}

const QUICK_STARTERS = [
  { label: "Write", icon: PenLine, prompts: makePrompts(["Draft a high-stakes professional email from my notes. Make the request unmistakable, preserve every important fact, and give me a subject line plus a version ready to send.","Turn these rough thoughts into a persuasive business proposal. Structure the problem, solution, value, scope, timeline, and next step without inventing evidence.","Rewrite this message so it sounds confident, warm, and intelligent rather than corporate or robotic. Keep my meaning and personality while removing weak wording.","Write a complete landing page for this product. Build the headline, promise, benefits, proof, objections, CTA, and supporting copy around the actual customer problem.","Turn these messy notes into an executive brief. Separate facts, decisions, open questions, risks, and next actions so a busy reader can understand it quickly.","Write a product description that makes the value obvious without hype. Explain the audience, problem, benefits, differentiator, and important limitations.","Turn this idea into a thoughtful LinkedIn post. Give it a strong opening, a specific insight, a useful takeaway, and a natural ending without engagement bait.","Write three versions of this announcement: direct and professional, bold and energetic, and calm and premium. Keep the facts identical across all versions.","Improve this email without making it longer. Clarify the request, remove filler, preserve deadlines, and make the tone respectful but decisive.","Write a sincere apology for this situation. Take responsibility for what is actually mine, avoid excessive self-blame, explain the correction, and give a concrete next step.","Turn this technical explanation into plain language for a customer. Preserve accuracy, define necessary terms, and use an example that makes the idea easy to understand.","Create a one-page memo from this information. Include the executive summary, key facts, implications, options, and unresolved questions while clearly marking uncertainty.","Rewrite this copy for a premium brand voice: precise, restrained, confident, and memorable. Avoid empty luxury language, clichés, and exaggerated claims.","Write a founder announcement for this launch. Explain why it exists, what changed, who benefits, and what happens next without sounding like generic startup copy.","Turn this conversation into a professional follow-up email. Capture decisions, owners, open items, deadlines, and the next checkpoint so nothing important gets lost.","Write a customer-support response that is empathetic and efficient. Acknowledge the issue, explain what can be done now, set honest expectations, and avoid promises we cannot keep.","Create a case-study narrative from these notes. Focus on the original problem, intervention, observable results, lessons, and evidence rather than marketing fluff.","Rewrite this text for clarity at about a ninth-grade reading level. Keep all important facts, preserve necessary technical terms, and remove needless complexity.","Write a detailed FAQ for this product. Anticipate skeptical questions about value, setup, limitations, privacy, cost, support, and what happens when things go wrong.","Turn this long document into a decision-ready executive summary. Keep the important numbers, caveats, decisions, dependencies, and unresolved issues."], ["Keep the final result polished and immediately usable, and clearly mark anything that still needs my input.","Use strong structure and natural language; do not pad the answer with generic advice or invented details.","Give me the finished draft first, followed by a short note explaining the key choices and any uncertainty."]) },
  { label: "Learn", icon: BookOpen, prompts: makePrompts(["Teach me this topic from zero to practical competence. Build the mental model first, define essential vocabulary, use concrete examples, and finish with a short exercise.","Explain this concept as if I am intelligent but completely new to it. Give me intuition first, then the precise definition, examples, edge cases, and a self-check.","Create a four-week learning path for this skill. Prioritize fundamentals, deliberate practice, useful projects, and checkpoints instead of overwhelming me with resources.","Teach me the most valuable 20 percent of this subject first. Explain why each idea matters, how the ideas connect, and what I can safely postpone.","Quiz me on this topic one question at a time. Adapt difficulty to my answers, explain mistakes clearly, and make me reason before revealing the solution.","Compare these two concepts deeply. Explain overlap, differences, use cases, trade-offs, misconceptions, and a real situation where choosing the wrong one matters.","Teach me this technical subject without unnecessary jargon. Define unavoidable technical terms in plain language and connect them to something familiar.","Show me how this works under the hood. Start with a simple model, then reveal the actual mechanism, data flow, assumptions, and important failure modes.","Give me a beginner explanation and then an expert explanation of the same idea. Keep the facts consistent while increasing the depth and precision.","Design a hands-on project that will teach me this skill. Include the goal, prerequisites, milestones, common mistakes, verification, and what competence should look like.","Teach me through three increasingly difficult real-world examples. After each example, explain the reasoning and point out what a beginner would probably miss.","Build a mental map of this subject. Organize the major concepts, dependencies, relationships, and branches so I can see how the whole field fits together.","Explain why this works rather than only telling me that it works. Show the causal chain, assumptions, and a counterexample that would break the explanation.","Teach me how experts approach this problem. Show the questions they ask first, signals they inspect, shortcuts they avoid, and how they validate conclusions.","Turn these notes or source materials into a study guide. Extract core ideas, definitions, examples, confusion points, practice questions, and a final recall checklist.","Teach this concept through an analogy, then explain exactly where the analogy stops being accurate so I do not learn a misleading simplification.","Diagnose my current knowledge of this topic with a short assessment. Identify gaps and build a targeted study plan around the gaps rather than reteaching everything.","Explain this formula or rule from first principles. Define every part, explain why it has that structure, and show how changing inputs changes the result.","Teach me how to interpret this chart, metric, or dataset. Explain legitimate conclusions, invalid conclusions, uncertainty, and common analytical mistakes.","Walk me through a realistic problem as a mentor. Let me attempt major steps before showing your reasoning, then critique how an expert would improve my approach."], ["Do not overwhelm me with trivia; prioritize understanding, application, and a clear way to test whether I learned it.","Use concrete examples and explain the reasoning behind the answer rather than asking me to memorize conclusions.","Adapt the depth to my current level and explicitly call out the misconception or gap most worth fixing."]) },
  { label: "Code", icon: Code2, prompts: makePrompts(["Build this feature as production-quality code. Infer the requirements from what I provide, fit the existing architecture, handle edge cases, and include a focused verification step.","Debug this issue from the symptoms and code. Trace the likely root cause, distinguish evidence from guesses, make the smallest robust fix, and add a regression test where useful.","Review this code like a senior engineer preparing it for production. Check correctness, security, performance, maintainability, edge cases, and failure handling, then give concrete changes.","Refactor this module without changing intended behavior. Reduce duplication, clarify responsibilities, preserve public interfaces where possible, and explain compatibility-sensitive changes.","Design the architecture for this feature before implementation. Define components, data flow, boundaries, failure modes, and testing strategy, then build the smallest coherent version.","Find the real performance bottleneck in this workflow. Use evidence, avoid premature optimization, and propose changes that improve measurable work rather than just code style.","Make this interface responsive and accessible. Preserve the visual intent while handling keyboard navigation, screen readers, small screens, focus behavior, and robust states.","Write a meaningful test suite for this feature. Cover happy paths, important edge cases, failures, regressions, and security-sensitive behavior without brittle implementation coupling.","Turn this requirement into an implementation plan another engineer could execute. Include dependencies, data changes, UI/API work, tests, rollout concerns, and acceptance criteria.","Debug this build or runtime error from the logs. Identify the failing layer and root cause, give the smallest safe fix, and state the exact command or test that verifies it.","Explain this codebase area as if I am taking ownership of it. Map important files, responsibilities, data flow, extension points, and likely regression risks.","Build the smallest clean version of this from scratch. Keep it understandable, validate inputs, handle errors, avoid speculative features, and leave a clean extension path.","Review this API for security and correctness. Check authentication, authorization, validation, rate limits, error handling, data exposure, and abuse cases with implementation-level fixes.","Design a database schema for this feature. Cover entities, relationships, indexes, constraints, migration strategy, ownership, and the queries the design needs to support.","Redesign this unreliable workflow for resilience. Identify timeouts, retries, race conditions, idempotency, caching opportunities, and recovery behavior without hiding failures.","Turn this UI screenshot or description into a clean component implementation. Match hierarchy and interaction while keeping the result responsive, accessible, and consistent with the existing system.","Audit this authentication flow for real-world failures. Check redirects, sessions, token handling, account linking, expiry, unauthorized access, and user-facing errors.","Build a reliable file-upload flow for this requirement. Include validation, size limits, content handling, progress, failure states, security, and cleanup of partial uploads.","Design predictable state management for this feature. Separate server state from UI state, identify synchronization risks, and choose the simplest approach that remains reliable.","Improve this error handling without swallowing useful failures. Define expected errors, user messaging, logging, recovery behavior, and the boundaries where errors should propagate."], ["Prefer the smallest robust change that fits the current architecture, and include verification rather than claiming the code works by inspection.","Do not rewrite unrelated working code; preserve existing conventions and call out any assumption that affects the implementation.","Give exact implementation details, not vague recommendations, and distinguish verified behavior from anything that still needs testing."]) },
  { label: "Life stuff", icon: Coffee, prompts: makePrompts(["Help me think through this difficult decision without deciding for me. Separate facts, values, assumptions, risks, reversibility, and the next step that would create useful information.","Turn this messy situation into a practical seven-day action plan. Identify what matters most, what can wait, dependencies, and the first useful action I can take today.","Help me prepare for an important conversation. Clarify what I need to communicate, the outcome I want, what the other person may care about, and language that is direct without being hostile.","I feel stuck on this goal. Diagnose whether the bottleneck is clarity, skill, time, fear, resources, or competing priorities, then create a realistic path back to momentum.","Help me organize my priorities for this week. Separate urgent from important, expose hidden commitments, estimate effort, and create a short plan I can actually follow.","Compare these life options using explicit criteria rather than telling me what to choose. Show trade-offs, uncertainty, opportunity cost, and what information would change the decision.","Turn my goals into a sustainable daily routine. Account for energy, fixed commitments, recovery, and realistic attention limits rather than designing an ideal schedule.","Build a 30-day plan around this goal. Give me weekly outcomes, recurring actions, checkpoints, and a way to tell whether the plan is actually working.","Challenge the assumptions behind my current plan. Identify what I may be taking for granted, what evidence supports it, and the cheapest way to test risky assumptions.","Separate what I can control from what I cannot in this situation. For the controllable part, create concrete actions; for the rest, help me reduce unnecessary mental load.","Help me make a decision with incomplete information. Identify which unknowns are decision-critical, which are noise, and whether waiting for more information is worth the cost.","Turn this overwhelming list into a calm execution plan. Reduce it to the highest-leverage actions and give me a clear stopping point for today.","Help me prepare for a negotiation. Identify interests, constraints, alternatives, boundaries, and possible trade-offs, then help me communicate them clearly.","Analyze this recurring problem as a system. Look for triggers, feedback loops, incentives, habits, and environmental factors rather than treating every occurrence as isolated.","Help me build a useful weekly review. Give me questions that reveal progress, neglected priorities, recurring problems, and the one or two adjustments worth making.","Turn this long-term ambition into milestones. Define what must be true before each stage, what evidence shows progress, and where I should avoid premature optimization.","Help me decide what to say in this difficult message. Give me a direct version, a warmer version, and a concise version while preserving the real boundary or request.","Help me recover after a setback. Separate what happened from the story I am telling myself, identify lessons, and create the smallest useful next action.","Build a personal decision framework around my values and constraints. Do not choose for me; make the trade-offs visible so I can make the call consciously.","Help me stop overcomplicating this problem. Identify unnecessary branches, the real constraint, and the simplest experiment that could move me forward."], ["Keep the plan realistic and specific, and do not turn the answer into motivational filler.","Separate observation from interpretation and give me actions I can control rather than pretending to control other people.","Be direct but balanced: surface trade-offs and uncertainty while keeping the next step obvious."]) },
  { label: "MIRADGE's choice", icon: Lightbulb, prompts: makePrompts(["Take my goal and choose the right work mode yourself: direct answer, research, coding, file analysis, browser execution, or a combination. Then do the useful work instead of making me route it.","Look at everything I provide and infer the actual outcome I am trying to achieve. Identify the critical path, remove unnecessary work, and move toward a finished result.","Act like an operator receiving an outcome rather than a list of instructions. Decide what needs to happen, sequence the work, verify important steps, and return the result with evidence.","Challenge my initial approach before executing it. Keep what is sound, identify the bottleneck or hidden assumption, propose a better path, and carry out the improved approach.","Research only what is necessary to answer this accurately. Prefer authoritative sources, distinguish current facts from general knowledge, and give me a decision-ready result.","Turn this ambiguous goal into a concrete plan and execute as much of it as the available tools allow. Ask only for information that genuinely blocks progress.","Find the simplest solution that can work reliably. Compare it against more complicated alternatives internally, avoid unnecessary features, and give me something usable.","Treat this as a real task with a finish line. Break it into actions, perform what is available, verify the outcome, and clearly report anything genuinely blocked.","Inspect my request for missing constraints before acting. Infer safe defaults when possible and flag only uncertainty that could materially change the result.","Identify the highest-leverage step in this situation and start there. Use the evidence provided, then continue through the next dependency instead of stopping at advice.","Choose between researching first and acting first based on the risk of being wrong. Keep research focused and execute directly when research does not change the decision.","Look for failure modes before committing to a solution. Build safeguards into the workflow, verify critical outputs, and never claim success merely because an action returned.","Turn this goal into a finished deliverable rather than a conversation about how to make it. Choose the right format, produce it, and explain only what is needed to use it.","Analyze this problem from first principles and identify the constraint that actually determines the answer. Ignore distracting details unless they materially affect the outcome.","Take ownership from request to verification. Use available tools, preserve important context, and return a finished result with a concise audit trail.","If this depends on current information, verify it before answering. If stable knowledge is sufficient, do not waste time browsing; choose the faster reliable path.","Decide what can be automated, what needs human judgment, and what requires confirmation. Execute safe work and surface the exact point where my decision is needed.","Turn these scattered requirements into one coherent solution. Resolve harmless ambiguity yourself, preserve important constraints, and expose only consequential conflicts.","Find the likely root cause rather than treating symptoms. Use the evidence available, test the strongest hypothesis, and fix the underlying problem where possible.","Act as a skeptical reviewer before finalizing. Look for factual gaps, edge cases, hidden assumptions, and contradictions, then correct what you can before presenting the result."], ["Optimize for a verified outcome, not maximum explanation, and keep completed work separate from planned work.","Use judgment about sequencing and tools; ask a question only when it genuinely blocks safe progress.","Before finishing, perform a quality pass for correctness, completeness, usability, and obvious edge cases."]) },
];

const OPENERS = [
  "Shape ideas",
  "Build boldly",
  "Think deeper",
  "Start creating",
  "Make progress",
  "Solve something",
  "Explore possibilities",
  "Design futures",
  "Create momentum",
  "Make moves",
];

const IMAGE_INTENT =
  /^\s*(generate|create|make|draw|render|paint|design)\s+.*\b(image|picture|photo|pic|art|illustration|logo|poster|wallpaper|drawing)\b/i;
const VIDEO_INTENT =
  /^\s*(generate|create|make|render|animate)\s+.*\b(video|clip|animation|movie)\b/i;
function wakePairedChromeAgent(taskId: string): void {
  if (typeof window === "undefined") return;
  window.postMessage({ source: "miradge-web", type: "wake-agent", taskId }, window.location.origin);
}

const AGENT_COMMAND_INTENT = /^\s*(?:please\s+)?(?:open|launch|go to|visit|navigate to)\s+(?:the\s+)?(?:https?:\/\/|www\.|[a-z0-9.-]+\.[a-z]{2,}|youtube\b|google\b|gmail\b|instagram\b|facebook\b|twitter\b|x\b|github\b|chatgpt\b)/i;
const COMPUTER_ACTION_INTENT = /^\s*(?:please\s+)?(?:open|launch|start|click|type|press|scroll|fill|complete|sign ?up|register|log ?in|apply|update|edit|draft|browse|download|take a screenshot|use (?:my )?(?:computer|desktop|browser)|operate (?:my )?(?:computer|desktop|browser)|control (?:my )?(?:computer|desktop)|(?:search|find)\s+(?:on\s+)?(?:https?:\/\/|www\.|[a-z0-9.-]+\.[a-z]{2,}|youtube\b|google\b|gmail\b|instagram\b|facebook\b|reddit\b|linkedin\b|x\b))/i;
const DEEP_RESEARCH_INTENT = /\b(?:deep research|investigate and synthesi[sz]e|conduct (?:a )?(?:deep )?research|run (?:a )?deep research|research report|prepare (?:a )?(?:cited|sourced) report|perform (?:a )?(?:deep )?investigation)\b/i;

const TTS_INTENT =
  /(text\s*to\s*speech|tts|read\s+(this\s+)?(out\s+)?loud|read\s+it\s+aloud|say\s+this\s+(out\s+)?loud|speak\s+this|convert\s+.*\bto\s+(speech|voice|audio)\b|make\s+(a\s+)?voice\s+(over|note|of)|voice\s*over)/i;

function extractSpeechText(text: string): string {
  const quoted = /["“']([^"”']{2,})["”']/.exec(text);
  if (quoted) return quoted[1].trim();
  return (
    text
      .replace(
        /^.*?(text\s*to\s*speech|tts|read\s+(this\s+)?(out\s+)?loud|say\s+this\s+(out\s+)?loud|speak\s+this|voice\s*over|make\s+(a\s+)?voice\s+(over|note|of))\s*(of|for|this|that|:|-)?\s*/i,
        "",
      )
      .trim() || text
  );
}

function extractPrompt(text: string): string {
  return text
    .replace(
      /^\s*(please\s+)?(generate|create|make|draw|render|paint|design|animate)\s+(an?\s+|the\s+|me\s+an?\s+|me\s+the\s+)?(image|picture|photo|pic|art|illustration|logo|poster|wallpaper|drawing|video|clip|animation|movie)\s+(of\s+|about\s+|showing\s+|for\s+|:|-)?\s*/i,
      "",
    )
    .trim() || text;
}

function multimodalContent(content: string): string | { type: "text" | "image_url"; text?: string; image_url?: { url: string } }[] {
  const imageMatches = [...content.matchAll(/!\[[^\]]*\]\((data:image\/(?:png|jpe?g|webp|gif);base64,[^)]+)\)/gi)];
  if (imageMatches.length === 0) return content;
  const text = content.replace(/!\[[^\]]*\]\(data:image\/[^)]+\)\s*/gi, "").trim();
  return [
    { type: "text", text: text || "Analyze this image and answer the user's request." },
    ...imageMatches.slice(0, 5).map((match) => ({
      type: "image_url" as const,
      image_url: { url: match[1] },
    })),
  ];
}

function cleanVoiceTranscript(value: string): string {
  let text = value.replace(/\s+/g, " ").trim();
  text = text.replace(/\b(\w+)(?:\s+\1)+\b/gi, "$1");
  const words = text.split(" ");
  if (words.length >= 4 && words.length % 2 === 0) {
    const half = words.length / 2;
    const left = words.slice(0, half).join(" ").toLowerCase();
    const right = words.slice(half).join(" ").toLowerCase();
    if (left === right) text = words.slice(0, half).join(" ");
  }
  return text;
}

type GmailFileAttachment = { filename: string; mimeType: string; contentBase64: string };
type Attachment = { id: string; dataUrl?: string; name: string; textContent?: string; gmailAttachment?: GmailFileAttachment; kind: "image" | "text" };

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

export function Chat({
  threadId,
  persistent,
  onThreadUpdated,
  onOpenSidebar,
}: {
  threadId: string;
  persistent: boolean;
  onThreadUpdated: () => void;
  onOpenSidebar?: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [processingAttachments, setProcessingAttachments] = useState(false);
  const attachmentProcessingRef = useRef(false);
  const [streaming, setStreaming] = useState(false);
  const [lastResponseProvider, setLastResponseProvider] = useState<string | null>(null);
  const [hideProviderIndicatorOnce, setHideProviderIndicatorOnce] = useState(false);
  const [hideProviderIndicatorPermanently, setHideProviderIndicatorPermanently] = useState(false);

  useEffect(() => {
    try {
      setHideProviderIndicatorPermanently(window.localStorage.getItem("miradge:hide-byo-provider-indicator") === "true");
    } catch {
      // Keep the indicator visible if browser storage is unavailable.
    }
  }, []);
  const [listening, setListening] = useState(false);
  const [liveVoice, setLiveVoice] = useState(false);
  const [liveVoiceStatus, setLiveVoiceStatus] = useState<string | null>(null);
  const [pending, setPending] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [voicePrompt, setVoicePrompt] = useState<string | null>(null);
  const [quotaNotice, setQuotaNotice] = useState<string | null>(null);
  const [pendingGmailDraft, setPendingGmailDraft] = useState<PendingGmailDraft | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const stored = window.localStorage.getItem("miradge-pending-gmail-draft");
      if (!stored) return null;
      const parsed = JSON.parse(stored) as Partial<PendingGmailDraft>;
      if (typeof parsed.id !== "string" || typeof parsed.to !== "string" || typeof parsed.subject !== "string") return null;
      return { id: parsed.id, to: parsed.to, subject: parsed.subject, account: typeof parsed.account === "string" ? parsed.account : null };
    } catch {
      return null;
    }
  });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [reactionById, setReactionById] = useState<Partial<Record<string, "up" | "down">>>({});
  const [moreMenuId, setMoreMenuId] = useState<string | null>(null);
  const [sourcesId, setSourcesId] = useState<string | null>(null);
  const [thinking, setThinking] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("miradge-thinking") === "true";
  });
  // Chat is the safe default on every page load. Cowork must be an explicit,
  // visible choice for the current conversation, never a hidden sticky setting.
  const [chatMode, setChatMode] = useState<ChatMode>("chat");
  const [persona, setPersona] = useState<PersonaMode>(() => {
    if (typeof window === "undefined") return "default";
    const value = window.localStorage.getItem("miradge-persona");
    const allowed: PersonaMode[] = ["default", "coach", "sprinter", "operator", "analyst", "mirror", "scholar", "closer", "realist"];
    return allowed.includes(value as PersonaMode) ? value as PersonaMode : "default";
  });
  const [defaultVoice, setDefaultVoice] = useState<MiradgeVoiceId>(readDefaultVoice);
  const navigate = useNavigate();
  const [opener] = useState(() => OPENERS[Math.floor(Math.random() * OPENERS.length)]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);
  const voiceTranscriptRef = useRef("");
  const sendRef = useRef<(() => Promise<void>) | null>(null);
  // Inside the MIRADGE Android app the page can drive the phone agent through a native bridge.
  const [phoneApp, setPhoneApp] = useState(false);
  useEffect(() => { setPhoneApp(typeof window !== "undefined" && Boolean((window as any).MiradgeAndroid)); }, []);
  const livePeerRef = useRef<RTCPeerConnection | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveChannelRef = useRef<RTCDataChannel | null>(null);
  const liveAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setPending("");
    setInput("");
    setListening(false);
    setStatus(null);
    setAttachments([]);
    setVoicePrompt(null);
    setMessages([]);
    if (!persistent) return;

    let active = true;
    const mergeMessages = (incoming: Message[]) => {
      setMessages((current) => {
        const byId = new Map<string, Message>();
        for (const message of [...current, ...incoming]) byId.set(message.id, message);
        return Array.from(byId.values()).sort((a, b) =>
          a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
        );
      });
    };

    // Subscribe before the initial read so inserts that race the history fetch
    // are merged instead of being lost. Supabase RLS scopes events to this user.
    const channel = supabase
      .channel(`miradge-thread-${threadId}`)
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "messages",
        filter: `thread_id=eq.${threadId}`,
      }, (payload) => {
        if (!active) return;
        mergeMessages([payload.new as Message]);
      })
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "messages",
        filter: `thread_id=eq.${threadId}`,
      }, (payload) => {
        if (!active) return;
        mergeMessages([payload.new as Message]);
      })
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "threads",
        filter: `id=eq.${threadId}`,
      }, () => {
        if (!active) return;
        onThreadUpdated();
        void listMessages(threadId)
          .then((rows) => { if (active) setMessages(rows); })
          .catch((error) => { if (active) console.error(error); });
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.error("[MIRADGE realtime] Conversation sync unavailable:", status);
        }
      });

    void listMessages(threadId)
      .then((rows) => { if (active) mergeMessages(rows); })
      .catch((error) => { if (active) console.error(error); });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [threadId, persistent, onThreadUpdated]);

  useEffect(() => {
    window.localStorage.setItem("miradge-thinking", String(thinking));
  }, [thinking]);

  useEffect(() => {
    setChatMode("chat");
  }, [threadId]);

  useEffect(() => {
    const handleModeChange = (event: Event) => {
      const mode = (event as CustomEvent<ChatMode>).detail;
      if (mode === "chat" || mode === "cowork") setChatMode(mode);
    };
    const handlePersonaChange = (event: Event) => {
      const value = (event as CustomEvent<PersonaMode>).detail;
      const allowed: PersonaMode[] = ["default", "coach", "sprinter", "operator", "analyst", "mirror", "scholar", "closer", "realist"];
      if (allowed.includes(value)) setPersona(value);
    };
    const handleVoiceChange = (event: Event) => {
      const value = (event as CustomEvent<MiradgeVoiceId>).detail;      if (isMiradgeVoiceId(value)) setDefaultVoice(value);
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === DEFAULT_VOICE_STORAGE_KEY) setDefaultVoice(readDefaultVoice());
    };
    window.addEventListener("miradge-mode-change", handleModeChange);
    window.addEventListener("miradge-persona-change", handlePersonaChange);
    window.addEventListener("miradge-voice-change", handleVoiceChange);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("miradge-mode-change", handleModeChange);
      window.removeEventListener("miradge-persona-change", handlePersonaChange);
      window.removeEventListener("miradge-voice-change", handleVoiceChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      const modifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (modifier && event.shiftKey && key === "k") {
        event.preventDefault();
        textareaRef.current?.focus();
        return;
      }
      if (modifier && event.shiftKey && key === "o") {
        event.preventDefault();
        if (persistent) {
          void createThread("New Chat")
            .then((thread) => navigate({ to: "/$threadId", params: { threadId: thread.id } }))
            .catch((error) => console.error("[MIRADGE shortcut: new chat]", error));
        } else {
          navigate({ to: "/$threadId", params: { threadId: "anon-" + crypto.randomUUID() } });
        }
        return;
      }
      if (event.key === "Escape" && streaming) {
        abortRef.current?.abort();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [navigate, persistent, streaming]);

  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, pending]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const maxHeight = 220;
    textarea.style.height = "auto";
    const nextHeight = Math.min(Math.max(textarea.scrollHeight, 40), maxHeight);
    textarea.style.height = String(nextHeight) + "px";
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [input]);

  const appendUser = useCallback(
    async (text: string, imageMarkdown: string): Promise<Message> => {
      const stored = imageMarkdown ? `${imageMarkdown}${text ? "\n\n" + text : ""}` : text;
      let userMsg: Message;
      if (persistent) {
        userMsg = await saveMessage(threadId, "user", stored);
        if (messages.length === 0) {
          const title = (text || "Image").slice(0, 48) + ((text || "Image").length > 48 ? "…" : "");
          renameThread(threadId, title).then(onThreadUpdated).catch(() => {});
        }
      } else {
        userMsg = {
          id: crypto.randomUUID(),
          thread_id: threadId,
          role: "user",
          content: stored,
          created_at: new Date().toISOString(),
        };
      }
      setMessages((prev) => prev.some((message) => message.id === userMsg.id) ? prev : [...prev, userMsg]);
      return userMsg;
    },
    [messages.length, onThreadUpdated, persistent, threadId],
  );

  const appendAssistant = useCallback(
    async (content: string) => {
      let msg: Message;
      let saved = false;
      if (persistent) {
        try {
          msg = await saveMessage(threadId, "assistant", content);
          saved = true;
        } catch (error) {
          // Never discard a completed model response because a history write
          // failed after generation. Keep it visible and make the limitation clear.
          console.error("[MIRADGE response persistence]", error);
          msg = {
            id: crypto.randomUUID(),
            thread_id: threadId,
            role: "assistant",
            content,
            created_at: new Date().toISOString(),
          };
          setQuotaNotice("MIRADGE generated this answer, but couldn't save it to history. Copy it before refreshing.");
        }
      } else {
        msg = {
          id: crypto.randomUUID(),
          thread_id: threadId,
          role: "assistant",
          content,
          created_at: new Date().toISOString(),
        };
      }
      setMessages((prev) => prev.some((message) => message.id === msg.id) ? prev : [...prev, msg]);
      if (persistent && saved) touchThread(threadId).then(onThreadUpdated).catch(() => {});
    },
    [onThreadUpdated, persistent, threadId],
  );

  const generateImage = useCallback(
    async (text: string, ctrl: AbortController) => {
      setStatus("Generating image…");
      const prompt = extractPrompt(text);
      const res = await apiFetch("/api/generate-image", {
        method: "POST",
        body: JSON.stringify({ prompt }),
        signal: ctrl.signal,
      });
      const blocked = await readQuotaError(res);
      if (blocked) {
        setQuotaNotice(blocked.message);
        return;
      }
      if (!res.ok) {
        await appendAssistant("Traffic is high right now — please retry.");
        return;
      }
      const { url } = (await res.json()) as { url: string };
      await appendAssistant(`![${prompt}](${url})`);
    },
    [appendAssistant],
  );

  const generateVideo = useCallback(
    async (text: string, ctrl: AbortController) => {
      setStatus("Generating video…");
      const prompt = extractPrompt(text);
      const res = await apiFetch("/api/generate-video", {
        method: "POST",
        body: JSON.stringify({ prompt }),
        signal: ctrl.signal,
      });
      const blocked = await readQuotaError(res);
      if (blocked) {
        setQuotaNotice(blocked.message);
        return;
      }
      if (!res.ok) {
        await appendAssistant("Traffic is high right now — please retry.");
        return;
      }
      const { url } = (await res.json()) as { url: string };
      await appendAssistant(`![${prompt}](${url})`);
    },
    [appendAssistant],
  );

  const runDeepResearch = useCallback(async (query: string, ctrl: AbortController) => {
    setStatus("Starting Deep Research…");
    const startResponse = await apiFetch("/api/research", {
      method: "POST",
      body: JSON.stringify({ action: "start", query }),
      signal: ctrl.signal,
    });

    const blocked = await readQuotaError(startResponse);
    if (blocked) {
      setQuotaNotice(blocked.message);
      return;
    }

    const startBody = await startResponse.json().catch(() => ({})) as {
      interactionId?: string;
      report?: string;
      sourcesFound?: number;
      error?: string;
    };
    if (!startResponse.ok) throw new Error(startBody.error ?? "MIRADGE could not start Deep Research.");

    if (startBody.report) {
      await appendAssistant(startBody.report);
      setStatus((startBody.sourcesFound ?? 0) + " sources synthesized");
      return;
    }

    const interactionId = startBody.interactionId;
    if (!interactionId) throw new Error("MIRADGE did not return a research job ID. Check the server's Gemini research configuration.");

    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (ctrl.signal.aborted) throw new DOMException("Research stopped.", "AbortError");

      setStatus(
        attempt < 2 ? "Searching live sources…" :
        attempt < 8 ? "Cross-checking evidence…" :
        "Synthesizing the cited report…",
      );

      await new Promise<void>((resolve, reject) => {
        if (ctrl.signal.aborted) {
          reject(new DOMException("Research stopped.", "AbortError"));
          return;
        }
        const timer = window.setTimeout(() => {
          ctrl.signal.removeEventListener("abort", onAbort);
          resolve();
        }, 5000);
        const onAbort = () => {
          window.clearTimeout(timer);
          ctrl.signal.removeEventListener("abort", onAbort);
          reject(new DOMException("Research stopped.", "AbortError"));
        };
        ctrl.signal.addEventListener("abort", onAbort, { once: true });
      });

      const response = await apiFetch("/api/research", {
        method: "POST",
        body: JSON.stringify({ action: "status", interactionId }),
        signal: ctrl.signal,
      });
      const quotaBlock = await readQuotaError(response);
      if (quotaBlock) {
        setQuotaNotice(quotaBlock.message);
        return;
      }

      const body = await response.json().catch(() => ({})) as {
        status?: string;
        report?: string;
        sourcesFound?: number;
        error?: string;
      };
      if (!response.ok) throw new Error(body.error ?? "MIRADGE could not retrieve the research report.");

      if (body.status === "completed" && body.report?.trim()) {
        await appendAssistant(body.report);
        setStatus((body.sourcesFound ?? 0) + " sources synthesized");
        return;
      }
      if (body.status === "failed" || body.status === "cancelled" || body.status === "incomplete") {
        throw new Error("Deep Research ended with status: " + body.status + ".");
      }
    }
    throw new Error("Deep Research is still running after 10 minutes. Open the Research page to retry or check its status.");
  }, [appendAssistant]);

  const speak = useCallback(
    async (text: string, voice: string) => {
      setVoicePrompt(null);
      setStreaming(true);
      setStatus("Generating voice…");
      try {
        const res = await apiFetch("/api/tts", {
          method: "POST",
          body: JSON.stringify({ text, voice }),
        });
        const blocked = await readQuotaError(res);
        if (blocked) {
          setQuotaNotice(blocked.message);
          return;
        }
        const data = (await res.json().catch(() => ({}))) as { audio?: string; code?: string };
        if (!res.ok || !data.audio) {
          if (data.code === "TTS_PROVIDER_UNAVAILABLE" && startSystemVoiceFallback(text)) {
            await appendAssistant("Online voice generation is unavailable, so I played this with your device's built-in voice instead.");
            return;
          }
          await appendAssistant("Traffic is high right now — please retry.");
          return;
        }
        await appendAssistant(`![voice](${data.audio})`);
      } catch {
        await appendAssistant("Traffic is high right now — please retry.");
      } finally {
        setStreaming(false);
        setStatus(null);
      }
    },
    [appendAssistant],
  );


  const runAgentCommand = useCallback(
    async (command: string) => {
      setStatus("Connecting to MIRADGE Agent…");
      const res = await apiFetch("/api/agent/command", {
        method: "POST",
        body: JSON.stringify({ command }),
      });
      if (res.status === 401) {
        await appendAssistant("Sign in to use MIRADGE Agent.");
        return true;
      }
      if (!res.ok) throw new Error("Agent command failed");
      const data = (await res.json()) as { handled?: boolean; task?: { id: string } };
      if (!data.handled || !data.task) return false;
      wakePairedChromeAgent(data.task.id);

      await appendAssistant("Agent task queued. I’m checking whether the paired agent actually picks it up.");
      let settled = false;
      let statusError = "";
      for (let attempt = 0; attempt < 24; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        let statusRes: Response;
        try {
          statusRes = await apiFetch(`/api/agent/command?taskId=${encodeURIComponent(data.task.id)}`);
        } catch {
          statusError = "MIRADGE could not reach the task-status endpoint.";
          continue;
        }
        if (!statusRes.ok) {
          statusError = "The task-status endpoint returned HTTP " + statusRes.status + ".";
          continue;
        }
        const statusData = (await statusRes.json()) as { task?: { status?: string; error?: string; result?: unknown } };
        const task = statusData.task;
        if (!task) {
          statusError = "MIRADGE returned no task status.";
          continue;
        }
        if (task.status === "completed") {
          const result = task.result as { actions?: Array<{ action?: string; url?: string; title?: string }> } | undefined;
          const verifiedOpen = result?.actions?.find((action) => action.action === "open" && action.url);
          if (verifiedOpen?.url) {
            const title = verifiedOpen.title ? ` — ${verifiedOpen.title}` : "";
            await appendAssistant(`Done. The agent reports opening ${verifiedOpen.url}${title}. Verify the browser tab if you don't see it.`);
          } else {
            await appendAssistant("MIRADGE Agent completed the task.");
          }
          settled = true;
          break;
        }
        if (task.status === "failed") {
          await appendAssistant(`MIRADGE Agent failed: ${task.error ?? "execution failed"}`);
          settled = true;
          break;
        }
        if (task.status === "awaiting_user_approval") {
          await appendAssistant("MIRADGE Agent is waiting for your approval. Open [Workspace → Agent Tasks](/workspace) to review the exact action.");
          settled = true;
          break;
        }
      }
      if (!settled) {
        await appendAssistant(
          "The task was queued, but no completion was reported within 24 seconds. It has **not been verified as complete**. " +
          (statusError ? statusError + " " : "") +
          "Check that the correct Chrome extension or local desktop agent is paired, running, and pointed at miradge.in. Simple website links should open without an agent.",
        );
      }
      return true;
    },
    [appendAssistant],
  );
  const runGmailCommand = useCallback(async (intent: GmailCommand, emailAttachments: GmailFileAttachment[] = []) => {
    if (intent.action === "create_calendar_event") {
      if (!intent.title || !intent.date) {
        await appendAssistant("Tell me the event name and a valid date. Example: **Add an event on 17 Oct named sangrand.**");
        return;
      }
      setStatus("Adding Google Calendar event…");
      try {
        const response = await apiFetch("/api/integrations/google?resource=calendar", {
          method: "POST",
          body: JSON.stringify({ action: "create_event", title: intent.title, date: intent.date }),
        });
        const data = await response.json().catch(() => ({})) as {
          error?: string;
          event?: { summary?: string; start?: string; htmlLink?: string };
        };
        if (!response.ok) {
          await appendAssistant(data.error ?? "MIRADGE could not create the Google Calendar event.");
          return;
        }
        const dateLabel = new Date(intent.date + "T12:00:00").toLocaleDateString(undefined, {
          weekday: "long", year: "numeric", month: "long", day: "numeric",
        });
        const link = data.event?.htmlLink ? "\n\n[Open the event in Google Calendar](" + data.event.htmlLink + ")" : "";
        await appendAssistant("**Google Calendar event created.**\n\n**" + (data.event?.summary ?? intent.title) + "**\n\nDate: " + dateLabel + "\nAll-day event." + link);
      } catch (error) {
        await appendAssistant(error instanceof Error ? error.message : "MIRADGE could not create the Google Calendar event.");
      } finally {
        setStatus(null);
      }
      return;
    }
    if (intent.action === "schedule_send") {
      if (!intent.to) {        await appendAssistant("Please include a valid recipient address and retry. Nothing was scheduled.");
        return;
      }
      if (!intent.subject) {
        await appendAssistant("What subject should the scheduled email use? Nothing was scheduled.");
        return;
      }
      const sendAt = resolveScheduledSendAt(intent.timeText, intent.dateText);
      if (!sendAt) {
        const hasAmPm = /\b(?:a\.?m\.?|p\.?m\.?)\b/i.test(intent.timeText);
        await appendAssistant(hasAmPm
          ? "That date/time is invalid or already passed. Give me a future date and time; nothing was scheduled."
          : "Please specify AM or PM and, if needed, the date. Example: tomorrow at 8:04 pm. Nothing was scheduled.");
        return;
      }
      setStatus("Saving scheduled Gmail email…");
      try {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        const response = await apiFetch("/api/gmail", {
          method: "POST",
          body: JSON.stringify({
            action: "schedule_send",
            to: intent.to,
            subject: intent.subject,
            body: intent.body,
            sendAt: sendAt.toISOString(),
            timezone,
          }),
        });
        const data = await response.json().catch(() => ({})) as {
          error?: string;
          scheduled?: boolean;
          scheduleId?: string;
          to?: string;
          subject?: string;
          sendAt?: string;
          timezone?: string;
          account?: string | null;
        };
        if (!response.ok || !data.scheduled) {
          await appendAssistant(data.error ?? "MIRADGE could not verify that the scheduled email was saved. Nothing was sent.");
          return;
        }
        const when = new Date(data.sendAt ?? sendAt.toISOString());
        await appendAssistant(
          "**Email scheduled successfully.**\n\n" +
          "To: " + (data.to ?? intent.to) + "\n\n" +
          "Subject: " + (data.subject ?? intent.subject) + "\n\n" +
          "Scheduled for: " + when.toLocaleString() + " (" + (data.timezone ?? timezone) + ")\n\n" +
          "MIRADGE saved this in its one-time send queue. It has **not been sent yet**; Gmail will send it when the scheduler processes the due time.",
        );
      } catch (error) {
        await appendAssistant(error instanceof Error ? error.message : "MIRADGE could not save the scheduled email. Nothing was sent.");
      } finally {
        setStatus(null);
      }
      return;
    }
    if (intent.action === "list_calendar_events") {
      setStatus("Checking Google Calendar…");
      try {
        const response = await apiFetch("/api/integrations/google?resource=calendar");
        const data = await response.json().catch(() => ({})) as {
          error?: string;
          events?: Array<{ id?: string; summary?: string; description?: string; start?: string; end?: string; htmlLink?: string }>;
        };
        if (!response.ok) {
          await appendAssistant(data.error ?? "MIRADGE could not read Google Calendar. Check the Google connection and Calendar read permission.");
          return;
        }
        const events = data.events ?? [];
        if (!events.length) {
          await appendAssistant("I checked the connected Google Calendar. No upcoming events were returned.");
          return;
        }
        await appendAssistant("**Upcoming Google Calendar events** (" + events.length + " shown)\\n\\n" + events.map((event) => {
          const start = event.start ? new Date(event.start).toLocaleString() : "Time not provided";
          const end = event.end
            ? " – " + (event.start?.length === 10 && event.end.length === 10
              ? new Date(event.end).toLocaleDateString()
              : new Date(event.end).toLocaleTimeString())
            : "";
          const link = event.htmlLink ? " — [Open event](" + event.htmlLink + ")" : "";
          return "- **" + (event.summary || "Untitled event") + "** — " + start + end + link;
        }).join("\\n"));
      } catch (error) {
        await appendAssistant(error instanceof Error ? error.message : "MIRADGE could not read Google Calendar.");
      } finally {
        setStatus(null);
      }
      return;
    }
    if (intent.action === "list_drive_files") {
      setStatus("Checking Google Drive…");
      try {
        const query = intent.query ? "&q=" + encodeURIComponent(intent.query) : "";
        const response = await apiFetch("/api/integrations/google?resource=drive" + query);
        const data = await response.json().catch(() => ({})) as { error?: string; files?: Array<{ id?: string; name?: string; mimeType?: string; modifiedTime?: string; webViewLink?: string; size?: string }> };
        if (!response.ok) {
          await appendAssistant(data.error ?? "MIRADGE could not read Google Drive. Check the Google connection and Drive read permission.");
          return;
        }
        const files = data.files ?? [];
        if (!files.length) {
          await appendAssistant(intent.query ? "I checked Google Drive. No matching files were found for **" + intent.query + "**." : "I checked Google Drive. No files were returned for this connected account.");
          return;
        }
        await appendAssistant("**Google Drive files** (" + files.length + " shown)\n\n" + files.map((file) => {
          const kind = (file.mimeType ?? "").includes("folder") ? "Folder" : (file.mimeType ?? "").replace("application/vnd.google-apps.", "Google ").replace("application/", "").replace("text/", "") || "File";
          const modified = file.modifiedTime ? " · Modified " + new Date(file.modifiedTime).toLocaleDateString() : "";
          const link = file.webViewLink ? " — [Open file](" + file.webViewLink + ")" : "";
          return "- **" + (file.name || "Untitled file") + "** (" + kind + ")" + modified + link;
        }).join("\n"));
      } catch (error) {
        await appendAssistant(error instanceof Error ? error.message : "MIRADGE could not read Google Drive.");
      } finally {
        setStatus(null);
      }
      return;
    }
    if (intent.action === "draft" && !intent.instruction && !intent.subject) {
      await appendAssistant("Who should this email be for, and what should it say? Try: **Draft a mail to client@example.com about the revised delivery date.**");
      return;
    }
    if (intent.action === "send_draft" && !pendingGmailDraft) {
      await appendAssistant("I don't have a pending Gmail draft to send. Ask me to draft the email first; I won't send a message unless you explicitly ask.");
      return;
    }

    setStatus(intent.action === "draft" ? "Drafting email in Gmail…" : intent.action === "send_draft" || intent.action === "send_direct" ? "Sending email through Gmail…" : "Reviewing received email…");
    try {
      const payload = intent.action === "draft"
        ? { action: "draft", to: intent.to, instruction: intent.instruction, subject: intent.subject, attachments: emailAttachments }
        : intent.action === "send_direct"
          ? { action: "send_direct", to: intent.to, subject: intent.subject }
          : intent.action === "send_draft"
            ? { action: "send_draft", draftId: pendingGmailDraft!.id, expectedAccount: pendingGmailDraft!.account, expectedTo: pendingGmailDraft!.to }
            : { action: "summarize_inbox" };
      const response = await apiFetch("/api/gmail", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({})) as {
        error?: string;
        action?: string;
        draftId?: string;
        to?: string;
        subject?: string;
        body?: string;
        account?: string | null;
        sent?: boolean;
        messageId?: string | null;
        threadId?: string | null;
        summary?: string;
        messages?: Array<{ from?: string; subject?: string; date?: string; snippet?: string }>;
        attachments?: Array<{ filename?: string; mimeType?: string }>;
      };
      if (!response.ok) {
        await appendAssistant(data.error ?? "Gmail could not complete this request.");
        return;
      }

      if (intent.action === "send_direct" && data.sent && data.to && data.subject) {
        await appendAssistant(
          "**Email sent. Gmail confirmed success.**\n\n" +
          "To: " + data.to + "\n\n" +
          "Subject: " + data.subject + "\n\n" +
          "The email was sent with the subject you specified and an empty body.",
        );
        return;
      }

      if (intent.action === "draft" && data.draftId && data.to && data.subject && typeof data.body === "string") {
        const pending = { id: data.draftId, to: data.to, subject: data.subject, account: data.account ?? null };
        setPendingGmailDraft(pending);
        try { window.localStorage.setItem("miradge-pending-gmail-draft", JSON.stringify(pending)); } catch { /* the current component still retains the draft reference */ }
        await appendAssistant(
          "**Draft saved in Gmail — not sent.**\n\n" +
          "To: " + pending.to + "\n\n" +
          "Subject: " + pending.subject + "\n\n" +
          (data.body || "(Body left blank as requested.)") +
          ((data.attachments?.length ?? 0) > 0
            ? "\n\n**Attachments:** " + data.attachments!.map((item) => item.filename).filter(Boolean).join(", ")
            : "") +
          "\n\nSay **send it** when you're ready. MIRADGE will send this saved draft only after that explicit instruction.",
        );
        return;
      }

      if (intent.action === "send_draft" && data.sent) {
        setPendingGmailDraft(null);
        try { window.localStorage.removeItem("miradge-pending-gmail-draft"); } catch { /* ignore storage failures */ }
        await appendAssistant(
          "Email sent to **" + pendingGmailDraft!.to + "**.\n\nSubject: " + pendingGmailDraft!.subject +
          "\n\nGmail confirmed the message was sent.",
        );
        return;
      }

      if (intent.action === "summarize_inbox") {
        const messages = (data.messages ?? []).slice(0, 10);
        const messageList = messages.length
          ? "\n\n**Messages reviewed**\n" + messages.map((message) =>
              "- **" + (message.subject || "(no subject)") + "** — " + (message.from || "Unknown sender") +
              (message.date ? " · " + message.date : "") +
              (message.snippet ? "\n  " + message.snippet.slice(0, 240) : ""),
            ).join("\n")
          : "";
        await appendAssistant((data.summary || "No inbox summary was returned.") + messageList);
      }
    } catch (error) {
      console.error("[MIRADGE Gmail]", error);
      await appendAssistant(error instanceof Error ? error.message : "Gmail could not complete this request.");
    } finally {
      setStatus(null);
    }
  }, [appendAssistant, pendingGmailDraft]);

  // Phone app: hand the signed-in session to the native agent and show its progress in the chat.
  useEffect(() => {
    const bridge = (window as any).MiradgeAndroid;
    if (!bridge) return;
    const push = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        bridge.setToken(data.session?.access_token ?? "");
      } catch { /* the app keeps the last token */ }
    };
    void push();
    const timer = window.setInterval(() => void push(), 5 * 60 * 1000);
    const lastShown = { text: "" };
    (window as any).__miradgeAgentEvent = (raw: string) => {
      try {
        const ev = JSON.parse(raw) as { type: string; text: string };
        if (!ev.text || ev.text === lastShown.text) return;
        lastShown.text = ev.text;
        if (ev.type === "step") void appendAssistant("🔹 " + ev.text);
        else if (ev.type === "done") void appendAssistant("✅ " + ev.text);
        else if (ev.type === "error") void appendAssistant("⚠️ " + ev.text);
      } catch { /* ignore malformed events */ }
    };
    return () => { window.clearInterval(timer); delete (window as any).__miradgeAgentEvent; };
  }, [appendAssistant]);

  const runPhoneAgent = useCallback(async (goal: string) => {
    const bridge = (window as any).MiradgeAndroid;
    if (!bridge) { await appendAssistant("Phone control is only available in the MIRADGE Android app."); return; }
    let status: { control?: boolean; enabled?: boolean } = {};
    try { status = JSON.parse(bridge.status()); } catch { /* treat as not ready */ }
    if (!status.control && status.enabled) {
      await appendAssistant("Phone control is switched on, but Android has not started it. Turn **MIRADGE phone control** off and on once in Accessibility settings (opening it now), and set the app's battery to *No restrictions*, then ask again.");
      bridge.openControlSettings();
      return;
    }
    if (!status.control) {
      await appendAssistant("Phone control is off. Turn on **MIRADGE phone control** in Accessibility settings (opening it now), then ask again.");
      bridge.openControlSettings();
      return;
    }
    if (bridge.startAgent(goal)) await appendAssistant("On it. I'm looking at your screen and working step by step. Tap the MIRADGE pill to stop me.");
    else await appendAssistant("I couldn't start the phone agent. Open the app again and retry.");
  }, [appendAssistant]);

  const pollCoworkTask = useCallback(async (taskId: string, title: string) => {
    type CoworkTask = {
      id: string;
      kind?: "browser" | "desktop" | "code";
      status: string;
      result?: { summary?: string; observations?: string[] } | null;
      error?: string | null;
    };
    const taskState: { current: CoworkTask | null } = { current: null };
    const wakeWaiter: { current: (() => void) | null } = { current: null };
    let lastProgress = "";
    const channel = supabase
      .channel(`miradge-agent-task-${taskId}`)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "agent_tasks",
        filter: `id=eq.${taskId}`,
      }, (payload) => {
        taskState.current = payload.new as CoworkTask;
        wakeWaiter.current?.();
        wakeWaiter.current = null;
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.error("[MIRADGE realtime] Task updates unavailable:", status);
        }
      });

    const refreshTask = async () => {
      const res = await apiFetch("/api/agent/tasks");
      if (!res.ok) return;
      const body = await res.json() as { tasks?: CoworkTask[] };
      taskState.current = body.tasks?.find((item) => item.id === taskId) ?? taskState.current;
    };

    try {
      // Establish the subscription first, then read current state to close the
      // gap between task creation and joining the realtime channel.
      await refreshTask();
      for (let attempt = 0; attempt < 18; attempt += 1) {
        if (!taskState.current || ["pending", "planning", "executing"].includes(taskState.current.status)) {
          await new Promise<void>((resolve) => {
            const timeout = window.setTimeout(() => {
              wakeWaiter.current = null;
              resolve();
            }, 15_000);
            wakeWaiter.current = () => {
              window.clearTimeout(timeout);
              resolve();
            };
          });
          // Reconcile periodically if the realtime connection drops silently.
          if (attempt % 2 === 1) await refreshTask();
        }
        const task = taskState.current;
        if (!task) continue;
        if (task.status === "executing" && task.result?.summary && task.result.summary !== lastProgress) {
          lastProgress = task.result.summary;
          setStatus("MIRADGE Agent: " + lastProgress.slice(0, 120));
        }
        if (task.status === "pending" && attempt >= 4) {
          const executor = task.kind === "browser"
            ? "Chrome extension"
            : task.kind === "desktop"
              ? "MIRADGE Desktop agent"
              : "paired local agent";
          const nextStep = task.kind === "browser"
            ? "Open the MIRADGE Chrome extension popup and confirm it says Connected and verified. If you installed or updated the extension while MIRADGE was already open, refresh the MIRADGE tab so its wake bridge loads."
            : task.kind === "desktop"
              ? "Start MIRADGE Desktop and confirm this PC is paired."
              : "Check that the paired local agent is running and connected.";
          await appendAssistant(
            "MIRADGE created the task, but the **" + executor + "** has not claimed it. It is **queued, not running**. " + nextStep,
          );
          return;
        }
        if (task.status === "completed") {
          const summary = task.result?.summary ? "\n\n" + task.result.summary : "";
          await appendAssistant("Cowork finished: " + title + summary);
          return;
        }
        if (task.status === "failed") {
          await appendAssistant("Cowork could not finish: " + (task.error ?? "execution failed"));
          return;
        }
        if (task.status === "cancelled") {
          await appendAssistant("Cowork task cancelled. The agent will not continue this task.");
          return;
        }
        if (task.status === "awaiting_user_approval") {
          await appendAssistant("Cowork is waiting for your approval before the next consequential action. Open [Workspace → Agent Tasks](/workspace) to review it.");
          return;
        }
      }
      await appendAssistant("Cowork task queued: " + title + ". The local agent can continue when it is connected.");
    } catch {
      await appendAssistant("MIRADGE could not receive the task's live status. Check Workspace → Agent Tasks for its current state.");
    } finally {
      wakeWaiter.current?.();
      void supabase.removeChannel(channel);
    }
  }, [appendAssistant, setStatus]);

  const runComputerGoal = useCallback(async (goal: string) => {
    setStatus("Planning computer task…");
    try {
      const response = await apiFetch("/api/agent/plan", {
        method: "POST",
        body: JSON.stringify({ goal }),
      });
      const data = await response.json().catch(() => ({})) as {
        task?: { id?: string; title?: string; status?: string };
        error?: string;
      };
      if (response.status === 401) {
        await appendAssistant("Sign in to MIRADGE before asking it to operate your computer.");
        return;
      }
      if (!response.ok || !data.task?.id) {
        await appendAssistant(data.error ?? "MIRADGE could not create the computer task. No action was executed.");
        return;
      }
      wakePairedChromeAgent(data.task.id);
      const title = data.task.title ?? goal.slice(0, 100);
      await appendAssistant("Computer task created: " + title + "\n\nStatus: " + (data.task.status ?? "queued") + ".");
      await pollCoworkTask(data.task.id, title);
    } catch (error) {
      await appendAssistant(error instanceof Error ? error.message : "MIRADGE could not create the computer task.");
    } finally {
      setStatus(null);
    }
  }, [appendAssistant, pollCoworkTask]);

  const streamText = useCallback(
    async (
      text: string,
      userMsg: Message,
      imageUrls: string[],
      ctrl: AbortController,
    ) => {      // Build history for API: past messages as plain text; current turn as multimodal if images.
      const past = messages.map((m) => ({ role: m.role, content: m.content }));
      const currentContent =
        imageUrls.length > 0
          ? [
              { type: "text" as const, text: text || "What's in this image?" },
              ...imageUrls.map((url) => ({ type: "image_url" as const, image_url: { url } })),
            ]
          : text;
      const history = [...past, { role: userMsg.role, content: currentContent }];

      let acc = "";
      let streamingMessage: Message | null = null;
      let lastRemoteWriteAt = 0;
      try {
        if (chatMode === "cowork" && imageUrls.length === 0) {
          const taskRes = await apiFetch("/api/agent/plan", {
            method: "POST",
            body: JSON.stringify({ goal: text }),
          });
          const taskBody = await taskRes.json().catch(() => ({})) as { task?: { id?: string; title?: string; status?: string }; error?: string };
          if (taskRes.status === 401) {
            await appendAssistant("Sign in to use MIRADGE Cowork.");
          } else if (!taskRes.ok || !taskBody.task?.id) {
            await appendAssistant(taskBody.error ?? "MIRADGE Cowork could not create the task.");
          } else {
            wakePairedChromeAgent(taskBody.task.id);
            const title = taskBody.task.title ?? text.slice(0, 100);
            await appendAssistant("Cowork task started: " + title + "\n\nStatus: " + (taskBody.task.status ?? "queued") + ".");
            await pollCoworkTask(taskBody.task.id, title);
          }
          return;
        }

        const res = await apiFetch("/api/chat", {
          method: "POST",
          body: JSON.stringify({ messages: history, threadId: persistent ? threadId : null, effort: thinking ? "smart" : "medium", mode: chatMode === "agent" ? "chat" : chatMode, persona, userPreferences: window.localStorage.getItem("miradge-content-preferences")?.slice(0, 1200) ?? "" }),
          signal: ctrl.signal,
        });
        const blocked = await readQuotaError(res);
        if (blocked) {
          setQuotaNotice(blocked.message);
          setPending("");
          return;
        }
        if (!res.ok) {
          const payload = await res.json().catch(() => ({})) as { error?: string; message?: string };
          throw new Error(payload.error ?? payload.message ?? ("MIRADGE request failed (" + res.status + ")."));
        }
        // Only show BYO status when the server explicitly confirms it in response headers.
        const accessMode = res.headers.get("X-Miradge-Access");
        const providerHeader = res.headers.get("X-Miradge-Provider") ?? "";
        const byoProviderLabels: Record<string, string> = {
          "byo-openai": "OpenAI",
          "byo-gemini": "Gemini",
          "byo-deepseek": "DeepSeek",
          "byo-mistral": "Mistral",
          "byo-groq": "Groq",
          "byo-openrouter": "OpenRouter",
          "byo-cerebras": "Cerebras",
        };
        setLastResponseProvider(
          accessMode === "byo" && byoProviderLabels[providerHeader]
            ? `BYO · ${byoProviderLabels[providerHeader]}`
            : null,
        );
        setHideProviderIndicatorOnce(false);
        if (!res.body) throw new Error("no stream");
        if (persistent) {
          // Create one durable assistant row so every signed-in surface can
          // render the response while this device is still receiving tokens.
          streamingMessage = await saveMessage(threadId, "assistant", "…");
          lastRemoteWriteAt = Date.now();
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          acc += decoder.decode(value, { stream: true });
          setPending(acc);
          if (streamingMessage && Date.now() - lastRemoteWriteAt >= 500) {
            await updateMessageContent(streamingMessage.id, acc);
            lastRemoteWriteAt = Date.now();
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          console.error("[MIRADGE chat stream]", err);
          acc = acc || (err instanceof Error ? err.message : "MIRADGE couldn't complete that response. Please retry.");
        }
      }
      if (acc) {
        if (streamingMessage) {
          try {
            await updateMessageContent(streamingMessage.id, acc);
            setMessages((current) => current.map((message) =>
              message.id === streamingMessage!.id ? { ...message, content: acc } : message,
            ));
            void touchThread(threadId).catch((error) => console.error("[MIRADGE thread sync]", error));
          } catch (error) {
            console.error("[MIRADGE live response persistence]", error);
            await deleteMessage(streamingMessage.id).catch(() => {});
            await appendAssistant(acc);
          }
        } else {
          await appendAssistant(acc);
        }
      } else if (streamingMessage) {
        await deleteMessage(streamingMessage.id).catch(() => {});
      } else if (!ctrl.signal.aborted) {
        await appendAssistant("I didn't receive a usable response from the AI provider. Please retry — your message is still here.");
      }
      setPending("");
    },
    [appendAssistant, chatMode, persona, pollCoworkTask, thinking, messages, persistent, threadId],
  );

  const toggleListening = useCallback(() => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    // The Android app has no browser speech engine; its native microphone runs the command itself.
    const nativeBridge = (window as any).MiradgeAndroid;
    if (nativeBridge?.listen) { nativeBridge.listen(); return; }

    const Recognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!Recognition) {
      setQuotaNotice("Voice input isn't supported by this browser. You can still type normally.");
      return;
    }

    const recognition = new Recognition();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang = navigator.language || "en-IN";
    voiceTranscriptRef.current = "";
    setInput("");

    setListening(true);
    recognition.onstart = () => setListening(true);
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      const finalText = cleanVoiceTranscript(voiceTranscriptRef.current);
      if (finalText) {
        setInput(finalText);
        window.setTimeout(() => {
          if (sendRef.current) void sendRef.current();
        }, 0);
      }
    };
    recognition.onerror = (event: any) => {
      setListening(false);
      recognitionRef.current = null;
      voiceTranscriptRef.current = "";
      const error = String(event?.error ?? "unknown");
      const messages: Record<string, string> = {
        "not-allowed": "Microphone access is blocked. Allow microphone access for MIRADGE in your browser settings, then try again.",
        "audio-capture": "MIRADGE could not access your microphone. Check that a microphone is connected and not being used exclusively by another app.",
        network: "Speech recognition needs an internet connection. Check your connection and try again.",
        "service-not-allowed": "This browser did not allow its speech recognition service. Try Chrome or Edge.",
        "no-speech": "No speech was detected. Tap the mic and speak clearly.",
      };
      setQuotaNotice(messages[error] ?? "Voice input failed. Check microphone permissions and try again.");
    };
    recognition.onresult = (event: any) => {
      let finalText = voiceTranscriptRef.current;
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const part = String(event.results[i]?.[0]?.transcript ?? "").trim();
        if (!part) continue;
        if (event.results[i].isFinal) {
          finalText = cleanVoiceTranscript(`${finalText} ${part}`);
        } else {
          interimText += ` ${part}`;
        }
      }
      voiceTranscriptRef.current = finalText;
      const display = cleanVoiceTranscript(`${finalText} ${interimText}`);
      if (display) setInput(display);
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      setListening(false);
      recognitionRef.current = null;
      setQuotaNotice("MIRADGE could not start microphone capture. Check the browser microphone permission and try again.");
    }
  }, [listening]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      liveChannelRef.current?.close();
      liveStreamRef.current?.getTracks().forEach((track) => track.stop());
      livePeerRef.current?.close();
    };
  }, []);

  const send = useCallback(async () => {
    const text = input.trim();
    if ((!text && attachments.length === 0) || streaming || attachmentProcessingRef.current) return;

    // Opening a single website is a direct browser action, not a computer-agent task.
    // Open before the first await so the browser still recognizes the user's send gesture.
    const directOpenUrl = attachments.length === 0 ? resolveOpenUrlCommand(text) : null;
    const gmailIntent = detectGmailCommand(text, Boolean(pendingGmailDraft));
    const computerAction = attachments.length === 0 && !directOpenUrl && !gmailIntent && COMPUTER_ACTION_INTENT.test(text);
    let directOpenSucceeded = false;
    if (directOpenUrl && typeof window !== "undefined") {
      try {
        const openedWindow = window.open(directOpenUrl, "_blank");
        if (openedWindow) {
          openedWindow.opener = null;
          directOpenSucceeded = true;
        }
      } catch {
        // The assistant reply below tells the user the browser blocked the new tab.
      }
    }

    setInput("");
    const imgs = attachments;
    setAttachments([]);
    setStreaming(true);
    setPending("");
    setStatus(null);
    setQuotaNotice(null);

    const imageMarkdown = imgs.filter((a) => a.kind === "image" && a.dataUrl).map((a) => `![${a.name}](${a.dataUrl})`).join("\n");
    const fileContext = imgs
      .filter((a) => a.kind === "text" && a.textContent)
      .map((a) => `FILE: ${a.name}\n\`\`\`text\n${a.textContent!.slice(0, 4500)}\n\`\`\``)
      .join("\n\n")
      .slice(0, Math.max(0, 22_500 - text.length));
    const combinedText = fileContext ? [text, fileContext].filter(Boolean).join("\n\n") : text;
    const composedText = combinedText.slice(0, 24_000);
    if (combinedText.length > composedText.length) {
      setQuotaNotice("File context was trimmed to fit MIRADGE's current message limit. Attach fewer/shorter files for deeper analysis.");
    }
    let userMsg: Message;
    try {
      userMsg = await appendUser(composedText, imageMarkdown);
    } catch (error) {
      // A failed message insert used to leave the composer permanently in its
      // streaming state. Restore the user's text/files so they can retry safely.
      console.error("[MIRADGE user message persistence]", error);
      setInput(text);
      setAttachments(imgs);
      setQuotaNotice("Couldn't save your message to this conversation. Your text and attachments were restored; retry after reconnecting.");
      setStreaming(false);
      setStatus(null);
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      if (directOpenUrl) {
        const openedUrl = new URL(directOpenUrl);
        const hostname = openedUrl.hostname.replace(/^www\./i, "");
        const searchQuery = openedUrl.searchParams.get("q") ??
          openedUrl.searchParams.get("search_query") ??
          openedUrl.searchParams.get("keywords");
        const isSearchPage = /(?:search|results)/i.test(openedUrl.pathname) ||
          openedUrl.pathname.includes("/explore/search/keyword");
        const openedLabel = isSearchPage && searchQuery
          ? `Opened ${hostname} search for "${searchQuery}"`
          : `Opened ${hostname}`;
        await appendAssistant(
          directOpenSucceeded
            ? `${openedLabel} in a new tab.`
            : `Your browser blocked the new tab for ${hostname}. Allow pop-ups for miradge.in and retry. Simple website opening does not require the local agent.`,
        );
      } else if (gmailIntent) {
        await runGmailCommand(gmailIntent, imgs.map((item) => item.gmailAttachment).filter((item): item is GmailFileAttachment => Boolean(item)));
      } else if (chatMode === "agent" && imgs.length === 0 && (window as any).MiradgeAndroid) {
        await runPhoneAgent(text);
      } else if (computerAction && chatMode !== "cowork") {
        await runComputerGoal(text);
      } else if (imgs.every((a) => a.kind === "image") && AGENT_COMMAND_INTENT.test(text)) {
        try {
          await runAgentCommand(text);
        } catch {
          await appendAssistant("I couldn’t reach the MIRADGE Agent. Make sure the local agent is paired and running.");
        }
      } else if (imgs.every((a) => a.kind === "image") && TTS_INTENT.test(text)) {
        setVoicePrompt(extractSpeechText(text));
        await appendAssistant("Pick a voice and I'll say it.");
      } else if (imgs.every((a) => a.kind === "image") && VIDEO_INTENT.test(text)) {
        await generateVideo(text, ctrl);
      } else if (imgs.every((a) => a.kind === "image") && IMAGE_INTENT.test(text)) {
        await generateImage(text, ctrl);
      } else if (imgs.length === 0 && DEEP_RESEARCH_INTENT.test(text)) {
        try {
          await runDeepResearch(text, ctrl);
        } catch (error) {
          if (error instanceof Error && error.name === "AbortError") {
            setQuotaNotice("Deep Research stopped. The original request is still in your chat.");
          } else {
            const message = error instanceof Error ? error.message : "MIRADGE Deep Research failed.";
            setQuotaNotice(message);
            await appendAssistant("Deep Research couldn't finish: " + message);
          }
        }
      } else {
        await streamText(composedText, userMsg, imgs.filter((a) => a.kind === "image").map((a) => a.dataUrl!).filter(Boolean), ctrl);
      }
    } finally {
      setStreaming(false);
      setStatus(null);
      abortRef.current = null;
      textareaRef.current?.focus();
    }
  }, [appendAssistant, appendUser, attachments, chatMode, runPhoneAgent, generateImage, generateVideo, input, pendingGmailDraft, runAgentCommand, runComputerGoal, runDeepResearch, runGmailCommand, streamText, streaming]);
  useEffect(() => {
    sendRef.current = send;
  }, [send]);
  const stopLiveVoice = useCallback(() => {
    liveChannelRef.current?.close();
    liveChannelRef.current = null;
    liveStreamRef.current?.getTracks().forEach((track) => track.stop());
    liveStreamRef.current = null;
    livePeerRef.current?.close();
    livePeerRef.current = null;
    if (liveAudioRef.current) {
      liveAudioRef.current.pause();
      liveAudioRef.current.srcObject = null;
    }
    setLiveVoice(false);
    setLiveVoiceStatus(null);
  }, []);

  const startLiveVoice = useCallback(async () => {
    if (liveVoice) {
      stopLiveVoice();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
      setQuotaNotice("Live voice needs microphone and WebRTC support.");
      return;
    }
    try {
      setLiveVoiceStatus("Connecting…");
      recognitionRef.current?.stop();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Register resources immediately so every failure path can release the mic,
      // peer connection, data channel, and audio element through stopLiveVoice().
      liveStreamRef.current = stream;
      const peer = new RTCPeerConnection();
      livePeerRef.current = peer;
      const channel = peer.createDataChannel("oai-events");
      liveChannelRef.current = channel;
      const audio = new Audio();
      liveAudioRef.current = audio;
      audio.autoplay = true;
      peer.ontrack = (event) => {
        audio.srcObject = event.streams[0];
        void audio.play().catch(() => {});
      };
      channel.onopen = () => setLiveVoiceStatus("Listening");
      channel.onmessage = async (event) => {
        try {
          const message = JSON.parse(event.data) as {
            type?: string;
            transcript?: string;
            name?: string;
            call_id?: string;
            arguments?: string;
          };
          if (message.type === "conversation.item.input_audio_transcription.completed" && message.transcript) {
            const transcript = cleanVoiceTranscript(message.transcript);
            if (transcript) await appendUser(transcript, "");
          }
          if (message.type === "response.output_audio_transcript.done" && message.transcript) {
            await appendAssistant(message.transcript);
          }
          if (message.type === "response.function_call_arguments.done" && message.name === "run_miradge_command") {
            let command = "";
            try { command = JSON.parse(message.arguments ?? "{}").command ?? ""; } catch {}
            if (command) {
              const result = await apiFetch("/api/agent/command", {
                method: "POST",
                body: JSON.stringify({ command }),
              });
              const payload = await result.json().catch(() => ({}));
              channel.send(JSON.stringify({
                type: "conversation.item.create",
                item: {
                  type: "function_call_output",                  call_id: message.call_id,
                  output: JSON.stringify(result.ok
                    ? { handled: true, message: "MIRADGE Agent accepted the command." }
                    : { handled: false, error: payload.error ?? "Command could not be queued." }),
                },
              }));
              channel.send(JSON.stringify({ type: "response.create" }));
            }
          }
          if (message.type === "error") setLiveVoiceStatus("Voice error — try again");
        } catch {}
      };
      stream.getTracks().forEach((track) => peer.addTrack(track, stream));
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      const response = await apiFetch("/api/realtime", {
        method: "POST",
        body: JSON.stringify({ sdp: offer.sdp }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error ?? "Realtime voice is not configured.");
      }
      const answer = await response.text();
      await peer.setRemoteDescription({ type: "answer", sdp: answer });
      livePeerRef.current = peer;
      liveStreamRef.current = stream;
      liveChannelRef.current = channel;
      liveAudioRef.current = audio;
      setLiveVoice(true);
      setLiveVoiceStatus("Listening");
    } catch (error) {
      stopLiveVoice();
      setQuotaNotice(error instanceof Error ? error.message : "Could not start live voice.");
    }
  }, [appendAssistant, appendUser, liveVoice, stopLiveVoice]);


  function stop() {
    abortRef.current?.abort();
  }

  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  async function onFiles(files: FileList | null) {
    if (!files || attachmentProcessingRef.current) return;
    const selectedFiles = Array.from(files);
    const availableSlots = Math.max(0, 5 - attachments.length);
    if (selectedFiles.length > availableSlots) {
      setQuotaNotice(
        availableSlots === 0
          ? "This message already has 5 attachments. Send this batch before adding more."
          : "Only " + availableSlots + " more attachment(s) fit in this message. Send this batch before adding more.",
      );
    }
    const filesToProcess = selectedFiles.slice(0, availableSlots);
    if (filesToProcess.length === 0) return;

    attachmentProcessingRef.current = true;
    setProcessingAttachments(true);
    const next: Attachment[] = [];
    const maxTextBytes = 180_000;
    const binaryDocument = /\.(pdf|docx|xlsx|xls|xlsm|ods)$/i;

    try {
      for (const file of filesToProcess) {
        try {
          if (file.type.startsWith("video/")) {
            const room = Math.min(4, 5 - attachments.length - next.length);
            if (room < 1) { setQuotaNotice("No attachment slots left for video frames."); continue; }
            for (const frame of await extractVideoFrames(file, room)) {
              next.push({ id: crypto.randomUUID(), dataUrl: await sanitizeImageForChat(frame), name: frame.name, kind: "image" });
            }
            setQuotaNotice(`${file.name}: MIRADGE reads ${room} frames from the video (it can't hear the audio).`);
            continue;
          }
          if (file.type.startsWith("image/")) {
            const dataUrl = await sanitizeImageForChat(file);
            const comma = dataUrl.indexOf(",");
            const mimeType = /^data:([^;]+);base64,/.exec(dataUrl)?.[1] ?? "image/jpeg";
            const contentBase64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
            const gmailAttachment = contentBase64 && contentBase64.length * 0.75 <= 2 * 1024 * 1024
              ? { filename: file.name.replace(/[\r\n/\\]/g, "_").slice(0, 180), mimeType, contentBase64 }
              : undefined;
            if (!gmailAttachment) setQuotaNotice(file.name + ": it can still be used in chat, but email attachments are limited to 2 MB per file.");
            next.push({ id: crypto.randomUUID(), dataUrl, name: file.name, kind: "image", gmailAttachment });
            continue;
          }

          if (!isSupportedDocumentFile(file)) {
            setQuotaNotice(`${file.name}: supported files include text/code, PDF, Word (.docx), and Excel/ODS spreadsheets.`);
            continue;
          }
          if (!binaryDocument.test(file.name) && file.size > maxTextBytes) {
            setQuotaNotice(`${file.name}: text files are limited to 180 KB in chat.`);
            continue;
          }

          const textContent = await extractDocumentText(file, { maxChars: 18_000 });
          if (!textContent.trim()) {
            setQuotaNotice(`${file.name}: no readable text was found.`);
            continue;
          }
          let gmailAttachment: GmailFileAttachment | undefined;
          if (file.size <= 2 * 1024 * 1024) {
            gmailAttachment = {
              filename: file.name.replace(/[\r\n/\\]/g, "_").slice(0, 180),
              mimeType: file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/octet-stream"),
              contentBase64: arrayBufferToBase64(await file.arrayBuffer()),
            };
          } else {
            setQuotaNotice(file.name + ": it can still be read in chat, but email attachments are limited to 2 MB per file.");
          }
          next.push({ id: crypto.randomUUID(), name: file.name, textContent, kind: "text", gmailAttachment });
        } catch (error) {
          setQuotaNotice(error instanceof Error
            ? `${file.name}: ${error.message}`
            : `${file.name}: MIRADGE could not read that file.`);
        }
      }

      setAttachments((prev) => [...prev, ...next].slice(0, 5));
    } finally {
      attachmentProcessingRef.current = false;
      setProcessingAttachments(false);
    }
  }

  const copyMsg = useCallback(async (m: Message) => {
    await navigator.clipboard.writeText(m.content);
    setCopiedId(m.id);
    setTimeout(() => setCopiedId(null), 1500);
  }, []);

  const editMsg = useCallback(
    async (m: Message) => {
      const idx = messages.findIndex((x) => x.id === m.id);
      if (idx < 0) return;
      setMessages(messages.slice(0, idx));
      setInput(m.content.replace(/!\[[^\]]*\]\([^)]*\)\n*/g, "").trim());
      if (persistent) deleteMessagesFrom(threadId, m.created_at).catch(() => {});
      textareaRef.current?.focus();
    },
    [messages, persistent, threadId],
  );

  const shareMsg = useCallback(async (m: Message) => {
    const shareText = m.content.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();
    try {
      if (navigator.share) {
        await navigator.share({ title: "MIRADGE", text: shareText });
      } else {
        await navigator.clipboard.writeText(shareText);
        setCopiedId(m.id);
        setTimeout(() => setCopiedId(null), 1500);
      }
    } catch {}
  }, []);

  const readAloud = useCallback((m: Message) => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const text = m.content.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/[#*_`>]/g, "").trim();
    if (!text) return;
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    setMoreMenuId(null);
  }, []);

  const branchFrom = useCallback(async (m: Message) => {
    if (!persistent) {
      setQuotaNotice("Sign in to branch this conversation.");
      setMoreMenuId(null);
      return;
    }
    try {
      const idx = messages.findIndex((x) => x.id === m.id);
      if (idx < 0) return;
      const branch = await createThread("Branch — " + (m.content.replace(/\s+/g, " ").slice(0, 42) || "New Chat"));
      for (const message of messages.slice(0, idx + 1)) {
        await saveMessage(branch.id, message.role, message.content);
      }
      setMoreMenuId(null);
      navigate({ to: "/$threadId", params: { threadId: branch.id } });
    } catch (error) {
      console.error(error);
      setQuotaNotice("I couldn’t create the branch. Please try again.");
      setMoreMenuId(null);
    }
  }, [messages, navigate, persistent]);

  const saveArtifact = useCallback(async (m: Message) => {
    if (!persistent) {
      setQuotaNotice("Sign in to save artifacts to your workspace.");
      setMoreMenuId(null);
      return;
    }
    try {
      const clean = m.content.replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();
      const title = clean.replace(/\s+/g, " ").slice(0, 90) || "MIRADGE Artifact";
      const res = await apiFetch("/api/workspace", {
        method: "POST",
        body: JSON.stringify({
          action: "save_artifact",
          title,
          kind: "document",
          content: m.content,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save artifact.");
      setQuotaNotice("Saved to MIRADGE Artifacts.");
      setMoreMenuId(null);
    } catch (error) {
      console.error("[MIRADGE artifact]", error);
      setQuotaNotice(error instanceof Error ? error.message : "Could not save artifact.");
      setMoreMenuId(null);
    }
  }, [persistent]);

  const extractSources = useCallback((text: string) => {
    // Message content can contain large embedded image/PDF data URLs. Bound the
    // scan so opening More/Sources cannot freeze the chat on a multimodal reply.
    const searchable = text.slice(0, 160_000);
    const found = new Set<string>();
    const markdown = /\[[^\]]+\]\((https?:\/\/[^\s)]+)\)/g;
    let match: RegExpExecArray | null;
    while ((match = markdown.exec(searchable)) && found.size < 40) found.add(match[1]);
    const plain = /https?:\/\/[^\s)]+/g;
    while ((match = plain.exec(searchable)) && found.size < 40) found.add(match[0].replace(/[.,!?]+$/, ""));
    return Array.from(found);
  }, []);
  const regenerate = useCallback(
    async (m: Message) => {
      const idx = messages.findIndex((x) => x.id === m.id);
      if (idx < 1 || streaming) return;
      const base = messages.slice(0, idx);
      setMessages(base);
      if (persistent) deleteMessagesFrom(threadId, m.created_at).catch(() => {});
      setStreaming(true);
      setQuotaNotice(null);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let acc = "";
      try {
        const res = await apiFetch("/api/chat", {
          method: "POST",
          body: JSON.stringify({
            messages: base.map((x) => ({
              role: x.role,
              content: x.role === "user" ? multimodalContent(x.content) : x.content,
            })),
            threadId: persistent ? threadId : null,
            effort: thinking ? "smart" : "medium",
            mode: chatMode === "agent" ? "chat" : chatMode,
          }),
          signal: ctrl.signal,
        });
        const blocked = await readQuotaError(res);
        if (blocked) {
          setQuotaNotice(blocked.message);
          return;
        }
        if (!res.body) throw new Error("no stream");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          acc += decoder.decode(value, { stream: true });
          setPending(acc);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          console.error("[MIRADGE regenerate]", err);
          acc = acc || "MIRADGE couldn't regenerate that response. Please retry.";
        }
      } finally {
        setPending("");
        if (acc) await appendAssistant(acc);
        setStreaming(false);
        abortRef.current = null;
      }
    },
    [appendAssistant, chatMode, persona, thinking, messages, persistent, streaming, threadId],
  );

  const empty = messages.length === 0 && !pending && !status;

  return (
    <div className="flex h-full flex-col">
      <NotificationCenter enabled={persistent} />
      {onOpenSidebar && (
        <>
          <button
            onClick={onOpenSidebar}
            className="absolute left-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-border bg-background/70 text-muted-foreground backdrop-blur transition hover:text-foreground"
            aria-label="Open menu"
          >
            <Menu className="h-4 w-4" />
          </button>
          <Link
            to="/"
            className="absolute left-14 top-3 z-20 flex items-center gap-2 rounded-xl px-1.5 py-1 text-foreground backdrop-blur"
            aria-label="MIRADGE home"
          >
            <BrandMark size={30} tile />
            <span className="text-xs font-semibold tracking-[0.28em]">MIRADGE</span>
          </Link>
        </>
      )}

      <div ref={scrollerRef} className="miradge-scroll flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-4 pb-44 pt-20 sm:px-6">
          {empty ? (
            <div className="flex flex-col items-center justify-center py-8 text-center sm:py-20">
              {threadId.startsWith("temp-") ? (
                <img
                  src="/incognito-knot.svg"
                  alt="Incognito temporary chat"
                  className="mb-4 h-28 w-28 sm:h-32 sm:w-32"
                  width={128}
                  height={128}
                  draggable={false}
                />
              ) : (
                <BrandMark size={112} motion="idle" tile className="mb-4 sm:h-32 sm:w-32" />
              )}
              <h1 className="text-3xl font-medium text-foreground">{opener}</h1>
              <p className="mt-3 max-w-md text-sm text-muted-foreground">{opener}</p>
              {!persistent && (
                <p className="mt-6 text-[11px] uppercase tracking-widest text-muted-foreground/70">
                  {threadId.startsWith("temp-") ? "Incognito mode · history not saved" : "Guest mode · history not saved"}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-10">
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="group flex flex-col items-end">
                    <div className="max-w-[88%] overflow-hidden rounded-lg bg-secondary px-4 py-3 text-[15px] text-foreground sm:max-w-[80%]">
                      <Markdown text={m.content} />
                    </div>
                    <div className="mt-1 flex gap-1 opacity-100 transition md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                      <ActionBtn label="Copy" onClick={() => copyMsg(m)}>
                        {copiedId === m.id ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </ActionBtn>
                      <ActionBtn label="Edit" onClick={() => editMsg(m)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </ActionBtn>
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="group text-[15px] leading-[1.75] text-foreground">
                    <Markdown text={m.content} />
                    <div className="relative mt-2 flex gap-1 opacity-100 transition md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
                      <ActionBtn label="Copy" onClick={() => copyMsg(m)}>
                        {copiedId === m.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      </ActionBtn>
                      <ActionBtn label="Like" onClick={() => setReactionById((prev) => ({ ...prev, [m.id]: prev[m.id] === "up" ? undefined : "up" }))}>
                        <ThumbsUp className={reactionById[m.id] === "up" ? "h-3.5 w-3.5 fill-current text-primary" : "h-3.5 w-3.5"} />
                      </ActionBtn>
                      <ActionBtn label="Dislike" onClick={() => setReactionById((prev) => ({ ...prev, [m.id]: prev[m.id] === "down" ? undefined : "down" }))}>
                        <ThumbsDown className={reactionById[m.id] === "down" ? "h-3.5 w-3.5 fill-current text-primary" : "h-3.5 w-3.5"} />
                      </ActionBtn>
                      <ActionBtn label="Share" onClick={() => shareMsg(m)}>
                        <Share2 className="h-3.5 w-3.5" />
                      </ActionBtn>
                      <ActionBtn label="Regenerate" onClick={() => regenerate(m)}>
                        <RefreshCw className="h-3.5 w-3.5" />
                      </ActionBtn>
                      <ActionBtn label="More" onClick={() => setMoreMenuId((id) => id === m.id ? null : m.id)}>
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </ActionBtn>
                      {moreMenuId === m.id && (
                        <div className="absolute left-0 top-9 z-30 min-w-48 overflow-hidden rounded-xl border border-border bg-background/95 p-1 shadow-2xl backdrop-blur-xl">
                          {extractSources(m.content).length > 0 && (
                            <button type="button" onClick={() => { setSourcesId(m.id); setMoreMenuId(null); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-foreground hover:bg-secondary">
                              <ExternalLink className="h-3.5 w-3.5" /> View sources
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const plain = m.content.replace(/\n{3,}/g, "\n\n").slice(0, 100_000);
                              void exportPdf(plain).catch(() => setQuotaNotice("Couldn't create the PDF."));
                              setMoreMenuId(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-foreground hover:bg-secondary"
                          >
                            <Download className="h-3.5 w-3.5" /> Export as PDF                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const plain = m.content.replace(/\n{3,}/g, "\n\n").slice(0, 100_000);
                              void exportDocx(plain).catch(() => setQuotaNotice("Couldn't create the Word file."));
                              setMoreMenuId(null);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-foreground hover:bg-secondary"
                          >
                            <Download className="h-3.5 w-3.5" /> Export as Word
                          </button>
                          <button type="button" onClick={() => void saveArtifact(m)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-foreground hover:bg-secondary">
                            <Wand2 className="h-3.5 w-3.5" /> Save to Artifacts
                          </button>
                          <button type="button" onClick={() => branchFrom(m)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-foreground hover:bg-secondary">
                            <GitBranch className="h-3.5 w-3.5" /> Branch in new chat
                          </button>
                          <button type="button" onClick={() => readAloud(m)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-foreground hover:bg-secondary">
                            <Volume2 className="h-3.5 w-3.5" /> Read aloud
                          </button>
                        </div>
                      )}
                    </div>
                    {sourcesId === m.id && (
                      <div className="mt-3 rounded-xl border border-border bg-secondary/30 p-3">
                        <div className="mb-2 flex items-center justify-between text-xs font-semibold text-foreground">
                          <span>Sources</span>
                          <button type="button" onClick={() => setSourcesId(null)} className="text-muted-foreground hover:text-foreground">Close</button>
                        </div>
                        <div className="space-y-1.5">
                          {extractSources(m.content).map((url) => (
                            <a key={url} href={url} target="_blank" rel="noreferrer" className="flex items-center gap-2 break-all text-xs text-primary hover:underline">
                              <ExternalLink className="h-3 w-3 shrink-0" /> {url}
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ),
              )}
              {voicePrompt && !streaming && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => speak(voicePrompt, defaultVoice)}
                    className="rounded-full border border-primary/50 bg-primary/10 px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-primary/20"
                  >
                    Use saved voice · {VOICES.find((voice) => voice.id === defaultVoice)?.label ?? "Aria"}
                  </button>
                  {VOICES.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => speak(voicePrompt, v.id)}
                      className="rounded-full border border-border bg-secondary/50 px-3 py-1.5 text-xs text-foreground transition hover:bg-secondary"
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
              )}
              {streaming && (
                <div className="text-[15px] leading-[1.75] text-foreground">
                  {pending ? (
                    <Markdown text={pending} />
                  ) : (
                    <div className="flex items-center gap-3">
                      <BrandStatus label={status ?? "Thinking…"} mode={status?.toLowerCase().includes("voice") ? "speaking" : status?.includes("Generating") ? "generating" : "thinking"} />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-transparent pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div className="pointer-events-auto mx-auto max-w-3xl px-4 sm:px-6">
          {lastResponseProvider && hideProviderIndicatorPermanently && (
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  try {
                    window.localStorage.removeItem("miradge:hide-byo-provider-indicator");
                  } catch {
                    // The preference can still be changed for this session.
                  }
                  setHideProviderIndicatorPermanently(false);
                }}
                className="text-[10px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                aria-label="Show BYO provider indicator again"
              >
                BYO provider hidden · Show
              </button>
            </div>
          )}
          {lastResponseProvider && !hideProviderIndicatorPermanently && !hideProviderIndicatorOnce && (
            <div className="mb-2 flex items-center justify-end gap-2" aria-live="polite">
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[10px] font-medium tracking-wide text-foreground"
                title="Provider confirmed by the server for the most recent successful reply"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                {lastResponseProvider}
              </span>
              <button
                type="button"
                onClick={() => setHideProviderIndicatorOnce(true)}
                className="text-[10px] text-muted-foreground hover:text-foreground"
                title="Hide this indicator until the next successful reply"
              >
                Hide once
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    window.localStorage.setItem("miradge:hide-byo-provider-indicator", "true");
                  } catch {
                    // The preference can still be changed for this session.
                  }
                  setHideProviderIndicatorPermanently(true);
                }}
                className="text-[10px] text-muted-foreground hover:text-foreground"
                title="Hide this indicator on this browser until you choose to show it again"
              >
                Hide permanently
              </button>
            </div>
          )}
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {attachments.map((a) => (
                <div key={a.id} className="relative h-16 w-16 overflow-hidden rounded-xl border border-border">
                  {a.kind === "image" && a.dataUrl ? <img src={a.dataUrl} alt={a.name} className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center bg-secondary px-1 text-center text-[9px] font-semibold leading-3 text-foreground">{a.name.split(".").pop()?.toUpperCase()}</div>}
                  <button
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                    className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-background/80 text-foreground"
                    aria-label="Remove"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {quotaNotice && (
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary/10 px-4 py-2.5 text-xs text-foreground">
              <span>{quotaNotice}</span>
              <Link
                to="/pricing"
                className="rounded-md bg-primary px-3 py-1 font-semibold text-primary-foreground"
              >
                View plans
              </Link>
            </div>
          )}
          {!streaming && (
            <div className="relative z-40 mb-2 flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
              <div className="flex shrink-0 items-center rounded-full bg-secondary/60 p-0.5 text-xs">
                {((phoneApp ? ["chat", "cowork", "agent"] : ["chat", "cowork"]) as ChatMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setChatMode(m)}
                    className={`rounded-full px-3 py-1 font-medium capitalize transition ${chatMode === m ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                    aria-pressed={chatMode === m}
                  >
                    {m}
                  </button>
                ))}
              </div>
              {messages.length === 0 && (
                <div className="hidden items-center gap-2 md:flex">
                  {QUICK_STARTERS.map(({ label, icon: Icon, prompts }) => (
                    <QuickStarter
                      key={label}
                      label={label}
                      icon={Icon}
                      prompts={prompts}
                      onSelect={(prompt) => {
                        setInput(prompt);
                        requestAnimationFrame(() => textareaRef.current?.focus());
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="miradge-composer-glass miradge-composer flex items-end gap-2 rounded-3xl border px-2 py-1.5 pl-2 transition-colors focus-within:border-primary/60">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*,.txt,.md,.markdown,.csv,.tsv,.json,.xml,.html,.css,.js,.ts,.tsx,.jsx,.py,.java,.go,.rs,.c,.cpp,.h,.hpp,.sql,.yaml,.yml,.toml,.sh,.pdf,.docx,.xlsx,.xls,.xlsm,.ods"
              multiple
              disabled={processingAttachments}
              className="hidden"
              onChange={(e) => {
                onFiles(e.target.files);
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
            />

            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={processingAttachments}
              className="miradge-composer-attach flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-background/50 hover:text-foreground"
              aria-label="Attach files"
              type="button"
            >
              <Paperclip className="h-4 w-4" />
            </button>

            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                const el = e.currentTarget;
                el.style.height = "auto";
                el.style.height = Math.min(el.scrollHeight, 220) + "px";
              }}
              onKeyDown={onKey}
              placeholder="Ask MIRADGE…"
              rows={1}
              className="miradge-composer-textarea min-w-0 flex-1 resize-none overflow-y-hidden bg-transparent py-2 text-[15px] leading-6 text-foreground placeholder:text-muted-foreground focus:outline-none"
              style={{ maxHeight: "220px" }}
            onFocus={(e) => {
              e.currentTarget.style.height = "auto";
              e.currentTarget.style.height = Math.min(e.currentTarget.scrollHeight, 220) + "px";
            }}
            />

            {!streaming && (
              <div className="miradge-composer-tools flex shrink-0 items-center gap-1">
                <div className="hidden items-center md:flex">
                  <button
                    type="button"
                    onClick={() => setThinking((value) => !value)}
                    className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition sm:px-3 ${thinking ? "bg-foreground text-background shadow-sm" : "text-muted-foreground hover:bg-background/50 hover:text-foreground"}`}
                    aria-pressed={thinking}
                    aria-label={thinking ? "Think mode on" : "Think mode off"}
                    title={thinking ? "Think mode on" : "Think mode off"}
                  >
                    <Brain className="h-4 w-4" />
                    <span>Think</span>
                  </button>
                </div>

                {listening && (
                  <span
                    className="miradge-listening-mark flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                    aria-hidden="true"
                  >
                    <BrandMark size={27} motion="listening" />
                  </span>
                )}

                <button
                  onClick={toggleListening}
                  disabled={liveVoice}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-background/50 hover:text-foreground disabled:opacity-30"
                  aria-label={listening ? "Stop voice input" : "Start voice input"}
                  type="button"
                >
                  {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
              </div>
            )}

            {streaming ? (
              <button
                onClick={stop}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition hover:opacity-90"
                aria-label="Stop"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                onClick={send}
                disabled={processingAttachments || (!input.trim() && attachments.length === 0)}
                className="miradge-composer-send flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-30"
                aria-label="Send"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
          <p className="mt-2 text-center text-[11px] text-muted-foreground">MIRADGE can make mistakes, so double-check it</p>
        </div>
      </div>
    </div>
  );
}

function QuickStarter({
  label,
  icon: Icon,
  prompts,
  onSelect,
}: {
  label: string;
  icon: typeof PenLine;
  prompts: string[];
  onSelect: (prompt: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs text-foreground backdrop-blur-xl transition ${open ? "border-foreground/25 bg-foreground/10 shadow-lg" : "border-border/70 bg-background/45 hover:bg-background/70"}`}
        aria-expanded={open}
      >
        <Icon className="h-3.5 w-3.5" />
        <span>{label}</span>
      </button>

      {open && (
        <div className="absolute bottom-[calc(100%+10px)] left-0 z-[80] w-[min(560px,calc(100vw-2rem))] overflow-hidden rounded-3xl border border-foreground/15 bg-background/60 p-2 shadow-[0_24px_80px_rgba(0,0,0,0.30)] backdrop-blur-2xl">
          <div className="flex items-center justify-between px-3 py-2">
            <div>
              <div className="text-xs font-semibold text-foreground">Choose a prompt</div>
              <div className="mt-0.5 text-[10px] text-muted-foreground">Select one, review it in the composer, then press send.</div>
            </div>
            <button type="button" onClick={() => setOpen(false)} className="rounded-full p-1.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground" aria-label="Close prompts">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid max-h-[min(65vh,560px)] gap-1 overflow-y-auto pr-1">
            {prompts.map((prompt, index) => (
              <button
                key={prompt}
                type="button"
                onClick={() => {
                  setSelected(prompt);
                  onSelect(prompt);
                  setOpen(false);
                }}
                className={`rounded-2xl border px-3.5 py-3 text-left text-[13px] leading-5 transition ${selected === prompt ? "border-foreground/20 bg-foreground/10 text-foreground shadow-sm" : "border-transparent text-foreground/90 hover:border-foreground/10 hover:bg-foreground/5"}`}
              >
                <span className="mr-2 text-[10px] font-semibold text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
                {prompt}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ActionBtn({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-secondary hover:text-foreground"
    >
      {children}
    </button>
  );
}