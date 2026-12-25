import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/link")({
  ssr: false,
  component: LinkPage,
});

function LinkPage() {
  const [code, setCode] = useState("");
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSignedIn(!!data.session));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const { data } = await supabase.auth.getSession();
      const res = await fetch("/api/agent/link-approve", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + (data.session?.access_token ?? "") },
        body: JSON.stringify({ code }),
        cache: "no-store",
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not connect the app.");
      setMsg({ ok: true, text: "Connected. Go back to the MIRADGE app — it signs in by itself in a few seconds." });
      setCode("");
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Could not connect the app." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
      <section className="w-full max-w-md rounded-2xl border border-border bg-card/70 p-8 text-center shadow-2xl">
        <div className="mb-4 text-sm font-semibold tracking-[0.3em]">MIRADGE</div>
        <h1 className="text-2xl font-semibold">Connect the MIRADGE app</h1>
        <p className="mt-3 text-sm text-muted-foreground">Type the code shown in the app.</p>
        {signedIn === false ? (
          <a className="mt-6 inline-flex rounded-md bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground" href="/auth">
            Sign in to MIRADGE first, then come back to this page
          </a>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-3">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 9))}
              placeholder="ABCD-EFGH"
              autoCapitalize="characters"
              autoComplete="off"
              className="w-full rounded-md border border-border bg-background/60 px-4 py-3 text-center text-lg tracking-[0.3em] text-foreground"
            />
            <button type="submit" disabled={busy || code.replace(/-/g, "").length < 8} className="w-full rounded-md bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              {busy ? "Connecting…" : "Connect"}
            </button>
          </form>
        )}
        {msg ? <p className={"mt-4 text-sm " + (msg.ok ? "text-foreground" : "text-red-400")}>{msg.text}</p> : null}
      </section>
    </main>
  );
}
