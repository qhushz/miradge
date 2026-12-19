import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth/app-complete")({
  ssr: false,
  component: AppComplete,
});

/** Opened inside the Android app after the browser sign-in: turns the one-time handoff into a session here. */
function AppComplete() {
  const [message, setMessage] = useState("Signing you in to the app…");
  useEffect(() => {
    let cancelled = false;
    async function finish() {
      try {
        const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
        const handoffCode = params.get("handoff") ?? "";
        const verifier = params.get("verifier") ?? "";
        window.history.replaceState(null, "", window.location.pathname);
        const response = await fetch("/api/agent/app-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ handoffCode, verifier }),
          cache: "no-store",
        });
        const result = (await response.json()) as { tokenHash?: string; error?: string };
        if (!response.ok || !result.tokenHash) throw new Error(result.error || "Sign-in failed.");
        const { error } = await supabase.auth.verifyOtp({ token_hash: result.tokenHash, type: "magiclink" });
        if (error) throw error;
        if (!cancelled) window.location.replace("/remote");
      } catch (reason) {
        if (!cancelled) setMessage(reason instanceof Error ? reason.message : "Sign-in failed. Try again.");
      }
    }
    void finish();
    return () => { cancelled = true; };
  }, []);
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
      <section className="w-full max-w-md rounded-2xl border border-border bg-card/70 p-8 text-center">
        <div className="mb-4 text-sm font-semibold tracking-[0.3em]">MIRADGE</div>
        <p className="text-sm text-muted-foreground">{message}</p>
        {message.includes("Sign") && message !== "Signing you in to the app…" ? (
          <a className="mt-6 inline-flex rounded-md border border-border px-4 py-2 text-sm" href="/auth">Back to sign in</a>
        ) : null}
      </section>
    </main>
  );
}
