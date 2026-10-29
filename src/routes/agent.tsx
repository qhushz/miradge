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
          <h2 className="text-lg font-semibold">MIRADGE for Windows</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            The Windows installer is being prepared. The finished installer will bundle the local runtime so you do not need GitHub source code, Node.js, or PowerShell commands. Google and AI provider secrets remain on MIRADGE's servers.
          </p>
          <a
            href="https://github.com/qhushz/miradge/actions/runs/40877777671"
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex rounded-xl border border-border px-4 py-3 text-sm font-semibold hover:bg-secondary"
          >
            Download Windows preview installer
          </a>
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            Preview build for the MIRADGE repository owner and collaborators: open the workflow run, scroll to Artifacts, and download “MIRADGE-Windows-Installer”. GitHub sign-in and repository access are required. This is an owner-only test build, not a public customer release; native keyboard verification and full account pairing are still being validated.
          </p>
        </div>
      </div>
    </main>
  );
}
