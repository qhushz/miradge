import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { ArrowUp, Code2, Copy, Check, Download, GitBranch, Save, Square, TerminalSquare } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { apiFetch } from "@/lib/miradge/api";
import { Markdown } from "@/lib/miradge/markdown";
import { BrandMark } from "@/components/miradge/BrandMark";

export const Route = createFileRoute("/code")({
  ssr: false,
  component: CodeWorkspace,
});

function CodeWorkspace() {
  const [task, setTask] = useState("");
  const [result, setResult] = useState("");
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [mode, setMode] = useState("build");
  const [language, setLanguage] = useState("auto-detect");
  const [taskStatus, setTaskStatus] = useState("");
  const [saved, setSaved] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  async function run() {
    const value = task.trim();
    if (!value || working) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setWorking(true);
    setResult("");
    setSaved(false);
    setTaskStatus("Connecting to MIRADGE's coding model…");

    try {
      const response = await apiFetch("/api/code", {
        method: "POST",
        body: JSON.stringify({ task: value, mode, language }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const raw = await response.text();
        let message = raw || "MIRADGE CODE request failed.";
        try {
          const parsed = JSON.parse(raw) as { error?: string; message?: string };
          message = parsed.error ?? parsed.message ?? message;
        } catch {
          // The endpoint may return a plain-text quota/provider error.
        }
        setTaskStatus("Request failed.");
        setResult(message);
        return;
      }

      if (!response.body) throw new Error("MIRADGE CODE returned no response stream.");
      const provider = response.headers.get("X-Miradge-Provider");
      setTaskStatus("Generating " + (language === "auto-detect" ? "code" : language) + "…");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let accumulated = "";
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          accumulated += decoder.decode(value, { stream: true });
          if (accumulated) setResult(accumulated);
        }
        accumulated += decoder.decode();
      } finally {
        reader.releaseLock();
      }

      if (!accumulated.trim()) {
        throw new Error("The model returned an empty answer. Check the configured model keys and retry.");
      }
      setResult(accumulated);
      setTaskStatus("Completed" + (provider && provider !== "unavailable" ? " · " + provider : "") + ". No repository files were edited and no tests were executed.");
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        setTaskStatus("Stopped.");
      } else {
        const message = error instanceof Error ? error.message : "MIRADGE CODE couldn't complete the request.";
        setTaskStatus("Request failed.");
        setResult((previous) => previous ? previous + "\n\n" + message : message);
      }
    } finally {
      setWorking(false);
      abortRef.current = null;
    }
  }

  async function copyResult() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setTaskStatus("Clipboard access was blocked by the browser. Select the output and copy it manually.");
    }
  }

  async function saveAsArtifact() {
    if (!result.trim()) return;
    setTaskStatus("Saving to Artifacts…");
    try {
      const response = await apiFetch("/api/workspace", {
        method: "POST",
        body: JSON.stringify({
          action: "save_artifact",
          title: "Code · " + (task.trim().slice(0, 72) || "MIRADGE CODE result"),
          kind: "code",
          content: result,
        }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not save this code result. Sign in and retry.");
      setSaved(true);
      setTaskStatus("Saved to Workspace → Artifacts.");
    } catch (error) {
      setTaskStatus(error instanceof Error ? error.message : "Could not save this result.");
    }
  }

  function exportMarkdown() {
    if (!result.trim()) return;
    const baseName = (task.trim().slice(0, 48) || "miradge-code")
      .replace(/[^a-z0-9-_]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "miradge-code";
    const blob = new Blob([result], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = baseName + ".md";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function stop() {
    abortRef.current?.abort();
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border px-5 py-4">
        <Link to="/" className="flex items-center gap-3">
          <BrandMark size={34} tile />
          <div>
            <div className="text-sm font-bold tracking-[0.22em]">MIRADGE CODE</div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Software workspace</div>
          </div>
        </Link>
        <Link to="/" className="text-xs text-muted-foreground hover:text-foreground">Back to Chat</Link>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-8">
        <div className="grid gap-5 lg:grid-cols-[1.1fr_.9fr]">
          <section className="rounded-2xl border border-border bg-card p-5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Code2 className="h-4 w-4 text-primary" /> Coding task
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Ask MIRADGE to design, debug, refactor, review, or explain code.
            </p>
            <textarea
              value={task}
              onChange={(e) => setTask(e.target.value)}
              onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") void run(); }}
              placeholder="Fix the authentication flow and explain the changes…"
              className="mt-5 min-h-56 w-full resize-y rounded-xl border border-border bg-background/60 p-4 text-sm leading-6 text-foreground outline-none focus:border-primary/60"
            />
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground">Ctrl/Cmd + Enter to run</span>
              <button
                type="button"
                onClick={() => void run()}
                disabled={!task.trim() || working}
                className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-40"
              >
                <ArrowUp className="h-3.5 w-3.5" />
                {working ? "Working…" : "Run"}
              </button>
              {taskStatus === "awaiting_user_approval" && (
                <button
                  type="button"
                  onClick={() => void approve()}
                  className="mt-3 w-full rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  Approve execution
                </button>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <TerminalSquare className="h-4 w-4 text-primary" /> Agent workspace
              </div>
              <button type="button" onClick={() => void copyResult()} className="text-muted-foreground hover:text-foreground" aria-label="Copy result">
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
            <div className="mt-4 min-h-80 rounded-xl border border-border bg-background/70 p-4">
              {working ? (
                <div className="space-y-3 text-xs text-muted-foreground">
                  <div>→ Understanding task</div>
                  <div>→ Planning implementation</div>
                  <div>→ Creating unified agent task</div>
                  <div>→ Waiting for MIRADGE Local Agent</div>
                  {taskStatus && <div>→ Status: {taskStatus}</div>}
                </div>
              ) : result ? (

                <div className="space-y-4">
                  <div className="miradge-prose text-sm"><Markdown text={result} /></div>
                  {observations.length > 0 && (
                    <details className="rounded-xl border border-border bg-background/50 p-3">
                      <summary className="cursor-pointer text-xs font-semibold text-foreground">Live agent evidence</summary>
                      <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap text-[11px] leading-5 text-muted-foreground">{observations.slice(-8).join("\n\n---\n\n")}</pre>
                    </details>
                  )}
                </div>
              
              ) : (
                <div className="flex h-72 flex-col items-center justify-center text-center text-xs text-muted-foreground">
                  <Code2 className="mb-3 h-8 w-8 opacity-40" />
                  <div>Code work will appear here.</div>
                  <div className="mt-1 max-w-xs">One agent engine now handles planning and execution. Connect MIRADGE Local Agent to run repository, terminal, browser, and desktop actions.</div>
                </div>
              )}
            </div>
          </section>
        </div>

        <section className="mt-5 grid gap-3 sm:grid-cols-3">
          {[
            ["Workspace", "Inspect and modify the repository connected to the local agent.", GitBranch],
            ["Terminal", "Run commands, tests, linters, and builds.", TerminalSquare],
            ["Verify & Review", "Run checks and inspect the resulting diff before shipping.", ExternalLink],
          ].map(([title, description, Icon]) => (
            <div key={String(title)} className="rounded-2xl border border-border bg-card/60 p-4">
              <Icon className="h-4 w-4 text-primary" />
              <div className="mt-3 text-sm font-semibold">{title}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{description}</div>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
