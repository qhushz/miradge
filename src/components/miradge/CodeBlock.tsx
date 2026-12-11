import { useState } from "react";
import { Play, Copy, Check, Loader2, Download } from "lucide-react";
import { downloadText, exportCsv, exportDocx, exportPdf, exportXlsx, fileTypeFor, parseDelimited, safeFilename, titleOf } from "@/lib/miradge/file-export";
import { apiFetch, readQuotaError } from "@/lib/miradge/api";

const RUNNABLE = new Set([
  "python",
  "py",
  "python3",
  "c",
  "cpp",
  "c++",
  "java",
  "csharp",
  "cs",
  "fsharp",
  "php",
  "ruby",
  "rb",
  "haskell",
  "go",
  "golang",
  "rust",
  "rs",
  "typescript",
  "ts",
  "javascript",
  "js",
  "node",
  "deno",
]);

const PREVIEWABLE = new Set(["html", "htm", "svg"]);
const SHEET = new Set(["csv", "tsv"]);
const DOC = new Set(["markdown", "md"]);

type RunState = { output: string; error: string } | null;

export function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const language = lang.trim().toLowerCase();
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunState>(null);
  const [preview, setPreview] = useState(false);

  const canRun = RUNNABLE.has(language);
  const canPreview = PREVIEWABLE.has(language);

  const fileType = fileTypeFor(language);
  const isSheet = SHEET.has(language);
  const isDoc = DOC.has(language);
  const [note, setNote] = useState("");

  async function save(kind: "file" | "pdf" | "docx" | "xlsx" | "csv") {
    setNote("");
    try {
      if (kind === "pdf") { const r = await exportPdf(code); if (r === "print-dialog") setNote("Choose “Save as PDF” in the print dialog."); }
      else if (kind === "docx") await exportDocx(code);
      else if (kind === "xlsx") await exportXlsx(parseDelimited(code, language === "tsv" ? "\t" : undefined));
      else if (kind === "csv") exportCsv(parseDelimited(code, language === "tsv" ? "\t" : undefined));
      else if (fileType) downloadText(code, safeFilename(language === "html" || language === "htm" ? titleOf(code.replace(/<[^>]+>/g, " ")) : "miradge-" + language, fileType.ext), fileType.mime);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Couldn't create the file.");
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function run() {
    if (canPreview) {
      setPreview((p) => !p);
      return;
    }
    setRunning(true);
    setResult(null);
    try {
      const res = await apiFetch("/api/run-code", {
        method: "POST",
        body: JSON.stringify({ language, code }),
      });
      const quota = await readQuotaError(res);
      if (quota) {
        setResult({ output: "", error: quota.message });
        return;
      }
      const data = (await res.json()) as { output?: string; error?: string };
      setResult({ output: data.output ?? "", error: data.error ?? "" });
    } catch {
      setResult({ output: "", error: "Runner is busy right now — please retry." });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="my-3 overflow-hidden rounded-md border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5">
        <span className="text-[11px] uppercase tracking-wider text-muted-foreground">
          {language || "code"}
        </span>
        <div className="flex items-center gap-1">
          {(canRun || canPreview) && (
            <button
              type="button"
              onClick={run}
              disabled={running}
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-muted-foreground transition hover:bg-secondary hover:text-foreground disabled:opacity-50"
            >
              {running ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Play className="h-3 w-3" />
              )}
              {canPreview ? (preview ? "Hide" : "Preview") : "Run"}
            </button>
          )}
          {isDoc && (
            <>
              <button type="button" onClick={() => void save("pdf")} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-muted-foreground transition hover:bg-secondary hover:text-foreground"><Download className="h-3 w-3" /> PDF</button>
              <button type="button" onClick={() => void save("docx")} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-muted-foreground transition hover:bg-secondary hover:text-foreground"><Download className="h-3 w-3" /> Word</button>
            </>
          )}
          {isSheet && (
            <button type="button" onClick={() => void save("xlsx")} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-muted-foreground transition hover:bg-secondary hover:text-foreground"><Download className="h-3 w-3" /> Excel</button>
          )}
          {fileType && (
            <button type="button" onClick={() => void save(isSheet ? "csv" : "file")} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-muted-foreground transition hover:bg-secondary hover:text-foreground"><Download className="h-3 w-3" /> .{fileType.ext}</button>
          )}
          <button
            type="button"
            onClick={copy}
            className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-muted-foreground transition hover:bg-secondary hover:text-foreground"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <pre className="!my-0 !rounded-none !border-0 !bg-transparent">
        <code>{code}</code>
      </pre>
      {note && <div className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">{note}</div>}
      {preview && canPreview && (
        <iframe
          title="Preview"
          sandbox="allow-scripts"
          srcDoc={code}
          className="h-64 w-full border-t border-border bg-white"
        />
      )}
      {result && (
        <div className="border-t border-border px-3 py-2 text-xs">
          <div className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
            Output
          </div>
          {result.output && (
            <pre className="!my-0 whitespace-pre-wrap !border-0 !bg-transparent !p-0 text-foreground">
              {result.output}
            </pre>
          )}
          {result.error && (
            <pre className="!my-0 whitespace-pre-wrap !border-0 !bg-transparent !p-0 text-destructive">
              {result.error}
            </pre>
          )}
          {!result.output && !result.error && (
            <span className="text-muted-foreground">No output.</span>
          )}
        </div>
      )}
    </div>
  );
}
