import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth/desktop")({
  ssr: false,
  component: DesktopAuthHandoff,
});

function DesktopAuthHandoff() {
  const [message, setMessage] = useState("Authorizing this desktop…");
  const [error, setError] = useState<string | null>(null);
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const state = params?.get("state") ?? "";
  const challenge = params?.get("challenge") ?? "";

  useEffect(() => {
    let cancelled = false;
    async function handoff() {
      if (!/^[A-Za-z0-9_-]{40,64}$/.test(state) || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
        setError("This desktop sign-in link is invalid. Return to MIRADGE Desktop and try again.");
        return;
      }
      try {
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!data.session?.access_token) {
          throw new Error("Your MIRADGE session is missing. Sign in again from the desktop app.");
        }
        const response = await fetch("/api/agent/desktop-handoff", {
          method: "POST",
          headers: { Authorization: "Bearer " + data.session.access_token, "Content-Type": "application/json" },
          body: JSON.stringify({ codeChallenge: challenge }),
          cache: "no-store",
        });
        const result = await response.json() as { handoffCode?: string; error?: string };
        if (!response.ok || !result.handoffCode) {
          throw new Error(result.error || "MIRADGE could not authorize this desktop.");
        }
        if (cancelled) return;
        setMessage("Sign-in complete. Returning securely to MIRADGE Desktop…");
        const callback = new URL("miradge://auth/callback");
        callback.searchParams.set("state", state);
        callback.searchParams.set("handoff", result.handoffCode);
        window.location.assign(callback.toString());
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Desktop sign-in failed. Try again.");
      }
    }
    void handoff();
    return () => { cancelled = true; };
  }, [state, challenge]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
      <section className="w-full max-w-md rounded-2xl border border-border bg-card/70 p-8 text-center shadow-2xl">
        <div className="mb-4 text-sm font-semibold tracking-[0.3em]">MIRADGE</div>
        <h1 className="text-2xl font-semibold">Connect your desktop</h1>
        <p className="mt-3 text-sm text-muted-foreground">{error ?? message}</p>
        {error ? (
          <a className="mt-6 inline-flex rounded-md border border-border px-4 py-2 text-sm" href={/^[A-Za-z0-9_-]{40,64}$/.test(state) && /^[A-Za-z0-9_-]{43}$/.test(challenge) ? "/auth?desktop=1&state=" + encodeURIComponent(state) + "&challenge=" + encodeURIComponent(challenge) : "/auth"}>Return to sign in</a>
        ) : (
          <p className="mt-6 text-xs text-muted-foreground">This one-time authorization expires in five minutes and can only be used once.</p>
        )}
      </section>
    </main>
  );
}
