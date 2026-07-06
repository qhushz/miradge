import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Square } from "lucide-react";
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
  "What excuse will you kill today?",
  "Name the empire. Then name the first move.",
  "Tell me the blind spot you've been dodging.",
  "What did you fail to execute yesterday?",
];

export function Chat({
  threadId,
  persistent,
  onThreadUpdated,
}: {
  threadId: string;
  persistent: boolean;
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
    setPending("");
    setInput("");
    if (persistent) {
      listMessages(threadId).then(setMessages).catch(console.error);
    } else {
      setMessages([]);
    }
    textareaRef.current?.focus();
  }, [threadId, persistent]);

  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, pending]);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || streaming) return;
    setInput("");
    setStreaming(true);
    setPending("");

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

    const history = [...messages, userMsg].map((m) => ({ role: m.role, content: m.content }));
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
        let assistantMsg: Message;
        if (persistent) {
          assistantMsg = await saveMessage(threadId, "assistant", acc);
        } else {
          assistantMsg = {
            id: crypto.randomUUID(),
            thread_id: threadId,
            role: "assistant",
            content: acc,
            created_at: new Date().toISOString(),
          };
        }
        setMessages((prev) => [...prev, assistantMsg]);
      }
      setPending("");
      setStreaming(false);
      abortRef.current = null;
      if (persistent) touchThread(threadId).then(onThreadUpdated).catch(() => {});
      textareaRef.current?.focus();
    }
  }, [input, streaming, messages, threadId, onThreadUpdated, persistent]);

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
    <div className="flex h-full flex-col">
      <div ref={scrollerRef} className="miradge-scroll flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-6 pb-44 pt-20">
          {empty ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <img
                src={logoAsset.url}
                alt="MIRADGE"
                className="mb-6 h-16 w-16 rounded-2xl object-cover ring-1 ring-border miradge-glow"
              />
              <h1 className="text-3xl font-semibold tracking-tight text-foreground">
                Speak. I'm listening.
              </h1>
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

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background/95 to-transparent pb-6 pt-16">
        <div className="pointer-events-auto mx-auto max-w-3xl px-6">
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
          <div className="mt-2 text-center text-[11px] text-muted-foreground">
            MIRADGE speaks with the voice that built empires. No apologies.
          </div>
        </div>
      </div>
    </div>
  );
}
