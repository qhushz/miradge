import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { ArrowUp, Code2, Copy, Check, Download, GitBranch, Save, Square, TerminalSquare } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { apiFetch } from "@/lib/miradge/api";
import { Markdown } from "@/lib/miradge/markdown";
import { applySearchReplacePatches } from "@/lib/miradge/search-replace-patch";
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
  const [sourceFile, setSourceFile] = useState("");
  const [filePath, setFilePath] = useState("src/file.ts");
  const [patchedSource, setPatchedSource] = useState("");
  const [patchSaved, setPatchSaved] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  async function run() {
    const value = task.trim();
    if (!value || working) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setWorking(true);
    setResult("");
    setSaved(false);
    setPatchedSource("");
    setPatchSaved(false);
    setTaskStatus("Connecting to MIRADGE's coding model…");

    try {
      const response = await apiFetch("/api/code", {
        method: "POST",
        body: JSON.stringify({ task: value, mode, language, ...(mode === "patch" ? { source: sourceFile, filePath } : {}) }),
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
      if (provider === "unavailable") {
        setTaskStatus("No AI provider is configured in this deployment. No patch was applied.");
        return;
      }
      if (mode === "patch") {
        try {
          setPatchedSource(applySearchReplacePatches(sourceFile, accumulated));
          setTaskStatus("Patch matched and previewed in a local draft. It has not modified your repository.");
        } catch (error) {
          setPatchedSource("");
          setTaskStatus(error instanceof Error ? "Patch not applied: " + error.message : "Patch not applied. The source draft is unchanged.");
        }
      } else {
        setTaskStatus("Completed" + (provider ? " · " + provider : "") + ". No repository files were edited and no tests were executed.");
      }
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

  function applyPatchToDraft() {
    if (!patchedSource) return;
    setSourceFile(patchedSource);
    setPatchedSource("");
    setPatchSaved(false);
    setTaskStatus("Patch applied to the editor draft in this browser only. Download it or save it as an Artifact to keep a copy.");
  }

  function exportPatchedFile() {
    if (!patchedSource) return;
    const filename = (filePath.split(/[\\/]/).pop() || "patched-file.txt")
      .replace(/[<>:"|?*\\u0000-\\u001F]/g, "-")
      .slice(0, 180);
    const blob = new Blob([patchedSource], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  async function savePatchedFileAsArtifact() {
    if (!patchedSource) return;
    setTaskStatus("Saving patched file as an Artifact…");
    try {
      const response = await apiFetch("/api/workspace", {
        method: "POST",
        body: JSON.stringify({
          action: "save_artifact",
          title: "Code file · " + (filePath.trim().slice(0, 170) || "patched-file"),
          kind: "code",
          content: patchedSource,
        }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not save the patched file as an Artifact.");
      setPatchSaved(true);
      setTaskStatus("Saved the patched file snapshot to Workspace → Artifacts. The repository itself was not modified.");
    } catch (error) {
      setTaskStatus(error instanceof Error ? error.message : "Could not save the patched file.");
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
    if (result.length > 23_000) {
      setTaskStatus("This result is too large for one Workspace artifact. Export Markdown to save the full response.");
      return;
    }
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
              placeholder={mode === "patch" ? "Describe the focused change, e.g. handle a missing token without changing unrelated logic…" : "Fix the authentication flow and explain the changes…"}
              className="mt-5 min-h-56 w-full resize-y rounded-xl border border-border bg-background/60 p-4 text-sm leading-6 text-foreground outline-none focus:border-primary/60"
            />
            {mode === "patch" && <div className="mt-4 rounded-xl border border-border bg-background/40 p-3">
              <label className="block text-xs font-medium text-foreground" htmlFor="miradge-code-file-path">File path / name</label>
              <input id="miradge-code-file-path" value={filePath} onChange={(e) => setFilePath(e.target.value)} placeholder="src/components/Example.tsx" className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-primary/60" />
              <p className="mt-3 text-xs leading-5 text-muted-foreground">Paste the current file below (maximum 40,000 characters). MIRADGE will return exact SEARCH/REPLACE hunks, validate that each match occurs exactly once, and show a preview. It will not edit your GitHub repository.</p>
              <textarea value={sourceFile} onChange={(e) => { setSourceFile(e.target.value); setPatchedSource(""); setPatchSaved(false); }} spellCheck={false} placeholder="Paste the current file contents here…" className="mt-2 min-h-60 w-full rounded-lg border border-border bg-background p-3 font-mono text-xs leading-5 outline-none focus:border-primary/60" />
              <div className="mt-2 text-right text-[10px] text-muted-foreground">{sourceFile.length.toLocaleString()} / 40,000 characters</div>
            </div>}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                <select value={mode} onChange={(e) => setMode(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground">
                  <option value="build">Build / generate</option>
                  <option value="debug">Debug</option>
                  <option value="explain">Explain</option>
                  <option value="review">Review</option>
                  <option value="tests">Create tests</option>
                  <option value="patch">Patch existing file</option>
                </select>
                <select value={language} onChange={(e) => setLanguage(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground">
                  <option value="auto-detect">Auto language</option>
                  <option value="TypeScript">TypeScript</option>
                  <option value="JavaScript">JavaScript</option>
                  <option value="Python">Python</option>
                  <option value="SQL">SQL</option>
                  <option value="HTML/CSS">HTML / CSS</option>
                  <option value="JSON">JSON</option>
                </select>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[11px] text-muted-foreground">Ctrl/Cmd + Enter</span>
                <button
                  type="button"
                  onClick={() => working ? stop() : void run()}
                  disabled={(!task.trim() || (mode === "patch" && !sourceFile.trim())) && !working}
                  className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-40"
                >
                  {working ? <Square className="h-3.5 w-3.5" /> : <ArrowUp className="h-3.5 w-3.5" />}
                  {working ? "Stop" : "Run"}
                </button>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <TerminalSquare className="h-4 w-4 text-primary" /> Code output
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => void copyResult()} disabled={!result} className="text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label="Copy result" title="Copy result">
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </button>
                <button type="button" onClick={() => void saveAsArtifact()} disabled={!result || saved || working} className="text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label="Save to artifacts" title={saved ? "Saved to Artifacts" : "Save to Artifacts"}>
                  <Save className="h-4 w-4" />
                </button>
                <button type="button" onClick={exportMarkdown} disabled={!result} className="text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label="Export Markdown" title="Export Markdown">
                  <Download className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="mt-4 min-h-80 rounded-xl border border-border bg-background/70 p-4">
              {working && !result ? (
                <div className="flex min-h-72 flex-col items-center justify-center text-center text-xs text-muted-foreground">
                  <Code2 className="mb-3 h-8 w-8 animate-pulse opacity-60" />
                  <div>{taskStatus || "Generating a coding response…"}</div>
                  <div className="mt-2 max-w-xs">Your answer will stream here. Use Stop to cancel generation.</div>
                </div>
              ) : result ? (
                <div className="space-y-4">
                  <div className="miradge-prose text-sm"><Markdown text={result} /></div>
                  {taskStatus && <p className="border-t border-border pt-3 text-[11px] text-muted-foreground">{taskStatus}</p>}
                </div>
              ) : (
                <div className="flex h-72 flex-col items-center justify-center text-center text-xs text-muted-foreground">
                  <Code2 className="mb-3 h-8 w-8 opacity-40" />
                  <div>Code output will appear here.</div>
                  <div className="mt-1 max-w-xs">Generate, debug, explain, review, or create tests. Paste the relevant code and error details for repository-specific fixes.</div>
                </div>
              )}
            </div>
            {mode === "patch" && patchedSource && <div className="mt-4 rounded-xl border border-primary/30 bg-primary/5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">Patched file preview</h3>
                  <p className="mt-1 text-xs text-muted-foreground">Validated against the supplied source. This is still a local draft, not a repository change.</p>
                </div>
                <span className="text-[10px] text-muted-foreground">{filePath || "untitled file"}</span>
              </div>
              <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-3 font-mono text-xs leading-5">{patchedSource}</pre>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={applyPatchToDraft} className="rounded-full bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground">Apply to editor draft</button>
                <button type="button" onClick={exportPatchedFile} className="rounded-full border border-border px-3 py-2 text-xs">Download patched file</button>
                <button type="button" onClick={() => void savePatchedFileAsArtifact()} disabled={patchSaved} className="rounded-full border border-border px-3 py-2 text-xs disabled:opacity-40">{patchSaved ? "Saved to Artifacts" : "Save file snapshot to Artifacts"}</button>
              </div>
            </div>}
          </section>
        </div>

        <section className="mt-5 grid gap-3 sm:grid-cols-3">
          {([
            ["Generate & refactor", "Create complete code files, functions, components, and scripts.", Code2],
            ["Debug & review", "Analyze supplied code and errors, then return focused patches and risks.", GitBranch],
            ["Run & verify", "Run Python, JavaScript, or TypeScript in Workspace → Data Analysis. Code generated here is not executed automatically.", TerminalSquare],
          ] as const).map(([title, description, Icon]) => (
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
