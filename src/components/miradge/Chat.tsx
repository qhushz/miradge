import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Square, Flame } from "lucide-react";
import { Markdown } from "@/lib/miradge/markdown";
import {
  listMessages,
  renameThread,
  saveMessage,
  touchThread,
  type Message,
} from "@/lib/miradge/db";

const OPENERS = [
  "What excuse will you kill today?",
  "Name the empire. Then name the first move.",
  "Tell me the blind spot you've been dodging.",
  "What did you fail to execute yesterday?",
];

export function Chat({
  threadId,
  onThreadUpdated,
}: {
  threadId: string;
  onThreadUpdated: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [pending, setPending] = useState("");
  const [opener] = useState(() => OPENERS[Math.floor(Math.random() * OPENERS.length)]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    listMessages(threadId).then(setMessages).catch(console.error);
    setPending("");
    setInput("");
    textareaRef.current?.focus();
  }, [threadId]);

  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, pending]);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || streaming) return;
    setInput("");
    setStreaming(true);
    setPending("");

    const userMsg = await saveMessage(threadId, "user", text);
    setMessages((prev) => [...prev, userMsg]);

    // Auto-title thread from first user message
    if (messages.length === 0) {
      const title = text.slice(0, 48) + (text.length > 48 ? "…" : "");
      renameThread(threadId, title).then(onThreadUpdated).catch(() => {});
    }

    const history = [...messages, userMsg].map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const ctrl = new AbortController();
    abortRef.current = ctrl;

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
        acc = acc || `The line went dead. Try again.\n\n> Fragility is a choice.`;
      }
    } finally {
      if (acc) {
        const assistantMsg = await saveMessage(threadId, "assistant", acc);
        setMessages((prev) => [...prev, assistantMsg]);
      }
      setPending("");
      setStreaming(false);
      abortRef.current = null;
      touchThread(threadId).then(onThreadUpdated).catch(() => {});
      textareaRef.current?.focus();
    }
  }, [input, streaming, messages, threadId, onThreadUpdated]);

  function stop() {
    abortRef.current?.abort();
  }

  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  const empty = messages.length === 0 && !pending;

  return (
    <div className="flex h-screen flex-col">
      <div ref={scrollerRef} className="miradge-scroll flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-6 pb-40 pt-16">
          {empty ? (
            <div className="flex flex-col items-center justify-center py-24 text-center">
              <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/15 miradge-glow">
                <Flame className="h-8 w-8 text-primary" />
              </div>
              <h1 className="text-4xl font-bold tracking-tight text-foreground">
                Speak. I'm listening.
              </h1>
              <p className="mt-3 max-w-md text-sm text-muted-foreground">
                {opener}
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[80%] rounded-3xl rounded-br-md bg-primary px-5 py-3 text-[15px] text-primary-foreground shadow-lg">
                      {m.content}
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="text-[15px] leading-relaxed text-foreground">
                    <Markdown text={m.content} />
                  </div>
                ),
              )}
              {streaming && (
                <div className="text-[15px] leading-relaxed text-foreground">
                  {pending ? (
                    <Markdown text={pending} />
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <span className="miradge-dot h-2 w-2 rounded-full bg-primary" style={{ animationDelay: "0ms" }} />
                      <span className="miradge-dot h-2 w-2 rounded-full bg-primary" style={{ animationDelay: "150ms" }} />
                      <span className="miradge-dot h-2 w-2 rounded-full bg-primary" style={{ animationDelay: "300ms" }} />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background/90 to-transparent pb-6 pt-16">
        <div className="pointer-events-auto mx-auto max-w-3xl px-6">
          <div className="flex items-end gap-2 rounded-3xl border border-border bg-[oklch(0.22_0.035_260_/_0.85)] p-2 pl-5 shadow-2xl backdrop-blur-md miradge-glow">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKey}
              placeholder="Speak to MIRADGE…"
              rows={1}
              className="flex-1 resize-none bg-transparent py-2.5 text-[15px] text-foreground placeholder:text-muted-foreground focus:outline-none"
              style={{ maxHeight: "200px" }}
            />
            {streaming ? (
              <button
                onClick={stop}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground transition hover:bg-secondary/70"
                aria-label="Stop"
              >
                <Square className="h-4 w-4 fill-current" />
              </button>
            ) : (
              <button
                onClick={send}
                disabled={!input.trim()}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
                aria-label="Send"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
          <div className="mt-2 text-center text-[11px] text-muted-foreground">
            MIRADGE speaks with the voice that built empires. No apologies.
          </div>
        </div>
      </div>
    </div>
  );
}
