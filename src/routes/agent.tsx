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
          Pair the MIRADGE Chrome extension and, separately, the local desktop runtime with this account. Ordinary website navigation such as opening YouTube does not need the computer agent.
          Native mouse, keyboard, screenshot, and coding actions require the local runtime to be installed and running on your computer.
        </p>
        <div className="mt-8 rounded-2xl border border-border bg-card p-6">
          <button
            type="button"
            onClick={pair}
            disabled={busy}
            className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy ? "Creating token…" : "Create paired agent token"}
          </button>
          {token && (
            <div className="mt-5">
              <p className="text-xs text-muted-foreground">Use this token in the MIRADGE Chrome extension and/or the local desktop runtime below. Treat it like a password.</p>
              <code className="mt-2 block break-all rounded-xl border border-border bg-secondary p-3 text-xs">{token}</code>
              <button type="button" onClick={copy} className="mt-3 rounded-lg border border-border px-4 py-2 text-xs">Copy token</button>
              <p className="mt-3 text-xs text-muted-foreground">Treat it like a password. Revoke the device if you lose it.</p>
            </div>
          )}
          {error && <p className="mt-4 text-sm text-red-400">{error}</p>}
        </div>

        <div className="mt-5 rounded-2xl border border-border bg-card p-6">
          <h2 className="text-lg font-semibold">Desktop runtime setup</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            The website and Chrome extension cannot independently control Windows desktop apps. To run native desktop actions, install Node.js 24, open PowerShell in a local checkout of the MIRADGE repository, and start the agent process. Keep that terminal open while using desktop tasks.
          </p>
          <pre className="mt-4 overflow-x-auto rounded-xl border border-border bg-secondary p-4 text-xs leading-6"><code>{\`cd .\\agent
npm install
$env:MIRADGE_URL = "https://miradge.in"
$env:MIRADGE_SESSION_TOKEN = "PASTE_YOUR_AGENT_TOKEN"
npm start\`}</code></pre>
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            Replace the token placeholder with the token above. If the local process isn't running, desktop tasks stay queued and do not execute. Simple links should still open directly without this runtime.
          </p>
        </div>
      </div>
    </main>
  );
}
