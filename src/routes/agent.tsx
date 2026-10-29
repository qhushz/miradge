import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/agent")({
  ssr: false,
  component: AgentConnect,
});

function AgentConnect() {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installerUrl, setInstallerUrl] = useState<string | null>(null);
  const [installerLoading, setInstallerLoading] = useState(true);
  const [chromeExtensionUrl, setChromeExtensionUrl] = useState<string | null>(null);
  const [chromeExtensionLoading, setChromeExtensionLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/downloads/windows-installer.json", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const url = typeof data?.url === "string" ? data.url : null;
        if (active && url && url.startsWith("https://") && (url.includes("github.com/qhushz/miradge/releases/download/") || url.includes("vercel-storage.com"))) setInstallerUrl(url);
      })
      .catch(() => {})
      .finally(() => { if (active) setInstallerLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/downloads/chrome-extension.json", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const url = typeof data?.url === "string" ? data.url : null;
        if (active && url === "/downloads/MIRADGE-Chrome-Agent.zip") setChromeExtensionUrl(url);
      })
      .catch(() => {})
      .finally(() => { if (active) setChromeExtensionLoading(false); });
    return () => { active = false; };
  }, []);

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
          <h2 className="text-lg font-semibold">MIRADGE Chrome Agent</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Download the Chrome extension ZIP, extract it, then open chrome://extensions, enable Developer mode, and choose Load unpacked. Select the extracted folder containing manifest.json. Keep the extension updated when a new version is published.
          </p>
          {chromeExtensionUrl ? (
            <a
              href={chromeExtensionUrl}
              className="mt-4 inline-flex rounded-xl border border-border px-4 py-3 text-sm font-semibold hover:bg-secondary"
              download
            >
              Download Chrome extension
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="mt-4 inline-flex cursor-not-allowed rounded-xl border border-border px-4 py-3 text-sm font-semibold opacity-60"
            >
              {chromeExtensionLoading ? "Checking Chrome extension…" : "Chrome extension package not published yet"}
            </button>
          )}
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            {chromeExtensionUrl
              ? "ZIP package published on MIRADGE’s website. Chrome may still require loading it as an unpacked extension."
              : "The download activates after the package workflow publishes and verifies the ZIP."}
          </p>
        </div>

        <div className="mt-5 rounded-2xl border border-border bg-card p-6">
          <h2 className="text-lg font-semibold">MIRADGE for Windows</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Install MIRADGE Desktop on Windows to connect this computer to your MIRADGE account. The installer bundles its local runtime; you do not need GitHub source code, Node.js, or PowerShell commands. Google and AI provider secrets remain on MIRADGE's servers.
          </p>
          {installerUrl ? (
            <a
              href={installerUrl}
              className="mt-4 inline-flex rounded-xl border border-border px-4 py-3 text-sm font-semibold hover:bg-secondary"
              download
            >
              Download MIRADGE for Windows
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="mt-4 inline-flex cursor-not-allowed rounded-xl border border-border px-4 py-3 text-sm font-semibold opacity-60"
            >
              {installerLoading ? "Checking installer…" : "Windows installer not published yet"}
            </button>
          )}
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            {installerUrl
              ? "Public installer download. After installing, open this page again to pair the desktop agent with your account."
              : "The public download becomes available after a tagged Windows release is published. We will not send you to a private GitHub artifact that other users cannot access."}
          </p>
        </div>
      </div>
    </main>
  );
}
