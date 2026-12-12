import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Download, FileCode2, History, Rocket, Square, X } from "lucide-react";
import { apiFetch } from "@/lib/miradge/api";
import { BrandMark } from "@/components/miradge/BrandMark";
import {
  buildPreviewHtml, createZip, parseSiteOutput, publishToGitHubPages, serializeProject, slugifyRepo, type Files,
} from "@/lib/miradge/studio-project";

export const Route = createFileRoute("/studio")({
  ssr: false,
  component: Studio,
});

type Msg = { role: "user" | "assistant"; text: string };
type Version = { at: number; label: string; files: Files };

const STORE = "miradge-studio-v1";
const IDEAS = ["A landing page for my coaching business", "A portfolio with a dark theme", "A restaurant menu page with order button", "A simple to-do app"];

function load(): { files: Files; msgs: Msg[]; versions: Version[] } {
  try {
    const raw = window.localStorage.getItem(STORE);
    if (raw) return JSON.parse(raw);
  } catch { /* storage unavailable */ }
  return { files: {}, msgs: [], versions: [] };
}

function Studio() {
  const [files, setFiles] = useState<Files>({});
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [input, setInput] = useState("");
  const [working, setWorking] = useState(false);
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [active, setActive] = useState("index.html");
  const [modal, setModal] = useState<"history" | "publish" | null>(null);
  const [token, setToken] = useState("");
  const [repo, setRepo] = useState("my-miradge-site");
  const [pubState, setPubState] = useState<{ kind: "idle" | "busy" | "ok" | "error"; text: string; url?: string }>({ kind: "idle", text: "" });
  const abortRef = useRef<AbortController | null>(null);
  const chatEnd = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const s = load();
    setFiles(s.files ?? {});
    setMsgs(s.msgs ?? []);
    setVersions(s.versions ?? []);
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem(STORE, JSON.stringify({ files, msgs: msgs.slice(-40), versions: versions.slice(0, 15) })); } catch { /* ignore */ }
  }, [files, msgs, versions]);

  useEffect(() => { chatEnd.current?.scrollIntoView({ block: "end" }); }, [msgs, working]);

  const names = Object.keys(files);
  const preview = useMemo(() => (names.length ? buildPreviewHtml(files, files["index.html"] !== undefined ? "index.html" : names.find((n) => n.endsWith(".html")) ?? names[0]) : ""), [files, names.length]);

  async function send(text = input) {
    const task = text.trim();
    if (!task || working) return;
    setInput("");
    setMsgs((m) => [...m, { role: "user", text: task }, { role: "assistant", text: "" }]);
    setWorking(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const fail = (message: string) => setMsgs((m) => [...m.slice(0, -1), { role: "assistant", text: message }]);
    try {
      const res = await apiFetch("/api/code", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({ task, mode: "site", language: "HTML, CSS and JavaScript", source: serializeProject(files) }),
      });
      if (!res.ok) {
        const raw = await res.text();
        let message = raw || "The request failed.";
        try { const j = JSON.parse(raw) as { error?: string; message?: string }; message = j.error ?? j.message ?? message; } catch { /* plain text */ }
        return fail(message);
      }
      if (!res.body) return fail("The AI returned nothing. Please try again.");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let out = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        out += decoder.decode(value, { stream: true });
        const names = Object.keys(parseSiteOutput(out).files);
        setMsgs((m) => [...m.slice(0, -1), { role: "assistant", text: names.length ? `Writing ${names.join(", ")}…` : "Thinking…" }]);
      }
      const parsed = parseSiteOutput(out);
      if (!Object.keys(parsed.files).length) return fail(out.trim() ? out.trim().slice(0, 600) : "I couldn't produce files for that. Try describing the page you want.");
      if (names.length) setVersions((v) => [{ at: Date.now(), label: task.slice(0, 60), files }, ...v].slice(0, 15));
      const next = { ...files, ...parsed.files };
      setFiles(next);
      if (!next[active]) setActive(next["index.html"] !== undefined ? "index.html" : Object.keys(next)[0]);
      setTab("preview");
      setMsgs((m) => [...m.slice(0, -1), { role: "assistant", text: parsed.note || `Updated ${Object.keys(parsed.files).join(", ")}.` }]);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") fail("Stopped.");
      else fail("Couldn't reach MIRADGE. Check your connection and try again.");
    } finally {
      setWorking(false);
      abortRef.current = null;
    }
  }

  function download() {
    if (!names.length) return;
    const blob = new Blob([createZip(files) as BlobPart], { type: "application/zip" });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = "my-miradge-site.zip";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
  }

  async function publish() {
    if (pubState.kind === "busy") return;
    setPubState({ kind: "busy", text: "Publishing…" });
    try {
      const r = await publishToGitHubPages(token, repo, files);
      setToken("");
      setPubState({ kind: "ok", text: "Published. GitHub can take a minute or two to show the site for the first time.", url: r.siteUrl });
    } catch (e) {
      setPubState({ kind: "error", text: e instanceof Error ? e.message : "Publishing failed." });
    }
  }

  function restore(v: Version) {
    setVersions((list) => [{ at: Date.now(), label: "Before restoring an older version", files }, ...list].slice(0, 15));
    setFiles(v.files);
    setModal(null);
  }

  function newProject() {
    if (names.length && !window.confirm("Start a new project? Your current one stays in History.")) return;
    if (names.length) setVersions((v) => [{ at: Date.now(), label: "Before starting a new project", files }, ...v].slice(0, 15));
    setFiles({});
    setMsgs([]);
  }

  const btn = "inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted-foreground transition hover:bg-secondary hover:text-foreground disabled:opacity-40";

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <Link to="/" className="flex items-center gap-2"><BrandMark size={24} tile /><span className="text-sm font-semibold">Studio</span></Link>
        <div className="flex items-center gap-1.5">
          <button type="button" className={btn} onClick={() => setModal("history")}><History className="h-3.5 w-3.5" /> <span className="hidden sm:inline">History</span></button>
          <button type="button" className={btn} onClick={download} disabled={!names.length}><Download className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Download ZIP</span></button>
          <button type="button" className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-40" onClick={() => { setPubState({ kind: "idle", text: "" }); setModal("publish"); }} disabled={!names.length}><Rocket className="h-3.5 w-3.5" /> Publish</button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(320px,400px)_1fr]">
        <section className="flex min-h-0 flex-col border-b border-border md:border-b-0 md:border-r">
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {msgs.length === 0 && (
              <div className="pt-6">
                <h1 className="text-lg font-semibold">What do you want to build?</h1>
                <p className="mt-1 text-sm text-muted-foreground">Describe a site. Then keep asking for changes — MIRADGE edits what exists instead of starting over.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {IDEAS.map((i) => <button key={i} type="button" onClick={() => void send(i)} className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground">{i}</button>)}
                </div>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={m.role === "user" ? "ml-8 rounded-2xl bg-secondary px-3.5 py-2.5 text-sm" : "mr-4 whitespace-pre-wrap text-sm leading-6 text-foreground/90"}>{m.text || "…"}</div>
            ))}
            <div ref={chatEnd} />
          </div>
          <div className="border-t border-border p-3">
            <div className="flex items-end gap-2 rounded-2xl border border-border bg-card px-3 py-2">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
                rows={1}
                placeholder={names.length ? "Ask for a change…" : "Describe your site…"}
                aria-label="Studio message"
                className="max-h-32 min-h-[28px] flex-1 resize-none bg-transparent py-1 text-sm outline-none"
              />
              {working ? (
                <button type="button" onClick={() => abortRef.current?.abort()} aria-label="Stop" className="rounded-full bg-secondary p-2"><Square className="h-4 w-4" /></button>
              ) : (
                <button type="button" onClick={() => void send()} disabled={!input.trim()} aria-label="Send" className="rounded-full bg-primary p-2 text-primary-foreground disabled:opacity-40"><ArrowUp className="h-4 w-4" /></button>
              )}
            </div>
            {names.length > 0 && <button type="button" onClick={newProject} className="mt-2 text-[11px] text-muted-foreground hover:text-foreground">Start a new project</button>}
          </div>
        </section>

        <section className="flex min-h-[320px] min-w-0 flex-col">
          <div className="flex items-center gap-1 border-b border-border px-3 py-2 text-xs">
            {(["preview", "code"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setTab(t)} className={`rounded-full px-3 py-1 capitalize ${tab === t ? "bg-secondary font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{t}</button>
            ))}
          </div>
          {tab === "preview" ? (
            names.length ? (
              <iframe title="Site preview" sandbox="allow-scripts allow-forms allow-modals" srcDoc={preview} className="min-h-0 flex-1 bg-white" />
            ) : (
              <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-muted-foreground">Your live preview appears here.</div>
            )
          ) : (
            <div className="flex min-h-0 flex-1">
              <ul className="w-44 shrink-0 space-y-0.5 overflow-y-auto border-r border-border p-2 text-xs">
                {names.map((n) => (
                  <li key={n}><button type="button" onClick={() => setActive(n)} className={`flex w-full items-center gap-1.5 truncate rounded-md px-2 py-1.5 text-left ${active === n ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"}`}><FileCode2 className="h-3.5 w-3.5 shrink-0" />{n}</button></li>
                ))}
              </ul>
              <pre className="min-w-0 flex-1 overflow-auto p-4 text-xs leading-5"><code>{files[active] ?? "Pick a file."}</code></pre>
            </div>
          )}
        </section>
      </div>

      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setModal(null)}>
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-semibold">{modal === "history" ? "Version history" : "Publish to GitHub Pages"}</h2>
              <button type="button" onClick={() => setModal(null)} aria-label="Close"><X className="h-4 w-4" /></button>
            </div>
            {modal === "history" ? (
              versions.length === 0 ? <p className="text-sm text-muted-foreground">Versions appear here after your first change.</p> : (
                <ul className="max-h-80 space-y-2 overflow-y-auto">
                  {versions.map((v) => (
                    <li key={v.at} className="flex items-center justify-between gap-3 text-xs">
                      <span className="min-w-0 truncate">{new Date(v.at).toLocaleString()} · {v.label}</span>
                      <button type="button" onClick={() => restore(v)} className={btn}>Restore</button>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <div className="space-y-3 text-sm">
                <p className="text-xs leading-5 text-muted-foreground">Your site goes live at <b>username.github.io/repo-name</b>. Create a token at GitHub → Settings → Developer settings → Personal access tokens, with permission for repositories (Contents, Administration and Pages: read and write), and paste it below. It is used once in your browser and never stored or sent to MIRADGE.</p>
                <input value={repo} onChange={(e) => setRepo(slugifyRepo(e.target.value))} aria-label="Repository name" className="w-full rounded-lg border border-border bg-background px-3 py-2 outline-none" />
                <input value={token} onChange={(e) => setToken(e.target.value)} type="password" autoComplete="off" placeholder="GitHub token" aria-label="GitHub token" className="w-full rounded-lg border border-border bg-background px-3 py-2 outline-none" />
                <button type="button" onClick={() => void publish()} disabled={!token.trim() || !repo.trim() || pubState.kind === "busy"} className="w-full rounded-lg bg-primary py-2 font-semibold text-primary-foreground disabled:opacity-40">{pubState.kind === "busy" ? "Publishing…" : "Publish"}</button>
                {pubState.text && (
                  <p className={`text-xs ${pubState.kind === "error" ? "text-destructive" : "text-muted-foreground"}`}>
                    {pubState.text} {pubState.url && <a href={pubState.url} target="_blank" rel="noreferrer" className="font-medium text-primary underline">{pubState.url}</a>}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
