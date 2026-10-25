import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ShieldCheck, ShieldAlert, ArrowLeft, KeyRound, LockKeyhole } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { BrandMark } from "@/components/miradge/BrandMark";

export const Route = createFileRoute("/vault")({
  ssr: false,
  head: () => ({ meta: [{ title: "Safety Vault — MIRADGE" }, { name: "description", content: "Manage API credentials safely in MIRADGE." }] }),
  component: SafetyVault,
});

function SafetyVault() {
  const navigate = useNavigate();
  const [signedIn, setSignedIn] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSignedIn(Boolean(data.session?.user));
      setReady(true);
      if (!data.session?.user) navigate({ to: "/auth", search: { next: "/vault", mode: "login" } as never });
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!alive) return;
      setSignedIn(Boolean(session?.user));
      if (!session?.user) navigate({ to: "/auth", search: { next: "/vault", mode: "login" } as never });
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, [navigate]);

  return (
    <main className="min-h-screen bg-background px-6 py-10 text-foreground">
      <div className="mx-auto max-w-2xl">
        <Link to="/" className="mb-8 inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Back to chat</Link>
        <div className="mb-8 flex items-center gap-3"><BrandMark size={34} motion="idle" tile /><span className="text-sm font-bold tracking-[0.25em]">MIRADGE</span></div>
        <div className="flex items-center gap-3"><div className="rounded-xl border border-primary/30 bg-primary/5 p-3"><LockKeyhole className="h-6 w-6 text-primary" /></div><div><h1 className="text-3xl font-semibold tracking-tight">Safety Vault</h1><p className="mt-1 text-sm text-muted-foreground">Your credentials. Your control.</p></div></div>

        {!ready ? <div className="mt-8 rounded-xl border border-border p-5 text-sm text-muted-foreground">Checking your account…</div> : signedIn && (
          <div className="mt-8 space-y-5">
            <section className="rounded-2xl border border-border bg-card/50 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" /> Vault status</div>
              <p className="mt-2 text-sm text-muted-foreground">The Safety Vault interface is ready for setup, but encrypted credential storage is not connected yet.</p>
              <div className="mt-4 flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4"><ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" /><div><p className="text-sm font-medium">Credential saving is not enabled</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Please do not paste or submit API keys yet. We will enable this only after server-side encryption, account-isolated access controls, and key verification are in place.</p></div></div>
            </section>
            <section className="rounded-2xl border border-border bg-card/50 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="h-4 w-4 text-primary" /> Planned provider keys</div>
              <p className="mt-2 text-sm text-muted-foreground">The vault will support adding a provider key, verifying it with a real test request, showing only a masked fingerprint, replacing it, and permanently deleting it.</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-dashed border-border p-4"><p className="text-sm font-medium">Add API key</p><p className="mt-1 text-xs text-muted-foreground">Disabled until secure storage is configured.</p></div>
                <div className="rounded-xl border border-dashed border-border p-4"><p className="text-sm font-medium">Saved credentials</p><p className="mt-1 text-xs text-muted-foreground">No credentials have been stored by this page.</p></div>
              </div>
            </section>
            <Link to="/pricing" className="inline-flex items-center gap-2 border border-primary px-4 py-2.5 text-sm font-semibold hover:bg-primary/10">View BYO plans</Link>
          </div>
        )}
      </div>
    </main>
  );
}
