import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowUp, Code2, Copy, Check, ExternalLink, GitBranch, TerminalSquare } from "lucide-react";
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
  const [taskId, setTaskId] = useState("");
  const [taskStatus, setTaskStatus] = useState("");
  const [taskResult, setTaskResult] = useState("");
  const [observations, setObservations] = useState<string[]>([]);

  async function run() {
    const value = task.trim();
    if (!value || working) return;
    setWorking(true);
    setResult("");
    try {
      const res = await apiFetch("/api/agent/plan", {
        method: "POST",
        body: JSON.stringify({ goal: value }),
      });
      if (!res.ok) {
        setResult((await res.text()) || "MIRADGE Agent could not create the task.");
        return;
      }
      const data = await res.json() as { task?: { id: string; status: string; title: string } };
      if (!data.task?.id) throw new Error("No task returned");
      setTaskId(data.task.id);
      setTaskStatus(data.task.status);
      setResult(`Task created: ${data.task.title}\n\nStatus: ${data.task.status}`);
    } catch {
      setResult("MIRADGE CODE could not reach the coding engine. Try again.");
    } finally {
      setWorking(false);
    }
  }

  useEffect(() => {
    if (!taskId) return;
    let active = true;
    const poll = async () => {
      try {
        const res = await apiFetch("/api/agent/tasks");
        if (!res.ok) return;
        const data = await res.json() as { tasks?: Array<{ id: string; status: string; result?: { summary?: string; observations?: string[]; pendingActions?: unknown[] } | null; error?: string | null }> };
        const current = data.tasks?.find((item) => item.id === taskId);
        if (!current || !active) return;
        setTaskStatus(current.status);
        if (current.status === "completed") {
          setTaskResult(JSON.stringify(current.result ?? {}, null, 2));
          setObservations(current.result?.observations ?? []);
          setResult(`Task completed.\n\n${JSON.stringify(current.result ?? {}, null, 2)}`);
        } else if (current.status === "failed") {
          setResult(`Task failed.\n\n${current.error ?? "Unknown agent error"}`);
        } else if (current.status === "executing") {
          setObservations(current.result?.observations ?? []);
          setResult(
            current.result?.summary
              ? `MIRADGE CODE is working.\\n\\n${current.result.summary}`
              : "MIRADGE CODE is inspecting the workspace and executing the next verified step.",
          );
        } else if (current.status === "awaiting_user_approval") {
          const pending = current.result?.pendingActions?.length
            ? `\\n\\nPending action:\\n${JSON.stringify(current.result.pendingActions, null, 2)}`
            : "";
          setResult(
            `MIRADGE CODE paused for your approval before a consequential workspace action.${pending}`,
          );
        }
      } catch {
        // Keep the current task state; the local agent may be offline.
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [taskId]);

  async function approve() {
    if (!taskId || taskStatus !== "awaiting_user_approval") return;
    const res = await apiFetch("/api/agent/tasks", {
      method: "PATCH",
      body: JSON.stringify({ taskId, status: "pending" }),
    });
    if (res.ok) {
      setTaskStatus("pending");
      setResult("Approved. Waiting for MIRADGE Local Agent to execute the task.");
    }
  }

  async function copyResult() {
    if (!result) return;
    await navigator.clipboard.writeText(result);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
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
