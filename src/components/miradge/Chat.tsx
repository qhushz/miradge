import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Square, Menu, ImageIcon, Video } from "lucide-react";
import { Markdown } from "@/lib/miradge/markdown";
import logoAsset from "@/assets/miradge-logo.asset.json";
import {
  listMessages,
  renameThread,
  saveMessage,
  touchThread,
  type Message,
} from "@/lib/miradge/db";

const OPENERS = [
  "What's on your mind?",
  "Where do you want to start?",
  "Tell me what you're working on.",
  "What are you thinking about today?",
];

const IMAGE_INTENT =
  /^\s*(generate|create|make|draw|render|paint|design)\s+.*\b(image|picture|photo|pic|art|illustration|logo|poster|wallpaper|drawing)\b/i;
const VIDEO_INTENT =
  /^\s*(generate|create|make|render|animate)\s+.*\b(video|clip|animation|movie)\b/i;

function extractPrompt(text: string): string {
  // strip leading command words to get to the real subject
  return text
    .replace(
      /^\s*(please\s+)?(generate|create|make|draw|render|paint|design|animate)\s+(an?\s+|the\s+|me\s+an?\s+|me\s+the\s+)?(image|picture|photo|pic|art|illustration|logo|poster|wallpaper|drawing|video|clip|animation|movie)\s+(of\s+|about\s+|showing\s+|for\s+|:|-)?\s*/i,
      "",
    )
    .trim() || text;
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
  const [streaming, setStreaming] = useState(false);
  const [pending, setPending] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [opener] = useState(() => OPENERS[Math.floor(Math.random() * OPENERS.length)]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setPending("");
    setInput("");
    setStatus(null);
    if (persistent) {
      listMessages(threadId).then(setMessages).catch(console.error);
    } else {
      setMessages([]);
    }
  }, [threadId, persistent]);

  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, pending]);

  const appendUser = useCallback(
    async (text: string): Promise<Message> => {
      let userMsg: Message;
      if (persistent) {
        userMsg = await saveMessage(threadId, "user", text);
        if (messages.length === 0) {
          const title = text.slice(0, 48) + (text.length > 48 ? "…" : "");
          renameThread(threadId, title).then(onThreadUpdated).catch(() => {});
        }
      } else {
        userMsg = {
          id: crypto.randomUUID(),
          thread_id: threadId,
          role: "user",
          content: text,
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
      const res = await fetch("/api/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        await appendAssistant("The image generator failed. Try again in a moment.");
        return;
      }
      const { url } = (await res.json()) as { url: string };
      await appendAssistant(`![${prompt}](${url})`);
    },
    [appendAssistant],
  );

  const generateVideo = useCallback(
    async (text: string, ctrl: AbortController) => {
      setStatus("Generating video… this can take a couple of minutes.");
      const prompt = extractPrompt(text);
      const res = await fetch("/api/generate-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: "unknown" }));
        await appendAssistant(`The video generator didn't come through: ${error ?? "failed"}.`);
        return;
      }
      const { url } = (await res.json()) as { url: string };
      await appendAssistant(`![${prompt}](${url})`);
    },
    [appendAssistant],
  );

  const streamText = useCallback(
    async (text: string, userMsg: Message, ctrl: AbortController) => {
      const history = [...messages, userMsg].map((m) => ({ role: m.role, content: m.content }));
      let acc = "";
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: history }),
          signal: ctrl.signal,
        });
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
          acc = acc || `The line went dead. Try again.`;
        }
      }
      if (acc) await appendAssistant(acc);
      setPending("");
    },
    [appendAssistant, messages],
  );

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || streaming) return;
    setInput("");
    setStreaming(true);
    setPending("");
    setStatus(null);

    const userMsg = await appendUser(text);
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      if (VIDEO_INTENT.test(text)) {
        await generateVideo(text, ctrl);
      } else if (IMAGE_INTENT.test(text)) {
        await generateImage(text, ctrl);
      } else {
        await streamText(text, userMsg, ctrl);
      }
    } finally {
      setStreaming(false);
      setStatus(null);
      abortRef.current = null;
      textareaRef.current?.focus();
    }
  }, [appendUser, generateImage, generateVideo, input, streamText, streaming]);

  function stop() {
    abortRef.current?.abort();
  }

  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  const empty = messages.length === 0 && !pending && !status;

  return (
    <div className="flex h-full flex-col">
      {onOpenSidebar && (
        <button
          onClick={onOpenSidebar}
          className="absolute left-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-border bg-background/70 text-muted-foreground backdrop-blur transition hover:text-foreground md:hidden"
          aria-label="Open menu"
        >
          <Menu className="h-4 w-4" />
        </button>
      )}
      <div ref={scrollerRef} className="miradge-scroll flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-4 pb-44 pt-20 sm:px-6">
          {empty ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <img
                src={logoAsset.url}
                alt="MIRADGE"
                className="mb-6 h-16 w-16 rounded-2xl object-cover ring-1 ring-border miradge-glow"
              />
              <h1 className="text-3xl font-normal tracking-tight text-foreground">Hello.</h1>
              <p className="mt-3 max-w-md text-sm text-muted-foreground">{opener}</p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-[11px] text-muted-foreground/70">
                <span className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1">
                  <ImageIcon className="h-3 w-3" /> try: “generate an image of a lion at dusk”
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1">
                  <Video className="h-3 w-3" /> try: “generate a video of waves on a beach”
                </span>
              </div>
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
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-3xl rounded-br-md bg-secondary/70 px-5 py-3 text-[15px] text-foreground">
                      {m.content}
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="text-[15px] leading-[1.75] text-foreground">
                    <Markdown text={m.content} />
                  </div>
                ),
              )}
              {streaming && (
                <div className="text-[15px] leading-[1.75] text-foreground">
                  {pending ? (
                    <Markdown text={pending} />
                  ) : (
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-1.5">
                        <span className="miradge-dot h-2 w-2 rounded-full bg-primary" style={{ animationDelay: "0ms" }} />
                        <span className="miradge-dot h-2 w-2 rounded-full bg-primary" style={{ animationDelay: "150ms" }} />
                        <span className="miradge-dot h-2 w-2 rounded-full bg-primary" style={{ animationDelay: "300ms" }} />
                      </div>
                      {status && <span className="text-xs text-muted-foreground">{status}</span>}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background/95 to-transparent pb-6 pt-16">
        <div className="pointer-events-auto mx-auto max-w-3xl px-4 sm:px-6">
          <div className="flex items-end gap-2 rounded-full border border-border bg-secondary/60 px-2 py-1.5 pl-5 shadow-xl backdrop-blur-md focus-within:border-primary/60">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKey}
              placeholder="Speak to MIRADGE…"
              rows={1}
              className="flex-1 resize-none bg-transparent py-2 text-[15px] text-foreground placeholder:text-muted-foreground focus:outline-none"
              style={{ maxHeight: "200px" }}
            />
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
                disabled={!input.trim()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-30"
                aria-label="Send"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="mt-2 text-center text-xs text-muted-foreground/60">
            MIRADGE can make mistakes, so double-check it
          </div>
        </div>
      </div>
    </div>
  );
}
