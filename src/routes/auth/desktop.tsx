import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth/desktop")({
  ssr: false,
  component: DesktopAuthHandoff,
});

function DesktopAuthHandoff() {
  const [message, setMessage] = useState("Authorizing this desktop…");
  const [error, setError] = useState<string | null>(null);
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const state = params?.get("state") ?? "";
  const codeChallenge = params?.get("challenge") ?? "";
  const forApp = params?.get("app") === "android";
  const [appLink, setAppLink] = useState<string | null>(null);

  const authorizeDesktop = useCallback(async (cancelled: () => boolean = () => false) => {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (!data.session?.access_token) {
      throw new Error("Your MIRADGE session is missing. Sign in again from the desktop app.");
    }
    const response = await fetch(forApp ? "/api/agent/app-handoff" : "/api/agent/desktop-handoff", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + data.session.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(forApp ? { codeChallenge, state } : { codeChallenge }),
      cache: "no-store",
    });
    const result = await response.json() as { handoffCode?: string; error?: string };
    if (!response.ok || !result.handoffCode) {
      throw new Error(result.error || "MIRADGE could not authorize this desktop.");
    }
    if (cancelled()) return;
    const callback = new URL(forApp ? "miradgeapp://auth/callback" : "miradge://auth/callback");
    callback.searchParams.set("state", state);
    callback.searchParams.set("handoff", result.handoffCode);
    if (forApp) {
      setAppLink(callback.toString());
      setMessage("Signed in. Opening the MIRADGE app…");
    } else {
      setMessage("Sign-in complete. Returning securely to MIRADGE Desktop…");
    }
    window.location.assign(callback.toString());
  }, [codeChallenge, state, forApp]);

  useEffect(() => {
    let cancelled = false;
    async function handoff() {
      if (!/^[A-Za-z0-9_-]{40,64}$/.test(state) || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) {
        setError("This desktop sign-in link is invalid. Return to MIRADGE Desktop and try again.");
        return;
      }
      try {
        const { data: assurance, error: assuranceError } =
          await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (assuranceError) throw assuranceError;
        if (assurance?.nextLevel === "aal2" && assurance.nextLevel !== assurance.currentLevel) {
          const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
          if (factorsError) throw factorsError;
          const factor =
            factors?.totp?.find((item) => item.status === "verified") ??
            factors?.phone?.find((item) => item.status === "verified");
          if (!factor) throw new Error("MIRADGE requires two-factor verification, but no verified factor is available.");
          if (!cancelled) {
            setMfaFactorId(factor.id);
            setMessage(
              factor.factor_type === "phone"
                ? "Enter the one-time code sent to your phone."
                : "Enter the 6-digit code from your authenticator app.",
            );
          }
          return;
        }
        await authorizeDesktop(() => cancelled);
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Desktop sign-in failed. Try again.");
      }
    }
    void handoff();
    return () => { cancelled = true; };
  }, [state, codeChallenge, authorizeDesktop]);

  async function verifyMfa(event: React.FormEvent) {
    event.preventDefault();
    if (!mfaFactorId || mfaCode.trim().length < 6) return;
    setError(null);
    try {
      const { data: mfaChallenge, error: challengeError } =
        await supabase.auth.mfa.challenge({ factorId: mfaFactorId });
      if (challengeError) throw challengeError;
      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId: mfaFactorId,
        challengeId: mfaChallenge.id,
        code: mfaCode.trim(),
      });
      if (verifyError) throw verifyError;
      setMfaFactorId(null);
      setMessage("Verification complete. Authorizing this desktop…");
      await authorizeDesktop();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "MIRADGE could not verify that code. Try again.");
    }
  }

  const returnToSignIn =
    /^[A-Za-z0-9_-]{40,64}$/.test(state) && /^[A-Za-z0-9_-]{43}$/.test(codeChallenge)
      ? "/auth?desktop=1&state=" + encodeURIComponent(state) + "&challenge=" + encodeURIComponent(codeChallenge) + (forApp ? "&app=android" : "")
      : "/auth";

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
      <section className="w-full max-w-md rounded-2xl border border-border bg-card/70 p-8 text-center shadow-2xl">
        <div className="mb-4 text-sm font-semibold tracking-[0.3em]">MIRADGE</div>
        <h1 className="text-2xl font-semibold">{forApp ? "Connect the MIRADGE app" : "Connect your desktop"}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{error ?? message}</p>
        {mfaFactorId ? (
          <form onSubmit={verifyMfa} className="mt-6 space-y-3 text-left">
            <label className="block text-xs font-medium text-foreground" htmlFor="desktopMfaCode">Verification code</label>
            <input
              id="desktopMfaCode"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              required
              value={mfaCode}
              onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, ""))}
              placeholder="123456"
              className="w-full rounded-md border border-border bg-background/60 px-4 py-3 text-center text-sm tracking-[0.5em] text-foreground"
            />
            <button
              type="submit"
              disabled={mfaCode.trim().length < 6}
              className="w-full rounded-md bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              Verify and connect desktop
            </button>
          </form>
        ) : appLink && !error ? (
          <a className="mt-6 inline-flex rounded-md bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground" href={appLink}>
            Open the MIRADGE app
          </a>
        ) : error ? (
          <a className="mt-6 inline-flex rounded-md border border-border px-4 py-2 text-sm" href={returnToSignIn}>
            Return to sign in
          </a>
        ) : (
          <p className="mt-6 text-xs text-muted-foreground">This one-time authorization expires in five minutes and can only be used once.</p>
        )}
      </section>
    </main>
  );
}
