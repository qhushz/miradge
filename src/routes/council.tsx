import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, LoaderCircle, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

type Agent = { role: string; provider: string; text?: string; error?: string; ms: number };
type Result = { agents: Agent[]; summary: string | null; used: number };

export const Route = createFileRoute("/council")({
  ssr: false,
  head: () => ({ meta: [{ title: "Council — MIRADGE" }, { name: "description", content: "Ask one question to up to 10 AI advisers at once and get one merged answer, using your own API keys." }] }),
  component: Council,
});

function Council() {
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [agents, setAgents] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) navigate({ to: "/auth", search: { next: "/council", mode: "login" } as never });
      else setReady(true);
    });
  }, [navigate]);

  async function run() {
    if (busy || prompt.trim().length < 2) return;
    setBusy(true); setError(null); setResult(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) { setError("Please sign in again."); return; }
      const res = await fetch("/api/council", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ prompt, agents }), cache: "no-store" });
      const body = await res.json() as Result & { error?: string };
      if (!res.ok) { setError(body.error ?? "Something went wrong."); return; }
      setResult(body);
    } catch { setError("Could not reach MIRADGE. Check your internet and try again."); }
    finally { setBusy(false); }
  }

  if (!ready) return <div className="min-h-screen bg-background" />;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-3xl px-5 py-10">
        <Link to="/" className="mb-6 inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />Back</Link>
        <h1 className="flex items-center gap-2 text-2xl font-semibold"><Users className="size-6" />Council</h1>
        <p className="mt-2 text-sm text-muted-foreground">Ask once. Up to 10 AI advisers answer at the same time, each with a different job (researcher, skeptic, builder…), then one merged answer. It uses the API keys you saved in the <Link to="/vault" className="underline">Safety Vault</Link> and your own provider credit. MIRADGE never logs in to your other AI accounts.</p>
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={4000} rows={4} placeholder="Ask anything…" className="mt-5 w-full rounded-xl border border-border bg-card p-3 text-sm outline-none focus:ring-2 focus:ring-primary" />
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm">Advisers: <b>{agents}</b>
            <input type="range" min={2} max={10} value={agents} onChange={(e) => setAgents(+e.target.value)} />
          </label>
          <button onClick={run} disabled={busy || prompt.trim().length < 2} className="ml-auto inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
            {busy && <LoaderCircle className="size-4 animate-spin" />}{busy ? "Asking…" : "Ask the council"}
          </button>
        </div>
        {error && <p role="alert" className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">{error}</p>}
        {result?.summary && (
          <section className="mt-6 rounded-2xl border border-primary/40 bg-primary/5 p-4">
            <h2 className="text-sm font-semibold">Merged answer</h2>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{result.summary}</p>
          </section>
        )}
        {result && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {result.agents.map((a, i) => (
              <article key={i} className="rounded-xl border border-border bg-card p-3">
                <h3 className="text-xs font-semibold">{a.role} <span className="font-normal text-muted-foreground">· {a.provider} · {(a.ms / 1000).toFixed(1)}s</span></h3>
                <p className={"mt-2 whitespace-pre-wrap text-sm " + (a.error ? "text-muted-foreground" : "")}>{a.text ?? a.error}</p>
              </article>
            ))}
          </div>
        )}
        <p className="mt-8 text-xs text-muted-foreground">AI can be wrong, and advisers can disagree. Check important answers. Your question is sent to each provider whose key you saved.</p>
      </div>
    </div>
  );
}
