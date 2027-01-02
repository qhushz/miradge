import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  ShieldCheck, ShieldAlert, ArrowLeft, KeyRound, LockKeyhole,
  Trash2, LoaderCircle, CheckCircle2, Eye, EyeOff,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { BrandMark } from "@/components/miradge/BrandMark";

const PROVIDERS = [
  { value: "openai", label: "OpenAI" },
  { value: "gemini", label: "Google Gemini" },
  { value: "deepseek", label: "DeepSeek" },
  { value: "mistral", label: "Mistral" },
  { value: "groq", label: "Groq" },
  { value: "openrouter", label: "OpenRouter" },
  { value: "cerebras", label: "Cerebras" },
] as const;

type Provider = typeof PROVIDERS[number]["value"];
type ProviderHealth = { provider: Provider; status: "healthy" | "unavailable"; latencyMs: number | null; checkedAt: string; reason: string | null };
type Credential = {
  id: string;
  provider: Provider;
  key_hint: string;
  verified_at: string;
  created_at: string;
  updated_at: string;
};

export const Route = createFileRoute("/vault")({
  ssr: false,
  head: () => ({ meta: [{ title: "Safety Vault — MIRADGE" }, { name: "description", content: "Manage API credentials safely in MIRADGE." }] }),
  component: SafetyVault,
});

function SafetyVault() {
  const navigate = useNavigate();
  const [signedIn, setSignedIn] = useState(false);
  const [ready, setReady] = useState(false);
  const [vaultAvailable, setVaultAvailable] = useState<boolean | null>(null);
  const [provider, setProvider] = useState<Provider>("openai");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [credentials, setCredentials] = useState<Credential[]>([]);
  const [health, setHealth] = useState<Record<string, ProviderHealth>>({});
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [loadingCredentials, setLoadingCredentials] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<Provider | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);

  const loadCredentials = useCallback(async (token: string) => {
    setLoadingCredentials(true);
    try {
      const response = await fetch("/api/vault/keys", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const result = await response.json() as { credentials?: Credential[]; error?: string };
      if (!response.ok) {
        setCredentials([]);
        if (response.status === 503 && result.error?.includes("Safety Vault is not ready yet")) {
          setVaultAvailable(false);
        }
        setNotice({ kind: "error", text: result.error ?? "Saved credentials are temporarily unavailable." });
        return;
      }
      setVaultAvailable(true);
      setCredentials(result.credentials ?? []);
    } catch {
      setNotice({ kind: "error", text: "Could not reach the Safety Vault. Check your connection and retry." });
    } finally {
      setLoadingCredentials(false);
    }
  }, []);

  const checkHealth = useCallback(async (token: string) => {
    setCheckingHealth(true);
    try {
      const response = await fetch("/api/vault/health", { method: "POST", headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const result = await response.json() as { results?: ProviderHealth[]; error?: string };
      if (!response.ok) { setNotice({ kind: "error", text: result.error ?? "Health check failed." }); return; }
      setHealth(Object.fromEntries((result.results ?? []).map((item) => [item.provider, item])));
    } catch { setNotice({ kind: "error", text: "Could not reach the Vault health checker." }); }
    finally { setCheckingHealth(false); }
  }, []);

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      const session = data.session;
      setSignedIn(Boolean(session?.user));
      setReady(true);
      if (!session?.user) {
        navigate({ to: "/auth", search: { next: "/vault", mode: "login" } as never });
      } else if (session.access_token) {
        // Opening the Vault must not make billable provider requests.
        // Health probes are user-initiated from the "Check health" control.
        void loadCredentials(session.access_token);
      }
    }).catch(() => {
      if (!alive) return;
      setSignedIn(false);
      setReady(true);
      setNotice({ kind: "error", text: "Could not verify your sign-in session. Please sign in again and retry." });
      navigate({ to: "/auth", search: { next: "/vault", mode: "login" } as never });
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!alive) return;
      setSignedIn(Boolean(session?.user));
      if (!session?.user) {
        setCredentials([]);
        navigate({ to: "/auth", search: { next: "/vault", mode: "login" } as never });
      } else if (session.access_token) {
        void loadCredentials(session.access_token);
      }
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, [navigate, loadCredentials, checkHealth]);

  async function saveKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = apiKey.trim();
    if (!key) {
      setNotice({ kind: "error", text: "Enter an API key before continuing." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) {
        setNotice({ kind: "error", text: "Your session expired. Sign in again before saving a key." });
        return;
      }
      const response = await fetch("/api/vault/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ provider, apiKey: key }),
        cache: "no-store",
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) {
        setNotice({ kind: "error", text: result.error ?? "The provider key could not be verified and saved." });
        return;
      }
      setApiKey("");
      setShowKey(false);
      setNotice({ kind: "success", text: "Key verified and saved in encrypted storage. The full key will not be shown again." });
      await loadCredentials(token);
    } catch {
      setNotice({ kind: "error", text: "The vault request failed. Your key may not have been saved; refresh the list before retrying." });
    } finally {
      setBusy(false);
    }
  }

  async function deleteKey(target: Provider) {
    if (!window.confirm(`Permanently delete the saved ${PROVIDERS.find((p) => p.value === target)?.label ?? target} key?`)) return;
    setDeleting(target);
    setNotice(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) {
        setNotice({ kind: "error", text: "Your session expired. Sign in again before deleting a key." });
        return;
      }
      const response = await fetch(`/api/vault/keys?provider=${encodeURIComponent(target)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) {
        setNotice({ kind: "error", text: result.error ?? "The key could not be deleted." });
        return;
      }
      setNotice({ kind: "success", text: "Credential deleted." });
      await loadCredentials(token);
    } catch {
      setNotice({ kind: "error", text: "Could not reach the vault to delete this key." });
    } finally {
      setDeleting(null);
    }
  }

  return (
    <main className="min-h-screen bg-background px-4 py-8 text-foreground sm:px-6 sm:py-10">
      <div className="mx-auto max-w-2xl">
        <Link to="/" className="mb-8 inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Back to chat</Link>
        <div className="mb-8 flex items-center gap-3"><BrandMark size={34} motion="idle" tile /><span className="text-sm font-bold tracking-[0.25em]">MIRADGE</span></div>
        <div className="flex items-center gap-3"><div className="rounded-xl border border-primary/30 bg-primary/5 p-3"><LockKeyhole className="h-6 w-6 text-primary" /></div><div><h1 className="text-3xl font-semibold tracking-tight">Safety Vault</h1>
          <Link to="/council" className="mt-2 inline-block text-sm text-primary underline">Try the Council: ask up to 10 AIs at once →</Link><p className="mt-1 text-sm text-muted-foreground">Your credentials. Your control.</p></div></div>

        {!ready ? (
          <div className="mt-8 rounded-xl border border-border p-5 text-sm text-muted-foreground">Checking your account…</div>
        ) : signedIn && (
          <div className="mt-8 space-y-5">
            <section className="rounded-2xl border border-border bg-card/50 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" /> Vault status</div>
              {vaultAvailable === false ? (
                <p role="status" className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-200">
                  Safety Vault is not activated on this deployment yet. Do not enter or submit an API key here; secure storage is currently unavailable.
                </p>
              ) : (
                <p className="mt-2 text-sm text-muted-foreground">Provider keys are verified by the provider before being stored using Supabase Vault encryption. Only masked metadata is returned to this page.</p>
              )}
              <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4"><ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" /><div><p className="text-sm font-medium">Keep your key private</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Never share API keys in chat or screenshots. Provider usage may incur charges on your provider account. BYO chat routing is only enabled for a valid, active BYO pass and will not silently fall back to MIRADGE's provider keys.</p></div></div>
            </section>

            <section className="rounded-2xl border border-border bg-card/50 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="h-4 w-4 text-primary" /> Add or replace a provider key</div>
              <p className="mt-2 text-sm text-muted-foreground">Choose a provider, enter its key, and verify it with a small live request. If verification fails, the key will not be saved.</p>
              {vaultAvailable === false && <p className="mt-3 text-sm text-amber-200">Key entry is disabled until the encrypted database schema is installed and verified.</p>}
              <form onSubmit={saveKey} className="mt-5 space-y-4">
                <label className="block text-sm font-medium">Provider
                  <select value={provider} onChange={(event) => setProvider(event.target.value as Provider)} className="mt-2 block w-full rounded-lg border border-border bg-background px-3 py-3 text-sm text-foreground outline-none focus:border-primary">
                    {PROVIDERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </label>
                <label className="block text-sm font-medium">API key
                  <div className="mt-2 flex rounded-lg border border-border bg-background focus-within:border-primary">
                    <input
                      value={apiKey}
                      onChange={(event) => setApiKey(event.target.value)}
                      type={showKey ? "text" : "password"}
                      autoComplete="off"
                      spellCheck={false}
                      autoCapitalize="none"
                      autoCorrect="off"
                      maxLength={4096}
                      placeholder="Paste provider API key"
                      className="min-w-0 flex-1 bg-transparent px-3 py-3 text-sm outline-none"
                      aria-label="Provider API key"
                    />
                    <button type="button" onClick={() => setShowKey((value) => !value)} className="px-3 text-muted-foreground hover:text-foreground" aria-label={showKey ? "Hide API key" : "Show API key"}>
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </label>
                <button type="submit" disabled={busy || !apiKey.trim() || vaultAvailable === false} className="inline-flex w-full items-center justify-center gap-2 border border-primary bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60">
                  {busy ? <><LoaderCircle className="h-4 w-4 animate-spin" /> Verifying securely…</> : <><ShieldCheck className="h-4 w-4" /> Verify & Save Key</>}
                </button>
              </form>
              {notice && <div role="status" className={`mt-4 flex items-start gap-2 rounded-lg border p-3 text-sm ${notice.kind === "error" ? "border-red-500/30 bg-red-500/5 text-red-300" : notice.kind === "success" ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-300" : "border-border text-muted-foreground"}`}>
                {notice.kind === "success" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : notice.kind === "error" ? <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> : null}
                <span>{notice.text}</span>
              </div>}
            </section>

            <section className="rounded-2xl border border-border bg-card/50 p-5">
              <div className="flex items-center justify-between gap-3"><div><div className="flex items-center gap-2 text-sm font-semibold"><LockKeyhole className="h-4 w-4 text-primary" /> Saved credentials</div><p className="mt-1 text-xs text-muted-foreground">Check provider availability and response latency. API keys are never shown.</p></div><div className="flex gap-3"><button type="button" disabled={checkingHealth || credentials.length === 0} onClick={async () => { const { data } = await supabase.auth.getSession(); if (data.session?.access_token) await checkHealth(data.session.access_token); }} className="text-xs text-primary hover:underline disabled:opacity-50">{checkingHealth ? "Checking…" : "Check health"}</button><button type="button" disabled={loadingCredentials} onClick={async () => { const { data } = await supabase.auth.getSession(); if (data.session?.access_token) await loadCredentials(data.session.access_token); }} className="text-xs text-primary hover:underline disabled:opacity-50">{loadingCredentials ? "Refreshing…" : "Refresh"}</button></div></div>
              {credentials.length > 0 && <p className="mt-3 text-xs text-muted-foreground">BYO chat sends each request only to the most recently updated saved key (listed first). Other saved provider keys are not contacted for that request.</p>}
              {loadingCredentials && credentials.length === 0 ? <div className="mt-5 flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" /> Loading saved keys…</div> : credentials.length === 0 ? <p className="mt-5 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">No saved credentials yet.</p> : (
                <ul className="mt-4 divide-y divide-border">
                  {credentials.map((credential) => (
                    <li key={credential.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0"><p className="text-sm font-medium">{PROVIDERS.find((item) => item.value === credential.provider)?.label ?? credential.provider}</p><p className="mt-1 font-mono text-xs text-muted-foreground">•••• {credential.key_hint}</p><p className="mt-1 text-[11px] text-muted-foreground">Verified {new Date(credential.verified_at).toLocaleString()}</p><div className="mt-2 flex flex-wrap gap-2 text-[11px]">{health[credential.provider] ? <><span className={health[credential.provider].status === "healthy" ? "text-emerald-400" : "text-red-300"}>{health[credential.provider].status === "healthy" ? "● Healthy" : "● Unavailable"}</span>{health[credential.provider].latencyMs !== null && <span className="text-muted-foreground">{health[credential.provider].latencyMs} ms</span>}<span className="text-muted-foreground">Checked {new Date(health[credential.provider].checkedAt).toLocaleTimeString()}</span></> : <span className="text-muted-foreground">{checkingHealth ? "Checking…" : "Health not checked"}</span>}</div>{health[credential.provider]?.reason && <p className="mt-1 max-w-lg text-xs text-red-300">{health[credential.provider].reason}</p>}</div>
                      <button type="button" disabled={deleting === credential.provider} onClick={() => void deleteKey(credential.provider)} className="inline-flex items-center justify-center gap-2 self-start border border-red-500/30 px-3 py-2 text-xs text-red-300 hover:bg-red-500/10 disabled:opacity-50 sm:self-center">
                        {deleting === credential.provider ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />} Delete key
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <Link to="/pricing" className="inline-flex items-center gap-2 border border-primary px-4 py-2.5 text-sm font-semibold hover:bg-primary/10">View BYO plans</Link>
          </div>
        )}
      </div>
    </main>
  );
}
