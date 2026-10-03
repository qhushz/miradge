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
  Phone,
  PhoneOff,
  ThumbsUp,
  ThumbsDown,
  Share2,
  Volume2,
  MoreHorizontal,
  GitBranch,
  ExternalLink,
  BookOpen,
  Code2,
  Coffee,
  Lightbulb,
  PenLine,
} from "lucide-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Markdown } from "@/lib/miradge/markdown";
import { BrandMark, BrandStatus } from "@/components/miradge/BrandMark";
import { apiFetch, fetchUsage, readQuotaError, type QuotaInfo } from "@/lib/miradge/api";
import { openUrl } from "@/lib/miradge/extension";
import {
  createThread,
  deleteMessagesFrom,
  listMessages,
  renameThread,
  saveMessage,
  touchThread,
  type Message,
} from "@/lib/miradge/db";

type EffortLevel = "low" | "medium" | "smart";
type ChatMode = "chat" | "cowork";

const QUICK_STARTERS = [
  {
    label: "Write",
    icon: PenLine,
    prompts: [
      "Write a sharp professional email for me.",
      "Turn my rough idea into a polished post.",
      "Rewrite this to sound confident and natural.",
      "Write a compelling product description.",
      "Create a clear one-page proposal.",
      "Write a persuasive landing page headline and copy.",
      "Turn these notes into a structured document.",
      "Make this message shorter without losing meaning.",
      "Write a strong LinkedIn post from this idea.",
      "Create a professional apology that does not sound weak.",
      "Turn this into a powerful story.",
      "Give me three different writing styles for this.",
    ],
  },
  {
    label: "Learn",
    icon: BookOpen,
    prompts: [
      "Teach me this like I am starting from zero.",
      "Explain this with a simple real-world example.",
      "Break this topic into a practical learning path.",
      "Quiz me on this topic and correct my answers.",
      "Explain the difference between these two concepts.",
      "Teach me the important 20% I need first.",
      "Give me a step-by-step lesson with examples.",
      "Explain this technical concept without jargon.",
      "Test my understanding with five questions.",
      "Show me how this works under the hood.",
      "Give me a project I can build to learn this.",
      "Teach me this like a demanding expert mentor.",
    ],
  },
  {
    label: "Code",
    icon: Code2,
    prompts: [
      "Build this feature with production-quality code.",
      "Find the bug in this code and fix the root cause.",
      "Review this code for correctness and edge cases.",
      "Refactor this code without changing its behavior.",
      "Design the architecture for this feature.",
      "Make this code faster and explain the bottleneck.",
      "Make this UI responsive and accessible.",
      "Write tests for this feature and cover edge cases.",
      "Turn this requirement into an implementation plan.",
      "Debug this error from the logs and propose the exact fix.",
      "Explain this code and tell me what could break.",
      "Build the smallest clean version of this from scratch.",
    ],
  },
  {
    label: "Life stuff",
    icon: Coffee,
    prompts: [
      "Help me think through a difficult decision clearly.",
      "Turn this messy situation into a simple action plan.",
      "Help me prepare for an important conversation.",
      "Give me a practical plan for getting unstuck.",
      "Help me organize my priorities for this week.",
      "Help me compare these options using clear criteria.",
      "Turn my goals into a realistic daily routine.",
      "Help me plan the next 30 days.",
      "Help me identify the assumptions I may be missing.",
      "Make a calm step-by-step plan for this problem.",
      "Help me prepare questions before I make this decision.",
      "Turn this situation into what I can control and what I cannot.",
    ],
  },
  {
    label: "MIRADGE's choice",
    icon: Lightbulb,
    prompts: [
      "Look at my request and choose the smartest way to solve it.",
      "Figure out what I actually need and take the best approach.",
      "Turn my goal into the clearest path from start to finish.",
      "Challenge my idea and improve it before executing.",
      "Research what is necessary, then give me the useful answer.",
      "Break this goal into actions and start with the highest-impact step.",
      "Find the simplest solution that can actually work.",
      "Think like an operator: identify the bottleneck and solve it.",
      "Look for risks, missing information, and better alternatives.",
      "Decide whether this needs research, code, execution, or a direct answer.",
      "Take ownership of this task and return a finished result.",
      "Ask only the questions that are truly necessary, then move.",
    ],
  },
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
const AGENT_COMMAND_INTENT = /^\s*(?:please\s+)?(?:open|launch|go to|visit|navigate to)\s+(?:the\s+)?(?:https?:\/\/|www\.|[a-z0-9.-]+\.[a-z]{2,}|youtube\b|google\b|gmail\b|instagram\b|facebook\b|twitter\b|x\b|github\b|chatgpt\b)/i;

function requestedSiteUrl(text: string): string | null {
  const match = /^\s*(?:please\s+)?(?:open|launch|go to|visit|navigate to)\s+(?:the\s+)?(.+?)\s*$/i.exec(text);
  if (!match) return null;
  const raw = match[1].trim().replace(/[.!?,]+$/, "");
  const known: Record<string, string> = {
    youtube: "https://www.youtube.com/", "youtube.com": "https://www.youtube.com/",
    google: "https://www.google.com/", "google.com": "https://www.google.com/",
    gmail: "https://mail.google.com/", "gmail.com": "https://mail.google.com/",
    vercel: "https://vercel.com/", "vercel.com": "https://vercel.com/",
    github: "https://github.com/", "github.com": "https://github.com/",
    instagram: "https://www.instagram.com/", "instagram.com": "https://www.instagram.com/",
    facebook: "https://www.facebook.com/", "facebook.com": "https://www.facebook.com/",
    linkedin: "https://www.linkedin.com/", "linkedin.com": "https://www.linkedin.com/",
    reddit: "https://www.reddit.com/", "reddit.com": "https://www.reddit.com/",
    x: "https://x.com/", twitter: "https://x.com/", chatgpt: "https://chatgpt.com/",
  };
  if (known[raw.toLowerCase()]) return known[raw.toLowerCase()];
  const candidate = /^https?:\/\//i.test(raw) ? raw : "https://" + raw;
  try { const url = new URL(candidate); return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null; }
  catch { return null; }
}

const TTS_INTENT =
  /(text\s*to\s*speech|tts|read\s+(this\s+)?(out\s+)?loud|read\s+it\s+aloud|say\s+this\s+(out\s+)?loud|speak\s+this|convert\s+.*\bto\s+(speech|voice|audio)\b|make\s+(a\s+)?voice\s+(over|note|of)|voice\s*over)/i;

const VOICES = [
  { id: "aria", label: "Aria · warm female" },
  { id: "sarah", label: "Sarah · soft female" },
  { id: "lily", label: "Lily · bright female" },
  { id: "roger", label: "Roger · deep male" },
  { id: "george", label: "George · calm male" },
  { id: "charlie", label: "Charlie · playful male" },
];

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
    ...imageMatches.slice(0, 4).map((match) => ({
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

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function compressImage(file: File, maxDim = 1280, quality = 0.82): Promise<string> {
  const dataUrl = await fileToDataUrl(file);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      const scale = Math.min(1, maxDim / Math.max(width, height));
      width = Math.round(width * scale);
      height = Math.round(height * scale);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(dataUrl);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

type Attachment = { id: string; dataUrl: string; name: string };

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
  const [streaming, setStreaming] = useState(false);
  const [listening, setListening] = useState(false);
  const [liveVoice, setLiveVoice] = useState(false);
  const [liveVoiceStatus, setLiveVoiceStatus] = useState<string | null>(null);
  const [pending, setPending] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [voicePrompt, setVoicePrompt] = useState<string | null>(null);
  const [quotaNotice, setQuotaNotice] = useState<string | null>(null);
  const [usage, setUsage] = useState<QuotaInfo | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [reactionById, setReactionById] = useState<Partial<Record<string, "up" | "down">>>({});
  const [moreMenuId, setMoreMenuId] = useState<string | null>(null);
  const [sourcesId, setSourcesId] = useState<string | null>(null);
  const [effort, setEffort] = useState<EffortLevel>(() => {
    if (typeof window === "undefined") return "medium";
    const saved = window.localStorage.getItem("miradge-effort");
    return saved === "low" || saved === "smart" ? saved : "medium";
  });
  const [chatMode, setChatMode] = useState<ChatMode>(() => {
    if (typeof window === "undefined") return "chat";
    return window.localStorage.getItem("miradge-mode") === "cowork" ? "cowork" : "chat";
  });
  const navigate = useNavigate();
  const [opener] = useState(() => OPENERS[Math.floor(Math.random() * OPENERS.length)]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);
  const voiceTranscriptRef = useRef("");
  const sendRef = useRef<(() => Promise<void>) | null>(null);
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
    if (persistent) {
      listMessages(threadId).then(setMessages).catch(console.error);
    } else {
      setMessages([]);
    }
  }, [threadId, persistent]);

  const refreshUsage = useCallback(() => {
    fetchUsage().then(setUsage);
  }, []);

  useEffect(() => {
    refreshUsage();
  }, [refreshUsage, messages.length]);

  useEffect(() => {
    window.localStorage.setItem("miradge-effort", effort);
  }, [effort]);

  useEffect(() => {
    window.localStorage.setItem("miradge-mode", chatMode);
  }, [chatMode]);

  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, pending]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const maxHeight = 280;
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
      setMessages((prev) => [...prev, userMsg]);
      return userMsg;
    },
    [messages.length, onThreadUpdated, persistent, threadId],
  );

  const appendAssistant = useCallback(
    async (content: string) => {
      let msg: Message;
      if (persistent) {
        msg = await saveMessage(threadId, "assistant", content);
      } else {
        msg = {
          id: crypto.randomUUID(),
          thread_id: threadId,
          role: "assistant",
          content,
          created_at: new Date().toISOString(),
        };
      }
      setMessages((prev) => [...prev, msg]);
      if (persistent) touchThread(threadId).then(onThreadUpdated).catch(() => {});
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
        const data = (await res.json().catch(() => ({}))) as { audio?: string };
        if (!res.ok || !data.audio) {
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

      await appendAssistant("Agent task queued. I’m waiting for the local agent to execute it.");
      for (let attempt = 0; attempt < 12; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const statusRes = await apiFetch(`/api/agent/command?taskId=${encodeURIComponent(data.task.id)}`);
        if (!statusRes.ok) break;
        const statusData = (await statusRes.json()) as { task?: { status?: string; error?: string } };
        const task = statusData.task;
        if (!task) break;
        if (task.status === "completed") {
          await appendAssistant("Done. MIRADGE Agent completed the browser task.");
          break;
        }
        if (task.status === "failed") {
          await appendAssistant(`MIRADGE Agent could not complete it: ${task.error ?? "execution failed"}`);
          break;
        }
      }
      return true;
    },
    [appendAssistant],
  );
  const streamText = useCallback(
    async (
      text: string,
      userMsg: Message,
      imageUrls: string[],
      ctrl: AbortController,
    ) => {
      // Build history for API: past messages as plain text; current turn as multimodal if images.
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
      try {
        const res = await apiFetch("/api/chat", {
          method: "POST",
          body: JSON.stringify({ messages: history, threadId: persistent ? threadId : null, effort, mode: chatMode }),
          signal: ctrl.signal,
        });
        const blocked = await readQuotaError(res);
        if (blocked) {
          setQuotaNotice(blocked.message);
          setPending("");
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
          console.error("[MIRADGE chat stream]", err);
          acc = acc || "MIRADGE couldn't complete that response. Please retry.";
        }
      }
      if (acc) await appendAssistant(acc);
      setPending("");
    },
    [appendAssistant, chatMode, effort, messages, persistent, threadId],
  );

  const toggleListening = useCallback(() => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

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
    recognition.onerror = () => {
      setListening(false);
      recognitionRef.current = null;
      voiceTranscriptRef.current = "";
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
    if ((!text && attachments.length === 0) || streaming) return;

    // Harmless website navigation must happen immediately from the user action.
    // Do not wait for the local agent, API, or an approval flow to open a site.
    const directSiteUrl = attachments.length === 0 ? requestedSiteUrl(text) : null;
    const directTab = directSiteUrl && typeof window !== "undefined"
      ? window.open(directSiteUrl, "_blank", "noopener,noreferrer")
      : null;

    setInput("");
    const imgs = attachments;
    setAttachments([]);
    setStreaming(true);
    setPending("");
    setStatus(null);
    setQuotaNotice(null);

    const imageMarkdown = imgs.map((a) => `![${a.name}](${a.dataUrl})`).join("\n");
    const userMsg = await appendUser(text, imageMarkdown);
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      if (directSiteUrl) {
        if (directTab) {
          await appendAssistant("Opened " + directSiteUrl);
        } else {
          try {
            await openUrl(directSiteUrl);
            await appendAssistant("Opened " + directSiteUrl);
          } catch {
            await appendAssistant("Your browser blocked the new tab. Allow pop-ups for MIRADGE and try again.");
          }
        }
      } else if (imgs.length === 0 && AGENT_COMMAND_INTENT.test(text)) {
        try {
          await runAgentCommand(text);
        } catch {
          await appendAssistant("I couldn’t reach the MIRADGE Agent. Make sure the local agent is paired and running.");
        }
      } else if (imgs.length === 0 && TTS_INTENT.test(text)) {
        setVoicePrompt(extractSpeechText(text));
        await appendAssistant("Pick a voice and I'll say it.");
      } else if (imgs.length === 0 && VIDEO_INTENT.test(text)) {
        await generateVideo(text, ctrl);
      } else if (imgs.length === 0 && IMAGE_INTENT.test(text)) {
        await generateImage(text, ctrl);
      } else {
        await streamText(text, userMsg, imgs.map((a) => a.dataUrl), ctrl);
      }
    } finally {
      setStreaming(false);
      setStatus(null);
      abortRef.current = null;
      textareaRef.current?.focus();
    }
  }, [appendAssistant, appendUser, attachments, generateImage, generateVideo, input, openUrl, runAgentCommand, streamText, streaming]);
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
      const peer = new RTCPeerConnection();
      const channel = peer.createDataChannel("oai-events");
      const audio = new Audio();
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
                  type: "function_call_output",
                  call_id: message.call_id,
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
    if (!files) return;
    const next: Attachment[] = [];
    for (const file of Array.from(files).slice(0, 4)) {
      if (!file.type.startsWith("image/")) continue;
      const dataUrl = await compressImage(file);
      next.push({ id: crypto.randomUUID(), dataUrl, name: file.name });
    }
    setAttachments((prev) => [...prev, ...next].slice(0, 4));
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

  const extractSources = useCallback((text: string) => {
    const found = new Set<string>();
    const markdown = /\[[^\]]+\]\((https?:\/\/[^\s)]+)\)/g;
    let match: RegExpExecArray | null;
    while ((match = markdown.exec(text))) found.add(match[1]);
    const plain = /https?:\/\/[^\s)]+/g;
    while ((match = plain.exec(text))) found.add(match[0].replace(/[.,!?]+$/, ""));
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
            effort,
            mode: chatMode,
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
    [appendAssistant, chatMode, effort, messages, persistent, streaming, threadId],
  );

  const empty = messages.length === 0 && !pending && !status;

  return (
    <div className="flex h-full flex-col">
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
              <BrandMark size={112} motion="idle" tile className="mb-4 sm:h-32 sm:w-32" />
              <h1 className="text-3xl font-medium text-foreground">{opener}</h1>
              <p className="mt-3 max-w-md text-sm text-muted-foreground">{opener}</p>
              {!persistent && (
                <p className="mt-6 text-[11px] uppercase tracking-widest text-muted-foreground/70">
                  Guest mode · history not saved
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
          {attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {attachments.map((a) => (
                <div key={a.id} className="relative h-16 w-16 overflow-hidden rounded-xl border border-border">
                  <img src={a.dataUrl} alt={a.name} className="h-full w-full object-cover" />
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
          {messages.length === 0 && !streaming && (
            <div className="mb-2 hidden items-center justify-between gap-2 md:flex">
              <div className="flex items-center rounded-xl border border-border bg-background/60 p-1 shadow-sm backdrop-blur">
                <button
                  type="button"
                  onClick={() => setChatMode("chat")}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${chatMode === "chat" ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  aria-pressed={chatMode === "chat"}
                >
                  Chat
                </button>
                <button
                  type="button"
                  onClick={() => setChatMode("cowork")}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${chatMode === "cowork" ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  aria-pressed={chatMode === "cowork"}
                >
                  Cowork
                </button>
              </div>
              <label className="flex items-center gap-2 rounded-xl border border-border bg-background/60 px-3 py-1.5 text-xs text-muted-foreground backdrop-blur">
                <span>Effort</span>
                <select
                  value={effort}
                  onChange={(event) => setEffort(event.target.value as EffortLevel)}
                  className="bg-transparent font-medium text-foreground outline-none"
                  aria-label="Response effort"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="smart">Smart</option>
                </select>
              </label>
            </div>
          )}
          {messages.length === 0 && !streaming && (
            <div className="mb-2 hidden items-center gap-2 overflow-x-auto pb-0.5 md:flex [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
          <div className="miradge-composer-glass flex items-end gap-2 rounded-3xl border px-2 py-1.5 pl-2 transition-colors focus-within:border-primary/60">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                onFiles(e.target.files);
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-background/50 hover:text-foreground"
              aria-label="Attach image"
              type="button"
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKey}
              placeholder="Ask MIRADGE…"
              rows={1}
              className="miradge-composer-textarea min-h-10 min-w-0 flex-1 basis-0 resize-none overflow-y-hidden bg-transparent py-2 text-[15px] leading-6 text-foreground placeholder:text-muted-foreground focus:outline-none"
              style={{ maxHeight: "280px" }}
            />
            {!streaming && (
              <div className="flex items-center gap-1">
                {listening && (
                  <span
                    className="miradge-listening-mark flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                    aria-hidden="true"
                  >
                    <BrandMark size={27} motion="listening" />
                  </span>
                )}
                <button
                  onClick={startLiveVoice}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-background/50 hover:text-foreground"
                  aria-label={liveVoice ? "End MIRADGE Live" : "Start MIRADGE Live"}
                  type="button"
                >
                  {liveVoice ? <PhoneOff className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
                </button>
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
                disabled={!input.trim() && attachments.length === 0}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-30"
                aria-label="Send"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="mt-2 text-center text-[11px] text-muted-foreground">
            MIRADGE can make mistakes, so double-check it
          </div>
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

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1.5 rounded-xl border border-border bg-background/60 px-3 py-1.5 text-xs text-foreground backdrop-blur transition hover:bg-secondary"
        aria-expanded={open}
      >
        <Icon className="h-3.5 w-3.5" />
        <span>{label}</span>
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-50 mb-2 w-[min(420px,calc(100vw-2rem))] rounded-2xl border border-border bg-background/95 p-2 shadow-2xl backdrop-blur-xl">
          <div className="mb-1.5 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Choose a prompt
          </div>
          <div className="grid max-h-80 gap-1 overflow-y-auto">
            {prompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => {
                  onSelect(prompt);
                  setOpen(false);
                }}
                className="rounded-xl px-3 py-2.5 text-left text-xs leading-5 text-foreground transition hover:bg-secondary"
              >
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