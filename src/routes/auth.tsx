import { createFileRoute, useNavigate, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { guardAuthAttempt } from "@/lib/miradge/auth-guard";
import { BrandMark } from "@/components/miradge/BrandMark";
import { checkPassword, strengthLabel, MIN_PASSWORD_LENGTH } from "@/lib/miradge/password";
import { checkPwnedPassword } from "@/lib/miradge/pwned-password";

export const Route = createFileRoute("/auth")({
  ssr: false,
  component: AuthLayout,
});

// /auth/callback and /auth/desktop are children of this route: without an Outlet they rendered this login
// page instead of running, so Google/app/PC sign-in never completed and only the site session was created.
function AuthLayout() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return path.replace(/\/+$/, "") === "/auth" ? <AuthPage /> : <Outlet />;
}

const inputClass =
  "w-full rounded-md border border-border bg-background/60 px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none";

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">(() => new URLSearchParams(typeof window !== "undefined" ? window.location.search : "").get("mode") === "signup" ? "signup" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("oauth_error");
  });
  const [info, setInfo] = useState<string | null>(null);
  const desktopParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const desktopState = desktopParams?.get("state") ?? "";
  const desktopChallenge = desktopParams?.get("challenge") ?? "";
  const appAndroid = desktopParams?.get("app") === "android";
  const appSuffix = appAndroid ? "&app=android" : "";
  const desktopSignIn = desktopParams?.get("desktop") === "1" && /^[A-Za-z0-9_-]{40,64}$/.test(desktopState) && /^[A-Za-z0-9_-]{43}$/.test(desktopChallenge);
  function continueAfterSignIn() {
    if (desktopSignIn) {
      window.location.assign("/auth/desktop?state=" + encodeURIComponent(desktopState) + "&challenge=" + encodeURIComponent(desktopChallenge) + appSuffix);
      return;
    }
    const inApp = (window as unknown as { MiradgeAndroid?: unknown }).MiradgeAndroid;
    navigate({ to: inApp ? "/remote" : "/pricing" });
  }
  const [accepted, setAccepted] = useState(() => {
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    return params.get("mode") === "signup" &&
      Boolean(window.localStorage.getItem("miradge-pending-terms-accepted"));
  });
  const [dateOfBirth, setDateOfBirth] = useState(() => {
    if (typeof window === "undefined") return "";
    const params = new URLSearchParams(window.location.search);
    return params.get("mode") === "signup"
      ? window.localStorage.getItem("miradge-pending-dob") ?? ""
      : "";
  });
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");

  const pwCheck = checkPassword(password, email);

  function isAtLeast18(value: string): boolean {
    if (!value) return false;
    const dob = new Date(`${value}T00:00:00`);
    if (Number.isNaN(dob.getTime())) return false;
    const today = new Date();
    let age = today.getFullYear() - dob.getFullYear();
    const month = today.getMonth() - dob.getMonth();
    if (month < 0 || (month === 0 && today.getDate() < dob.getDate())) age -= 1;
    return age >= 18;
  }

  async function saveProfile(user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> }) {
    const dob = typeof user.user_metadata?.date_of_birth === "string" ? user.user_metadata.date_of_birth : null;
    if (!dob) return;
    const acceptedAt = typeof user.user_metadata?.legal_accepted_at === "string"
      ? user.user_metadata.legal_accepted_at
      : undefined;
    const legalVersion = typeof user.user_metadata?.legal_documents_version === "string"
      ? user.user_metadata.legal_documents_version
      : undefined;
    const { error } = await supabase.from("profiles").upsert(
      {
        id: user.id,
        email: user.email ?? email,
        date_of_birth: dob,
        terms_accepted_at: acceptedAt ?? (accepted ? new Date().toISOString() : undefined),
        legal_documents_version: legalVersion,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    );
    if (error) throw error;
  }

  /** After a password login, finish the second factor when the account has one. */
  async function completeMfaOrEnter() {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.nextLevel === "aal2" && aal.nextLevel !== aal.currentLevel) {
      const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
      if (factorsError) throw factorsError;
      const factor =
        factors?.totp?.find((item) => item.status === "verified") ??
        factors?.phone?.find((item) => item.status === "verified");
      if (factor) {
        setMfaFactorId(factor.id);
        setInfo(
          factor.factor_type === "phone"
            ? "Enter the one-time code sent to your phone."
            : "Enter the 6-digit code from your authenticator app.",
        );
        return;
      }
    }
    continueAfterSignIn();
  }

  async function verifyMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaFactorId) return;
    setError(null);
    setLoading(true);
    try {
      const { data: challenge, error: cErr } = await supabase.auth.mfa.challenge({
        factorId: mfaFactorId,
      });
      if (cErr) throw cErr;
      const { error: vErr } = await supabase.auth.mfa.verify({
        factorId: mfaFactorId,
        challengeId: challenge.id,
        code: mfaCode.trim(),
      });
      if (vErr) throw vErr;
      continueAfterSignIn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      if (mode === "forgot") {
        await guardAuthAttempt("reset", email);
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (error) throw error;
        setInfo("If that email exists, a reset link is on its way.");
      } else if (mode === "signup") {
        if (!dateOfBirth || !isAtLeast18(dateOfBirth)) throw new Error("MIRADGE is currently available only to users 18 or older.");
        if (!accepted) throw new Error("Please accept the Terms, Privacy Policy and Refund Policy first.");
        if (!pwCheck.ok) throw new Error(`Password too weak: ${pwCheck.failed.join(", ")}.`);
        const breachCheck = await checkPwnedPassword(password);
        if (breachCheck.status === "pwned") {
          throw new Error("This password appears in known breach data. Choose a different password.");
        }
        if (breachCheck.status === "unavailable") {
          throw new Error("MIRADGE couldn't verify this password against breach data. Please retry; your password was not submitted.");
        }
        await guardAuthAttempt("signup", email);
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: desktopSignIn ? `${window.location.origin}/auth/callback?next=${encodeURIComponent("/auth/desktop?state=" + desktopState + "&challenge=" + desktopChallenge + appSuffix)}` : `${window.location.origin}/auth/callback`, data: { date_of_birth: dateOfBirth, legal_accepted_at: new Date().toISOString(), legal_documents_version: "2026-11-09" } },
        });
        if (error) throw error;
        setInfo("Check your inbox and verify your email — then sign in.");
        setMode("signin");
        setPassword("");
      } else {
        // A normal password sign-in is not a pending Google signup flow.
        localStorage.removeItem("miradge-pending-google-mode");
        localStorage.removeItem("miradge-pending-dob");
        localStorage.removeItem("miradge-pending-terms-accepted");
        await guardAuthAttempt("signin", email);
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) {
          if (/confirm/i.test(error.message)) {
            throw new Error("Verify your email first — check your inbox for the link.");
          }
          throw error;
        }
        if (data.user) await saveProfile(data.user);
        if (data.user && !data.user.email_confirmed_at) {
          await supabase.auth.signOut();
          throw new Error("Verify your email first — check your inbox for the link.");
        }
        await completeMfaOrEnter();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function resendVerification() {
    setError(null);
    setInfo(null);
    try {
      await guardAuthAttempt("signup", email);
      const { error } = await supabase.auth.resend({
        type: "signup",
        email,
        options: { emailRedirectTo: desktopSignIn ? `${window.location.origin}/auth/callback?next=${encodeURIComponent("/auth/desktop?state=" + desktopState + "&challenge=" + desktopChallenge + appSuffix)}` : `${window.location.origin}/auth/callback` },
      });
      if (error) throw error;
      setInfo("Verification email sent again.");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function google() {
    setError(null);
    try {
      // Google refuses to sign in inside an app's embedded web view, so the Android app opens the same
      // sign-in page in the phone's browser and comes back here signed in.
      const nativeApp = (window as unknown as { MiradgeAndroid?: { signInInBrowser?: (mode: string) => void } }).MiradgeAndroid;
      if (nativeApp?.signInInBrowser && !desktopSignIn) {
        nativeApp.signInInBrowser(mode === "signup" ? "signup" : "signin");
        return;
      }
      if (mode === "signup") {
        if (!dateOfBirth || !isAtLeast18(dateOfBirth)) {
          throw new Error("MIRADGE is currently available only to users 18 or older.");
        }
        if (!accepted) {
          throw new Error("Please accept the Terms, Privacy Policy and Refund Policy first.");
        }
        localStorage.setItem("miradge-pending-dob", dateOfBirth);
        localStorage.setItem("miradge-pending-google-mode", "signup");
        localStorage.setItem("miradge-pending-terms-accepted", new Date().toISOString());
      } else {
        localStorage.removeItem("miradge-pending-google-mode");
        localStorage.removeItem("miradge-pending-dob");
        localStorage.removeItem("miradge-pending-terms-accepted");
      }

      await guardAuthAttempt(mode === "signup" ? "signup" : "signin", "google-oauth");
      try {
        if (desktopSignIn) localStorage.setItem("miradge-oauth-next", "/auth/desktop?state=" + desktopState + "&challenge=" + desktopChallenge + appSuffix);
        else localStorage.removeItem("miradge-oauth-next");
      } catch { /* storage unavailable: falls back to the normal site sign-in */ }
      setLoading(true);
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          // Plain callback URL (always on the allow-list); the app/desktop target travels in this browser's storage.
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (error) throw error;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed. Please try again.");
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="w-full max-w-md">
        <Link to="/" className="mb-10 flex items-center justify-center gap-3">
          <BrandMark size={42} motion="idle" tile />
          <div className="text-lg font-semibold tracking-[0.32em]">MIRADGE</div>
        </Link>

        <div className="rounded-2xl border border-border bg-card/60 p-7 shadow-2xl backdrop-blur">
          {mfaFactorId ? (
            <>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                Two-factor check
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Enter the 6-digit code from your authenticator app.
              </p>
              <form onSubmit={verifyMfa} className="mt-6 space-y-3">
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="123456"
                  className={`${inputClass} text-center tracking-[0.5em]`}
                />
                {error && <div className="text-xs text-destructive">{error}</div>}
                <button
                  type="submit"
                  disabled={loading || mfaCode.length !== 6}
                  className="w-full rounded-md bg-primary py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                >
                  {loading ? "…" : "Verify"}
                </button>
              </form>
            </>
          ) : (
            <>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                {mode === "signin"
                  ? "Return to the fire."
                  : mode === "signup"
                    ? "Claim your place."
                    : "Reset your password."}
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {mode === "signin"
                  ? "Sign in to save every conversation to your empire."
                  : mode === "signup"
                    ? "Create an account to save your history across devices."
                    : "We'll email you a secure link to set a new password."}
              </p>

              {mode !== "forgot" && (
                <>
                  <button
                    onClick={google}
                    className="mt-6 flex w-full items-center justify-center gap-3 rounded-md border border-border bg-secondary/60 px-4 py-2.5 text-sm font-medium text-foreground transition hover:border-primary/60 hover:bg-secondary"
                  >
                    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
                      <path
                        fill="#EA4335"
                        d="M12 10.2v3.9h5.5c-.24 1.5-1.7 4.4-5.5 4.4-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.9 3.7 14.7 2.7 12 2.7 6.9 2.7 2.8 6.9 2.8 12S6.9 21.3 12 21.3c6.9 0 9.4-4.8 9.4-8.6 0-.6-.1-1-.1-1.4H12z"
                      />
                    </svg>
                    {loading ? "Connecting to Google…" : "Continue with Google"}
                  </button>

                  <div className="my-5 flex items-center gap-3 text-[10px] uppercase tracking-widest text-muted-foreground">
                    <div className="h-px flex-1 bg-border" />
                    or email
                    <div className="h-px flex-1 bg-border" />
                  </div>
                </>
              )}

              <form onSubmit={onSubmit} className={mode === "forgot" ? "mt-6 space-y-3" : "space-y-3"}>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@empire.com"
                  className={inputClass}
                />
                {mode === "signup" && (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-foreground">Date of birth</label>
                    <input
                      type="date"
                      min="1940-01-01"
                      max="2026-12-31"
                      required
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className={inputClass}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Used to determine age eligibility. MIRADGE currently requires users 18+.
                    </p>
                  </div>
                )}

                {mode !== "forgot" && (
                  <input
                    type="password"
                    required
                    minLength={mode === "signup" ? MIN_PASSWORD_LENGTH : 1}
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    className={inputClass}
                  />
                )}

                {mode === "signup" && password.length > 0 && (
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

                {mode === "signup" && (
                  <label className="flex items-start gap-2 pt-1 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={accepted}
                      onChange={(e) => setAccepted(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    />
                    <span>
                      I agree to the{" "}
                      <Link to="/terms" className="text-primary hover:underline">
                        Terms &amp; Conditions
                      </Link>{" "}
                      and{" "}
                      <Link to="/privacy" className="text-primary hover:underline">
                        Privacy Policy
                      </Link>{" "}and{" "}
                      <Link to="/refund" className="text-primary hover:underline">
                        Refund Policy
                      </Link>
                      .
                    </span>
                  </label>
                )}
                {error && <div className="text-xs text-destructive">{error}</div>}
                {info && <div className="text-xs text-primary">{info}</div>}
                <button
                  type="submit"
                  disabled={
                    loading ||
                    (mode === "signup" && (!accepted || !pwCheck.ok || !isAtLeast18(dateOfBirth)))
                  }
                  className="w-full rounded-md bg-primary py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                >
                  {loading
                    ? "…"
                    : mode === "signin"
                      ? "Sign in"
                      : mode === "signup"
                        ? "Create account"
                        : "Send reset link"}
                </button>
              </form>

              <div className="mt-5 space-y-2 text-center text-xs text-muted-foreground">
                {mode === "signin" && (
                  <>
                    <div>
                      No account?{" "}
                      <button
                        onClick={() => setMode("signup")}
                        className="text-primary hover:underline"
                      >
                        Create one
                      </button>
                    </div>
                    <div className="flex items-center justify-center gap-3">
                      <button
                        onClick={() => {
                          setMode("forgot");
                          setError(null);
                          setInfo(null);
                        }}
                        className="hover:text-foreground"
                      >
                        Forgot password?
                      </button>
                      <span>·</span>
                      <button onClick={resendVerification} className="hover:text-foreground">
                        Resend verification
                      </button>
                    </div>
                  </>
                )}
                {mode === "signup" && (
                  <div>
                    Already registered?{" "}
                    <button
                      onClick={() => setMode("signin")}
                      className="text-primary hover:underline"
                    >
                      Sign in
                    </button>
                  </div>
                )}
                {mode === "forgot" && (
                  <button onClick={() => setMode("signin")} className="text-primary hover:underline">
                    Back to sign in
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        <div className="mt-6 text-center text-xs text-muted-foreground">
          <Link to="/" className="hover:text-foreground">
            ← Continue as guest (history won't be saved)
          </Link>
        </div>
      </div>
    </div>
  );
}
