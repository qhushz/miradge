import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth/callback")({
  ssr: false,
  component: AuthCallback,
});

function AuthCallback() {
  const navigate = useNavigate();
  const [message, setMessage] = useState("Finishing sign-in…");
  const next =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("next") === "/pricing"
      ? "/pricing"
      : "/";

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
            if (!cancelled) navigate({ to: next, replace: true } as never);
            return;
          }
        }

        // Some providers return an already-established session instead of a code.
        for (let attempt = 0; attempt < 8 && !cancelled; attempt += 1) {
          const { data, error } = await supabase.auth.getSession();
          if (error) throw error;
          if (data.session) {
            if (!cancelled) navigate({ to: next, replace: true } as never);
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
