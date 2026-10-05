import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowLeft, Search, Loader2, ExternalLink } from "lucide-react";
import { Markdown } from "@/lib/miradge/markdown";
import { BrandMark } from "@/components/miradge/BrandMark";
import { supabase } from "@/integrations/supabase/client";
import { apiFetch } from "@/lib/miradge/api";

export const Route = createFileRoute("/research")({
  component: ResearchPage,
});

function extractUrls(text: string): string[] {
  return [...new Set(text.match(/https?:\/\/[^\s)]+/g) ?? [])];
}

function ResearchPage() {
  const [query, setQuery] = useState("");
  const [report, setReport] = useState("");
  const [sources, setSources] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [saved, setSaved] = useState(false);

  async function research() {
    const value = query.trim();
    if (!value || running) return;

    setRunning(true);
    setReport("");
    setSources([]);
    setSaved(false);
    setStatus("MIRADGE is planning the investigation…");

    try {
      const startResponse = await apiFetch("/api/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", query: value }),
      });

      const startBody = await startResponse.json().catch(() => ({})) as {
        status?: string;
        interactionId?: string;
        report?: string;
        sourcesFound?: number;
        error?: string;
      };

      if (!startResponse.ok) {
        throw new Error(startBody.error ?? "Research failed.");
      }

      // Backwards-compatible path for a synchronous fallback response.
      if (startBody.report) {
        setReport(startBody.report);
        setSources(extractUrls(startBody.report));
        setStatus(`${startBody.sourcesFound ?? 0} live sources synthesized`);
        return;
      }

      const interactionId = startBody.interactionId;
      if (!interactionId) throw new Error("Research could not be started.");

      for (let attempt = 0; attempt < 120; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5000));

        if (attempt < 2) {
          setStatus("Searching live sources…");
        } else if (attempt < 8) {
          setStatus("Cross-checking evidence across the web…");
        } else {
          setStatus("Synthesizing the research report…");
        }

        const response = await apiFetch("/api/research", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "status",
            interactionId,
          }),
        });

        const body = await response.json().catch(() => ({})) as {
          status?: string;
          report?: string;
          sourcesFound?: number;
          error?: string;
        };

        if (!response.ok) {
          throw new Error(body.error ?? "Research status could not be retrieved.");
        }

        if (body.status === "completed" && body.report) {
          setReport(body.report);
          setSources(extractUrls(body.report));
          setStatus(`${body.sourcesFound ?? extractUrls(body.report).length} live sources synthesized`);
          return;
        }

        if (body.status === "failed" || body.status === "cancelled" || body.status === "incomplete") {
          throw new Error("MIRADGE could not complete the live research task. Please try again.");
        }
      }

      throw new Error("Deep Research is taking longer than expected. Please retry.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Research failed.");
    } finally {
      setRunning(false);
    }
  }

  async function saveAsArtifact() {
    if (!report.trim()) return;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) {
      setStatus("Sign in to save this research as an artifact.");
      return;
    }
    const response = await fetch("/api/workspace", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save_artifact", title: "Research · " + (query.trim().slice(0, 90) || "MIRADGE Research"), kind: "report", content: report }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      setStatus(body.error ?? "Could not save research.");
      return;
    }
    setSaved(true);
    setStatus("Saved to MIRADGE Artifacts.");
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
          <Link to="/" className="flex items-center gap-2 text-sm font-semibold">
            <BrandMark size={34} tile />
            MIRADGE
          </Link>
          <Link to="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" /> Chat
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-10">
        <div className="max-w-3xl">
          <div className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">MIRADGE Deep Research</div>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight">Investigate. Cross-check. Synthesize.</h1>
          <p className="mt-3 text-muted-foreground">
            MIRADGE runs multiple live research passes, combines the evidence, and produces a sourced brief instead of a single search result.
          </p>
        </div>

        <form
          className="mt-8 flex gap-2 rounded-2xl border border-border bg-card p-2 shadow-xl"
          onSubmit={(event) => { event.preventDefault(); void research(); }}
        >
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="What do you want MIRADGE to investigate?"
            className="min-w-0 flex-1 bg-transparent px-3 py-3 text-sm outline-none"
          />
          <button
            type="submit"
            disabled={!query.trim() || running}
            className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-40"
          >
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            {running ? "Researching…" : "Research"}
          </button>
        </form>

        {status && <div className="mt-3 text-xs text-muted-foreground">{status}</div>}

        {report && (
          <section className="mt-10 rounded-2xl border border-border bg-card p-6 sm:p-8">
            <div className="mb-5 flex justify-end">
              <button type="button" onClick={() => void saveAsArtifact()} className="rounded-full border border-border bg-background/60 px-4 py-2 text-xs font-semibold text-foreground hover:bg-secondary">
                {saved ? "Saved to Artifacts" : "Save to Artifacts"}
              </button>
            </div>
            <Markdown text={report} />
            {sources.length > 0 && (
              <div className="mt-8 border-t border-border pt-5">
                <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Sources detected</div>
                <div className="space-y-2">
                  {sources.slice(0, 20).map((url) => (
                    <a key={url} href={url} target="_blank" rel="noreferrer" className="flex items-start gap-2 break-all text-xs text-primary hover:underline">
                      <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" /> {url}
                    </a>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
