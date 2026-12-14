import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Download, Square, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/miradge/api";
import { BrandMark } from "@/components/miradge/BrandMark";
import { Shell, type Fs } from "@/lib/miradge/sandbox-shell";
import { createBrowserRunner } from "@/lib/miradge/sandbox-runner";
import { describeSandbox, parseSandboxPlan } from "@/lib/miradge/sandbox-agent";
import { createZip } from "@/lib/miradge/studio-project";

export const Route = createFileRoute("/sandbox")({
  ssr: false,
  component: SandboxPage,
});

type Line = { kind: "cmd" | "out" | "ai" | "err"; text: string };
const STORE = "miradge-sandbox-v1";
const STARTER: Fs = { "/home/user/hello.py": "name = 'MIRADGE'\nprint(f'Hello from {name}!')\n" };
const IDEAS = ["Write a Python script that prints the first 20 prime numbers and run it", "Create a CSV of 10 fake students with marks, then compute the average with Python", "Make a small text-adventure in Python and run a sample game"];

function SandboxPage() {
  const runner = useMemo(() => createBrowserRunner(), []);
  const shellRef = useRef<Shell | null>(null);
  const [fs, setFs] = useState<Fs>({});
  const [cwd, setCwd] = useState("/home/user");
  const [lines, setLines] = useState<Line[]>([{ kind: "ai", text: "MIRADGE Sandbox: a private Linux-style terminal that runs inside your browser. Type help, or ask MIRADGE below to do something for you." }]);
  const [cmd, setCmd] = useState("");
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const history = useRef<string[]>([]);
  const hIndex = useRef(-1);
  const abortRef = useRef<AbortController | null>(null);
  const stopRef = useRef(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    let initial: Fs = STARTER;
    try { const raw = window.localStorage.getItem(STORE); if (raw) { const saved = JSON.parse(raw) as Fs; if (saved && Object.keys(saved).length) initial = saved; } } catch { /* storage unavailable */ }
    shellRef.current = new Shell(initial, runner);
    setFs(shellRef.current.fs);
    loaded.current = true;
    return () => runner.reset();
  }, [runner]);

  useEffect(() => { if (!loaded.current) return; try { window.localStorage.setItem(STORE, JSON.stringify(fs)); } catch { /* ignore */ } }, [fs]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [lines]);

  const sync = () => { const s = shellRef.current; if (s) { setFs({ ...s.fs }); setCwd(s.cwd); } };
  const add = (...l: Line[]) => setLines((prev) => [...prev, ...l].slice(-400));

  async function runCommand(text: string, quiet = false): Promise<string> {
    const s = shellRef.current;
    if (!s) return "";
    if (!quiet) add({ kind: "cmd", text: `${s.cwd.replace("/home/user", "~")} $ ${text}` });
    let out: string;
    try { out = await s.exec(text); } catch (e) { out = e instanceof Error ? e.message : "Command failed."; }
    sync();
    if (out === "\u0000clear") { setLines([]); return ""; }
    if (out) add({ kind: /not found|No such|Error|Traceback|Timed out|couldn't/i.test(out) ? "err" : "out", text: out });
    return out;
  }

  async function submitCommand() {
    const text = cmd.trim();
    if (!text || busy) return;
    history.current.unshift(text); hIndex.current = -1;
    setCmd("");
    setBusy(true);
    try { await runCommand(text); } finally { setBusy(false); }
  }

  async function askMiradge(text = ask) {
    const goal = text.trim();
    if (!goal || busy) return;
    setAsk("");
    setBusy(true);
    stopRef.current = false;
    add({ kind: "cmd", text: `ask › ${goal}` });
    let feedback = "";
    try {
      for (let round = 0; round < 4 && !stopRef.current; round++) {
        const controller = new AbortController();
        abortRef.current = controller;
        const res = await apiFetch("/api/code", {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({
            mode: "sandbox",
            language: "Python and shell",
            task: goal + (feedback ? `\n\nCOMMAND OUTPUT FROM YOUR LAST STEP (round ${round}):\n${feedback.slice(-4000)}\nIf this shows an error, fix it and run again. If the goal is done and verified, reply with === DONE ===.` : ""),
            source: describeSandbox(shellRef.current?.fs ?? {}),
          }),
        });
        if (!res.ok) {
          const raw = await res.text();
          let m = raw || "Request failed.";
          try { const j = JSON.parse(raw) as { error?: string; message?: string }; m = j.error ?? j.message ?? m; } catch { /* plain text */ }
          add({ kind: "err", text: m });
          return;
        }
        const plan = parseSandboxPlan(await res.text());
        const s = shellRef.current!;
        for (const [path, body] of Object.entries(plan.files)) {
          s.fs["/home/user/" + path] = body;
          add({ kind: "out", text: `wrote ${path}` });
        }
        sync();
        if (plan.done) { add({ kind: "ai", text: plan.note || "Done." }); return; }
        if (plan.note) add({ kind: "ai", text: plan.note });
        feedback = "";
        for (const c of plan.commands) {
          if (stopRef.current) break;
          const out = await runCommand(c);
          feedback += `$ ${c}\n${out}\n`;
        }
        if (!plan.commands.length) return;
      }
      if (!stopRef.current) add({ kind: "ai", text: "I stopped after 4 steps. Ask me to continue if it isn't finished." });
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) add({ kind: "err", text: "Couldn't reach MIRADGE. Check your connection and try again." });
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }

  function stop() { stopRef.current = true; abortRef.current?.abort(); runner.reset(); setBusy(false); add({ kind: "err", text: "Stopped." }); }

  function openFile(path: string) { setOpen(path); setDraft(fs[path] ?? ""); }
  function saveFile() {
    const s = shellRef.current;
    if (!s || !open) return;
    s.fs[open] = draft;
    sync();
  }
  function download() {
    const files: Record<string, string> = {};
    for (const [p, c] of Object.entries(fs)) if (!p.endsWith("/")) files[p.replace(/^\//, "")] = c;
    const blob = new Blob([createZip(files) as BlobPart], { type: "application/zip" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "miradge-sandbox.zip";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  }
  function wipe() {
    if (!window.confirm("Delete everything in the sandbox?")) return;
    shellRef.current = new Shell(STARTER, runner);
    runner.reset();
    sync();
    setOpen(null);
  }

  const files = Object.keys(fs).filter((p) => !p.endsWith("/")).sort();
  const btn = "inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted-foreground transition hover:bg-secondary hover:text-foreground disabled:opacity-40";

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <Link to="/" className="flex items-center gap-2"><BrandMark size={24} tile /><span className="text-sm font-semibold">Sandbox</span></Link>
        <div className="flex gap-1.5">
          <button type="button" className={btn} onClick={download}><Download className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Download ZIP</span></button>
          <button type="button" className={btn} onClick={wipe}><Trash2 className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Reset</span></button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 md:grid-cols-[240px_1fr]">
        <aside className="flex min-h-[140px] flex-col border-b border-border md:border-b-0 md:border-r">
          <div className="px-3 pt-3 text-[11px] uppercase tracking-wide text-muted-foreground">Files</div>
          <ul className="max-h-48 space-y-0.5 overflow-y-auto p-2 text-xs md:max-h-none md:flex-1">
            {files.length === 0 && <li className="px-2 py-1.5 text-muted-foreground">No files yet.</li>}
            {files.map((p) => (
              <li key={p}><button type="button" onClick={() => openFile(p)} className={`w-full truncate rounded-md px-2 py-1.5 text-left ${open === p ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{p.replace("/home/user/", "")}</button></li>
            ))}
          </ul>
          {open && (
            <div className="border-t border-border p-2">
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Edit file" spellCheck={false} className="h-40 w-full resize-none rounded-md border border-border bg-background p-2 font-mono text-[11px] outline-none" />
              <div className="mt-1.5 flex gap-1.5"><button type="button" className={btn} onClick={saveFile}>Save</button><button type="button" className={btn} onClick={() => setOpen(null)}>Close</button></div>
            </div>
          )}
        </aside>

        <section className="flex min-h-0 min-w-0 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto bg-black/40 p-3 font-mono text-[12px] leading-5">
            {lines.map((l, i) => (
              <pre key={i} className={`whitespace-pre-wrap break-words ${l.kind === "cmd" ? "text-primary" : l.kind === "err" ? "text-red-400" : l.kind === "ai" ? "font-sans text-[13px] text-foreground" : "text-foreground/85"}`}>{l.text}</pre>
            ))}
            {lines.length <= 1 && (
              <div className="mt-3 flex flex-wrap gap-2 font-sans">
                {IDEAS.map((i) => <button key={i} type="button" onClick={() => void askMiradge(i)} className="rounded-full border border-border px-3 py-1.5 text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground">{i}</button>)}
              </div>
            )}
            <div ref={endRef} />
          </div>

          <div className="space-y-2 border-t border-border p-3">
            <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 font-mono text-xs">
              <span className="shrink-0 text-primary">{cwd.replace("/home/user", "~")} $</span>
              <input
                value={cmd}
                onChange={(e) => setCmd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitCommand();
                  if (e.key === "ArrowUp") { e.preventDefault(); hIndex.current = Math.min(hIndex.current + 1, history.current.length - 1); setCmd(history.current[hIndex.current] ?? ""); }
                  if (e.key === "ArrowDown") { e.preventDefault(); hIndex.current = Math.max(hIndex.current - 1, -1); setCmd(history.current[hIndex.current] ?? ""); }
                }}
                aria-label="Terminal command"
                placeholder="type a command, e.g. python hello.py"
                autoCapitalize="off" autoComplete="off" spellCheck={false}
                className="min-w-0 flex-1 bg-transparent outline-none"
              />
            </div>
            <div className="flex items-end gap-2 rounded-2xl border border-border bg-card px-3 py-2">
              <textarea
                value={ask}
                onChange={(e) => setAsk(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void askMiradge(); } }}
                rows={1}
                aria-label="Ask MIRADGE"
                placeholder="Ask MIRADGE to do something in the sandbox…"
                className="max-h-28 min-h-[28px] flex-1 resize-none bg-transparent py-1 text-sm outline-none"
              />
              {busy ? (
                <button type="button" onClick={stop} aria-label="Stop" className="rounded-full bg-secondary p-2"><Square className="h-4 w-4" /></button>
              ) : (
                <button type="button" onClick={() => void askMiradge()} disabled={!ask.trim()} aria-label="Send" className="rounded-full bg-primary p-2 text-primary-foreground disabled:opacity-40"><ArrowUp className="h-4 w-4" /></button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">Runs entirely in your browser: nothing touches your computer, code has no internet access, and it costs nothing to run.</p>
          </div>
        </section>
      </div>
    </div>
  );
}
