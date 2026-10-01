import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/agent")({
  ssr: false,
  component: AgentConnect,
});

function AgentConnect() {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pair() {
    setBusy(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const access = data.session?.access_token;
      if (!access) throw new Error("Sign in to MIRADGE before pairing a device.");
      const res = await fetch("/api/agent/pair", {
        method: "POST",
        headers: { Authorization: "Bearer " + access },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not create pairing token.");
      setToken(body.token);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create pairing token.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (token) await navigator.clipboard.writeText(token);
  }

  return (
    <main className="min-h-screen bg-background px-6 py-16 text-foreground">
      <div className="mx-auto max-w-xl">
        <h1 className="text-3xl font-semibold">Connect MIRADGE Agent</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Pair your Chrome extension with this MIRADGE account. Ordinary navigation such as opening YouTube does not require approval.
          Sensitive actions remain blocked until MIRADGE receives explicit approval.
        </p>
        <div className="mt-8 rounded-2xl border border-border bg-card p-6">
          <button
            type="button"
            onClick={pair}
            disabled={busy}
            className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy ? "Creating token…" : "Create Chrome pairing token"}
          </button>
          {token && (
            <div className="mt-5">
              <p className="text-xs text-muted-foreground">Copy this token into the MIRADGE Agent extension.</p>
              <code className="mt-2 block break-all rounded-xl border border-border bg-secondary p-3 text-xs">{token}</code>
              <button type="button" onClick={copy} className="mt-3 rounded-lg border border-border px-4 py-2 text-xs">Copy token</button>
              <p className="mt-3 text-xs text-muted-foreground">Treat it like a password. Revoke the device if you lose it.</p>
            </div>
          )}
          {error && <p className="mt-4 text-sm text-red-400">{error}</p>}
        </div>
      </div>
    </main>
  );
}
