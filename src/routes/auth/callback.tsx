import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth/callback")({
  ssr: false,
  component: AuthCallback,
});

function AuthCallback() {
  const navigate = useNavigate();
  const next = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("next") === "/pricing" ? "/pricing" : "/";

  useEffect(() => {
    let cancelled = false;

    async function finish() {
      // Supabase OAuth can return with the session already persisted.
      // If the provider/broker needs one tick to settle, give it a short retry.
      for (let attempt = 0; attempt < 5 && !cancelled; attempt += 1) {
        const { data } = await supabase.auth.getSession();
        if (data.session) {
          navigate({ to: next, replace: true } as never);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (!cancelled) navigate({ to: "/auth", replace: true });
    }

    finish().catch(() => {
      if (!cancelled) navigate({ to: "/auth", replace: true });
    });

    return () => {
      cancelled = true;
    };
  }, [navigate, next]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background text-foreground">
      <div className="text-center">
        <div className="mx-auto h-12 w-12 animate-pulse text-foreground">
          <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
            <path
              d="M50 7 L57.5 42.5 L93 50 L57.5 57.5 L50 93 L42.5 57.5 L7 50 L42.5 42.5 Z"
              fill="currentColor"
            />
          </svg>
        </div>
        <p className="mt-5 text-sm text-muted-foreground">Finishing sign-in…</p>
      </div>
    </div>
  );
}
