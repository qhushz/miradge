import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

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

async function savePendingGoogleSignup(user: { id: string; email?: string | null }) {
  // Only apply signup metadata created by the Google signup form. A normal
  // Google sign-in must never inherit stale DOB/terms from an abandoned signup.
  if (localStorage.getItem("miradge-pending-google-mode") !== "signup") return;

  const dob = localStorage.getItem("miradge-pending-dob");
  const acceptedAt = localStorage.getItem("miradge-pending-terms-accepted");
  if (!dob || !isAtLeast18(dob) || !acceptedAt) {
    await supabase.auth.signOut();
    localStorage.removeItem("miradge-pending-google-mode");
    localStorage.removeItem("miradge-pending-dob");
    localStorage.removeItem("miradge-pending-terms-accepted");
    throw new Error("Google sign-up details are missing or invalid. Please return to sign-up and try again.");
  }

  const { error } = await supabase.from("profiles").upsert(
    {
      id: user.id,
      email: user.email ?? null,
      date_of_birth: dob,
      terms_accepted_at: acceptedAt,
      legal_documents_version: "2026-11-09",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" },
  );
  if (error) throw new Error(`Google account authenticated, but profile setup failed: ${error.message}`);

  localStorage.removeItem("miradge-pending-google-mode");
  localStorage.removeItem("miradge-pending-dob");
  localStorage.removeItem("miradge-pending-terms-accepted");
}

export const Route = createFileRoute("/auth/callback")({
  ssr: false,
  component: AuthCallback,
});

function AuthCallback() {
  const navigate = useNavigate();
  const [message, setMessage] = useState("Finishing sign-in…");
  const requestedNext =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("next") ||
        (() => { try { return localStorage.getItem("miradge-oauth-next") ?? ""; } catch { return ""; } })()
      : "";
  const next =
    requestedNext === "/pricing"
      ? "/pricing"
      : /^\/auth\/desktop\?state=[A-Za-z0-9_-]{40,64}&challenge=[A-Za-z0-9_-]{43}(?:&app=android)?$/.test(requestedNext)
        ? requestedNext
        : "/";

  // The desktop/app handoff target carries a query string, which the router's `to` cannot hold:
  // a full page load keeps it intact (this is what returned people to the chat instead of the app).
  const goNext = () => {
    try { localStorage.removeItem("miradge-oauth-next"); } catch { /* ignore */ }
    if (next.startsWith("/auth/desktop?")) window.location.replace(next);
    else navigate({ to: next, replace: true } as never);
  };

  useEffect(() => {
    let cancelled = false;

    async function finish() {
      try {
        const params = new URLSearchParams(window.location.search);
        const providerError = params.get("error");
        const providerErrorCode = params.get("error_code");
        const providerErrorDescription = params.get("error_description");
        if (providerError) {
          const detail = providerErrorDescription || providerErrorCode || providerError;
          throw new Error(`Google/Supabase rejected sign-in (${providerError}): ${detail}`);
        }
        const code = params.get("code");

        // PKCE OAuth callbacks arrive with a one-time code. Exchange it
        // explicitly before checking storage; otherwise a fast redirect can
        // send the user back to chat with no persisted session.
        if (code) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) throw error;
          if (data.session) {
            await savePendingGoogleSignup(data.session.user);
            if (!cancelled) goNext();
            return;
          }
        }

        // Some providers return an already-established session instead of a code.
        for (let attempt = 0; attempt < 8 && !cancelled; attempt += 1) {
          const { data, error } = await supabase.auth.getSession();
          if (error) throw error;
          if (data.session) {
            await savePendingGoogleSignup(data.session.user);
            if (!cancelled) goNext();
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
        }

        if (!cancelled) {
          setMessage("Sign-in did not create a session. Return to sign in and try Google again.");
        }
      } catch (error) {
        console.error("[MIRADGE auth callback] Session exchange failed", error);
        if (!cancelled) {
          const detail = error instanceof Error ? error.message : "Unknown authentication error";
          setMessage(`Google sign-in failed: ${detail}`);
        }
      }
    }

    finish();

    return () => {
      cancelled = true;
    };
  }, [navigate, next]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background text-foreground">
      <div className="mx-auto max-w-md px-6 text-center">
        <div className="mx-auto h-12 w-12 animate-pulse text-foreground">
          <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
            <path
              d="M50 7 L57.5 42.5 L93 50 L57.5 57.5 L50 93 L42.5 57.5 L7 50 L42.5 42.5 Z"
              fill="currentColor"
            />
          </svg>
        </div>
        <p className="mt-5 text-sm text-muted-foreground">{message}</p>
        {message.startsWith("Google sign-in failed") || message.startsWith("Sign-in did not") ? (
          <a className="mt-5 inline-block underline underline-offset-4" href="/auth">
            Return to sign in
          </a>
        ) : null}
      </div>
    </div>
  );
}
