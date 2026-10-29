import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { checkPassword, strengthLabel, MIN_PASSWORD_LENGTH } from "@/lib/miradge/password";
import { checkPwnedPassword } from "@/lib/miradge/pwned-password";
import logoAsset from "@/assets/miradge-logo.asset.json";

export const Route = createFileRoute("/reset-password")({
  ssr: false,
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    // Supabase turns the recovery link into a session on load.
    supabase.auth.getSession().then(({ data }) => setReady(Boolean(data.session)));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || session) setReady(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const pwCheck = checkPassword(password);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!pwCheck.ok) {
      setError(`Password too weak: ${pwCheck.failed.join(", ")}.`);
      return;
    }
    if (password !== confirm) {
      setError("Passwords don't match.");
      return;
    }
    setLoading(true);
    try {
      const breachCheck = await checkPwnedPassword(password);
      if (breachCheck.status === "pwned") {
        throw new Error("This password appears in known breach data. Choose a different password.");
      }
      if (breachCheck.status === "unavailable") {
        throw new Error("MIRADGE couldn't verify this password against breach data. Please retry; your password was not changed.");
      }
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      setInfo("Password updated. Redirecting…");
      setTimeout(() => navigate({ to: "/" }), 1200);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="w-full max-w-md">
        <Link to="/" className="mb-8 flex items-center justify-center gap-3">
          <img
            src={logoAsset.url}
            alt="MIRADGE"
            className="h-12 w-12 rounded-2xl object-cover ring-1 ring-border"
          />
          <div className="text-lg font-bold tracking-[0.25em]">MIRADGE</div>
        </Link>

        <div className="rounded-3xl border border-border bg-card/60 p-8 shadow-2xl backdrop-blur">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Set a new password
          </h1>
          {!ready ? (
            <p className="mt-2 text-sm text-muted-foreground">
              Open this page from the reset link in your email. Link expired?{" "}
              <Link to="/auth" className="text-primary hover:underline">
                Request a new one
              </Link>
              .
            </p>
          ) : (
            <form onSubmit={onSubmit} className="mt-6 space-y-3">
              <input
                type="password"
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="New password"
                className="w-full rounded-xl border border-border bg-background/60 px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
              />
              <input
                type="password"
                required
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Confirm password"
                className="w-full rounded-xl border border-border bg-background/60 px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
              />
              {password.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-secondary">
                      <div
                        className={`h-full transition-all ${
                          pwCheck.score >= 5
                            ? "bg-primary"
                            : pwCheck.score >= 3
                              ? "bg-yellow-500"
                              : "bg-destructive"
                        }`}
                        style={{ width: `${(pwCheck.score / 5) * 100}%` }}
                      />
                    </div>
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      {strengthLabel(pwCheck.score)}
                    </span>
                  </div>
                  {!pwCheck.ok && (
                    <ul className="text-[11px] text-muted-foreground">
                      {pwCheck.failed.map((f) => (
                        <li key={f}>• {f}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {error && <div className="text-xs text-destructive">{error}</div>}
              {info && <div className="text-xs text-primary">{info}</div>}
              <button
                type="submit"
                disabled={loading || !pwCheck.ok}
                className="w-full rounded-full bg-primary py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
              >
                {loading ? "…" : "Update password"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
