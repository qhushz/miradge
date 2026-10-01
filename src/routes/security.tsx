import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { ShieldCheck, ShieldAlert, Trash2, ArrowLeft, Download } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/miradge/auth";
import { deleteAccount, exportAccountData } from "@/lib/miradge/account";

export const Route = createFileRoute("/security")({
  ssr: false,
  component: SecurityPage,
});

type Factor = { id: string; friendly_name?: string | null; status: string };

function SecurityPage() {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [factors, setFactors] = useState<Factor[]>([]);
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [confirmation, setConfirmation] = useState("");

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.mfa.listFactors();
    setFactors((data?.totp ?? []) as Factor[]);
  }, []);

  useEffect(() => {
    if (!loading && !user) navigate({ to: "/auth" });
    if (user) void refresh();
  }, [user, loading, navigate, refresh]);

  async function startEnroll() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: `Authenticator ${Date.now().toString().slice(-4)}`,
      });
      if (error) throw error;
      setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmEnroll(e: React.FormEvent) {
    e.preventDefault();
    if (!enroll) return;
    setError(null);
    setBusy(true);
    try {
      const { data: challenge, error: cErr } = await supabase.auth.mfa.challenge({
        factorId: enroll.id,
      });
      if (cErr) throw cErr;
      const { error: vErr } = await supabase.auth.mfa.verify({
        factorId: enroll.id,
        challengeId: challenge.id,
        code: code.trim(),
      });
      if (vErr) throw vErr;
      setEnroll(null);
      setCode("");
      setInfo("Two-factor authentication is ON. Nobody's walking into your account now.");
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function removeFactor(id: string) {
    setError(null);
    setInfo(null);
    const { error } = await supabase.auth.mfa.unenroll({ factorId: id });
    if (error) setError(error.message);
    else {
      setInfo("Two-factor removed.");
      await refresh();
    }
  }

  async function downloadData() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await exportAccountData();
      setInfo("Your MIRADGE data download is ready.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function permanentlyDeleteAccount() {
    if (confirmation !== "DELETE") return;
    setError(null);
    setBusy(true);
    try {
      await deleteAccount();
      await supabase.auth.signOut();
      navigate({ to: "/auth" });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const active = factors.filter((f) => f.status === "verified");

  return (
    <div className="min-h-screen bg-background px-6 py-10">
      <div className="mx-auto w-full max-w-xl">
        <Link
          to="/"
          className="mb-6 inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to chat
        </Link>

        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Security</h1>
        <p className="mt-1 text-sm text-muted-foreground">{user?.email}</p>

        <div className="mt-6 space-y-4">
          <div className="rounded-2xl border border-border bg-card/60 p-5">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              {user?.email_confirmed_at ? (
                <ShieldCheck className="h-4 w-4 text-primary" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-destructive" />
              )}
              Email verification
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {user?.email_confirmed_at
                ? "Verified. Good."
                : "Not verified yet — check your inbox for the confirmation link."}
            </p>
          </div>

          <div className="rounded-2xl border border-border bg-card/60 p-5">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              {active.length ? (
                <ShieldCheck className="h-4 w-4 text-primary" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-muted-foreground" />
              )}
              Two-factor authentication (TOTP)
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Use Google Authenticator, Authy or 1Password. A stolen password alone won't get anyone
              in.
            </p>

            {active.length > 0 && (
              <ul className="mt-4 space-y-2">
                {active.map((f) => (
                  <li
                    key={f.id}
                    className="flex items-center justify-between rounded-xl border border-border bg-background/40 px-3 py-2 text-xs text-foreground"
                  >
                    <span className="truncate">{f.friendly_name || "Authenticator app"}</span>
                    <button
                      onClick={() => removeFactor(f.id)}
                      className="rounded-lg p-1.5 text-muted-foreground hover:bg-secondary hover:text-destructive"
                      aria-label="Remove factor"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {enroll ? (
              <form onSubmit={confirmEnroll} className="mt-4 space-y-3">
                <img
                  src={enroll.qr}
                  alt="Scan this QR code with your authenticator app"
                  className="mx-auto h-44 w-44 rounded-xl bg-white p-2"
                />
                <p className="break-all text-center text-[11px] text-muted-foreground">
                  Manual key: {enroll.secret}
                </p>
                <input
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="123456"
                  className="w-full rounded-xl border border-border bg-background/60 px-4 py-2.5 text-center text-sm tracking-[0.5em] text-foreground focus:border-primary focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || code.length !== 6}
                  className="w-full rounded-full bg-primary py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                >
                  {busy ? "…" : "Turn on 2FA"}
                </button>
              </form>
            ) : (
              <button
                onClick={startEnroll}
                disabled={busy}
                className="mt-4 rounded-full border border-border bg-secondary/60 px-4 py-2 text-xs font-medium text-foreground transition hover:border-primary/60 hover:bg-secondary disabled:opacity-50"
              >
                {active.length ? "Add another authenticator" : "Enable 2FA"}
              </button>
            )}

            {error && <div className="mt-3 text-xs text-destructive">{error}</div>}
            {info && <div className="mt-3 text-xs text-primary">{info}</div>}
          </div>

          <div className="rounded-2xl border border-border bg-card/60 p-5">
            <h2 className="text-sm font-medium text-foreground">Your data</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Download your account, conversations, messages, subscription and usage data.
            </p>
            <button
              onClick={downloadData}
              disabled={busy}
              className="mt-4 inline-flex items-center gap-2 rounded-full border border-border bg-secondary/60 px-4 py-2 text-xs font-medium text-foreground transition hover:border-primary/60 hover:bg-secondary disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" /> Download my data
            </button>
          </div>

          <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-5">
            <h2 className="text-sm font-medium text-foreground">Delete account</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Permanently erase your account, chats and associated data. This cannot be undone.
            </p>
            {!showDelete ? (
              <button
                onClick={() => setShowDelete(true)}
                className="mt-4 inline-flex items-center gap-2 rounded-full border border-destructive/50 px-4 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete my account
              </button>
            ) : (
              <div className="mt-4 space-y-3">
                <p className="text-xs text-destructive">Type DELETE to confirm permanent removal.</p>
                <input
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  placeholder="DELETE"
                  className="w-full rounded-xl border border-destructive/40 bg-background/60 px-4 py-2.5 text-sm text-foreground focus:border-destructive focus:outline-none"
                />
                <div className="flex gap-2">
                  <button onClick={() => { setShowDelete(false); setConfirmation(""); }} className="rounded-lg border border-border px-4 py-2 text-xs text-foreground hover:bg-secondary">
                    Cancel
                  </button>
                  <button
                    onClick={permanentlyDeleteAccount}
                    disabled={busy || confirmation !== "DELETE"}
                    className="rounded-lg bg-destructive px-4 py-2 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50"
                  >
                    Permanently delete
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
