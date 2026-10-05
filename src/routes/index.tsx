import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight, Brain, CheckCircle2, Globe2, ShieldCheck, Sparkles } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { createThread, listThreads } from "@/lib/miradge/db";
import { BrandMark } from "@/components/miradge/BrandMark";

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    links: [{ rel: "icon", href: "/miradge.svg", type: "image/svg+xml" }],
    meta: [
      { title: "MIRADGE — Your AI Operating Layer" },
      {
        name: "description",
        content: "Understand the goal. Plan the work. Execute it.",
      },
      { property: "og:title", content: "MIRADGE — Your AI Operating Layer" },
      {
        property: "og:description",
        content: "Understand the goal. Plan the work. Execute it.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Landing,
});

function Landing() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!active) return;

      if (data.user) {
        try {
          const pendingDob = localStorage.getItem("miradge-pending-dob");
          if (pendingDob) {
            const dob = new Date(\`\${pendingDob}T00:00:00\`);
            const today = new Date();
            let age = today.getFullYear() - dob.getFullYear();
            const month = today.getMonth() - dob.getMonth();
            if (month < 0 || (month === 0 && today.getDate() < dob.getDate())) age -= 1;
            if (age < 18) {
              await supabase.auth.signOut();
              localStorage.removeItem("miradge-pending-dob");
              navigate({ to: "/auth", replace: true });
              return;
            }
            await supabase.from("profiles").upsert(
              {
                id: data.user.id,
                email: data.user.email ?? null,
                date_of_birth: pendingDob,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "id" },
            );
            localStorage.removeItem("miradge-pending-dob");
          }

          const threads = await listThreads();
          const target = threads[0] ?? (await createThread("New Chat"));
          navigate({ to: "/\$threadId", params: { threadId: target.id }, replace: true });
          return;
        } catch (error) {
          console.error(error);
        }
      }

      setChecking(false);
    })();

    return () => {
      active = false;
    };
  }, [navigate]);

  function enterGuest() {
    const anonId = \`anon-\${crypto.randomUUID()}\`;
    navigate({ to: "/\$threadId", params: { threadId: anonId } });
  }

  if (checking) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background text-foreground">
        <div className="text-center">
          <BrandMark size={96} motion="intro" tile className="mx-auto" />
          <div className="mt-5 text-sm font-bold tracking-[0.28em]">MIRADGE</div>
          <div className="mt-2 text-xs uppercase tracking-[0.18em] text-muted-foreground">
            Initializing your operating layer
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="relative min-h-dvh overflow-hidden bg-background text-foreground">
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_50%_20%,rgba(255,255,255,0.08),transparent_38%)]" />
      <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Link to="/" className="flex items-center gap-3">
          <BrandMark size={40} motion="idle" tile />
          <div>
            <div className="text-sm font-bold tracking-[0.28em]">MIRADGE</div>
            <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              AI operating layer
            </div>
          </div>
        </Link>
        <nav className="flex items-center gap-2">
          <Link to="/pricing" className="rounded-full border border-border bg-background/60 px-4 py-2 text-xs font-semibold hover:bg-secondary">
            Pricing
          </Link>
          <Link to="/auth" className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90">
            Sign in
          </Link>
        </nav>
      </header>

      <section className="relative z-10 mx-auto flex min-h-[calc(100dvh-80px)] max-w-6xl flex-col items-center justify-center px-5 pb-20 pt-10 text-center sm:px-8">
        <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-border bg-background/50 px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-muted-foreground backdrop-blur">
          <Sparkles className="h-3.5 w-3.5 text-primary" />
          Understand · Plan · Execute
        </div>

        <h1 className="max-w-5xl text-5xl font-semibold tracking-[-0.04em] sm:text-6xl lg:text-8xl">
          Stop playing with toys.
          <br />
          <span className="text-muted-foreground">Build with leverage.</span>
        </h1>

        <p className="mt-7 max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">
          MIRADGE is the operating layer between an idea and the work.
          Research. Code. Create. Browse. Remember. Execute.
        </p>

        <div className="mt-9 flex w-full max-w-md flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={enterGuest}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-primary px-6 py-3.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
          >
            Deploy Guest Vector
            <ArrowRight className="h-4 w-4" />
          </button>
          <Link
            to="/auth"
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-border bg-background/50 px-6 py-3.5 text-sm font-semibold backdrop-blur transition hover:bg-secondary"
          >
            Enter the Boardroom
          </Link>
        </div>

        <div className="mt-12 grid w-full max-w-4xl gap-3 text-left sm:grid-cols-3">
          {[
            [Brain, "Reason", "Multi-model reasoning with deliberate fallbacks."],
            [Globe2, "Act", "Browser, desktop, files, code and connected tools."],
            [ShieldCheck, "Protect", "Permissions, usage controls and audit-minded execution."],
          ].map(([Icon, title, body]) => (
            <div key={String(title)} className="rounded-2xl border border-border bg-card/40 p-5 backdrop-blur">
              <Icon className="h-4 w-4 text-primary" />
              <div className="mt-4 text-sm font-semibold">{title}</div>
              <div className="mt-1 text-xs leading-5 text-muted-foreground">{String(body)}</div>
              <CheckCircle2 className="mt-4 h-3.5 w-3.5 text-muted-foreground" />
            </div>
          ))}
        </div>

        <div className="mt-10 text-[10px] uppercase tracking-[0.22em] text-muted-foreground/60">
          MIRADGE is an execution system, not another chat tab.
        </div>
      </section>
    </main>
  );
}
