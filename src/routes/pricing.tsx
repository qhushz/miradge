import { createFileRoute, Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { BrandMark } from "@/components/miradge/BrandMark";

const DAILY_URL = "https://rzp.io/rzp/V4aZ1oA";
const WEEKLY_URL = "https://rzp.io/rzp/AyVwgBP8";
const PRO_MONTHLY_URL = "https://rzp.io/rzp/8v1bO8Q";
const MAX_MONTHLY_URL = "https://rzp.io/rzp/1EbGY30";

export const Route = createFileRoute("/pricing")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Pricing — MIRADGE" },
      {
        name: "description",
        content: "MIRADGE access passes and monthly plans.",
      },
      { property: "og:title", content: "Pricing — MIRADGE" },
      { property: "og:description", content: "Choose a MIRADGE access plan." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Pricing,
});

function Pricing() {
  const navigate = useNavigate();
  const [signedIn, setSignedIn] = useState(false);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSignedIn(Boolean(data.session?.user));
      setAuthReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (alive) setSignedIn(Boolean(session?.user));
    });
    return () => {
      alive = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  function choosePlan(href: string) {
    if (!signedIn) {
      try { sessionStorage.setItem("miradge-pending-checkout", href); } catch {}
      navigate({ to: "/auth", search: { next: "/pricing", mode: "signup" } as never });
      return;
    }
    window.open(href, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-5xl px-6 py-14">
        <Link to="/" className="mb-12 flex items-center gap-3">
          <BrandMark size={34} motion="idle" tile />
          <span className="text-sm font-bold tracking-[0.25em]">MIRADGE</span>
        </Link>

        <h1 className="text-4xl font-semibold tracking-tight">Choose your access.</h1>
        <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
          Plans use explicit server-side entitlements and monthly allowances so MIRADGE can scale without exposing users or API spend.
        </p>

        <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Plan name="DAILY" price="₹19" detail="per day" description="Quick access for short-term use." items={["300 task credits", "2 image credits", "Chrome Agent", "Desktop/Cowork access", "Video · Coming Soon"]} href={DAILY_URL} onCheckout={choosePlan} authReady={authReady} signedIn={signedIn} cta={signedIn ? "Get DAILY" : "Sign up to get DAILY"} />
          <Plan name="WEEKLY" price="₹119" detail="per week" description="More room to build and execute." items={["1,800 task credits", "8 image credits", "Chrome Agent", "Desktop/Cowork access", "Video · Coming Soon"]} href={WEEKLY_URL} onCheckout={choosePlan} authReady={authReady} signedIn={signedIn} cta={signedIn ? "Get WEEKLY" : "Sign up to get WEEKLY"} />
          <Plan name="PRO" price="₹499" detail="per month" description="Full monthly MIRADGE access for serious work." items={["7,500 task credits", "40 image credits", "Chrome Agent", "Desktop/Cowork access", "Video · Coming Soon"]} href={PRO_MONTHLY_URL} onCheckout={choosePlan} authReady={authReady} signedIn={signedIn} cta={signedIn ? "Get PRO" : "Sign up to get PRO"} />
          <Plan name="MAX" price="₹799" detail="per month" description="Maximum launch access for heavy users." items={["12,000 task credits", "70 image credits", "Chrome Agent", "Desktop/Cowork access", "Video · Coming Soon"]} href={MAX_MONTHLY_URL} onCheckout={choosePlan} authReady={authReady} signedIn={signedIn} cta={signedIn ? "Get MAX" : "Sign up to get MAX"} />
        </div>

        <p className="mt-8 text-center text-[11px] uppercase tracking-widest text-muted-foreground/60">
          Create and verify your MIRADGE account before checkout. Payments are handled by Razorpay.
        </p>

        <div className="mt-14 flex gap-6 border-t border-border pt-6 text-xs text-muted-foreground">
          <Link to="/" className="hover:text-foreground">← Back to chat</Link>
          <Link to="/terms" className="hover:text-foreground">Terms</Link>
          <Link to="/privacy" className="hover:text-foreground">Privacy</Link>
          <Link to="/security" className="hover:text-foreground">Security</Link>
        </div>
      </div>
    </div>
  );
}

function Plan({
  name,
  price,
  detail,
  description,
  items,
  href,
  cta,
  onCheckout,
  authReady,
  signedIn,
}: {
  name: string;
  price: string;
  detail: string;
  description: string;
  items: string[];
  href?: string;
  cta: string;
  onCheckout: (href: string) => void;
  authReady: boolean;
  signedIn: boolean;
}) {
  return (
    <div className="flex min-h-[390px] flex-col rounded-2xl border border-border bg-card/40 p-6">
      <div className="text-xs uppercase tracking-widest text-primary">{name}</div>
      <div className="mt-2 text-3xl font-semibold">{price}</div>
      <div className="text-xs text-muted-foreground">{detail}</div>
      <p className="mt-4 text-xs leading-5 text-muted-foreground">{description}</p>

      <ul className="mt-6 flex-1 space-y-3 text-sm text-muted-foreground">
        {items.map((item) => (
          <Item key={item}>{item}</Item>
        ))}
      </ul>

      {href ? (
        <button
          type="button"
          disabled={!authReady}
          onClick={() => onCheckout(href)}
          className="mt-7 block w-full border border-primary bg-primary py-2.5 text-center text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-wait disabled:opacity-60"
        >
          {!authReady ? "Checking account…" : cta}
        </button>
      ) : (
        <div className="mt-7 border border-dashed border-border px-4 py-3 text-center text-xs text-muted-foreground">
          Checkout link not configured yet.
        </div>
      )}
    </div>
  );
}

function Item({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
      <span>{children}</span>
    </li>
  );
}
