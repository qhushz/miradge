import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Check, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { BrandMark } from "@/components/miradge/BrandMark";

const NORMAL_PLANS = [
  { id: "daily", name: "DAILY", price: "₹19", detail: "per day", description: "Quick access for short-term use.", items: ["300 task credits", "2 image credits", "Chrome Agent", "Desktop/Cowork access", "Video · Coming Soon"], href: "https://rzp.io/rzp/V4aZ1oA" },
  { id: "weekly", name: "WEEKLY", price: "₹119", detail: "per week", description: "More room to build and execute.", items: ["1,800 task credits", "8 image credits", "Chrome Agent", "Desktop/Cowork access", "Video · Coming Soon"], href: "https://rzp.io/rzp/AyVwgBP8" },
  { id: "pro", name: "PRO", price: "₹499", detail: "per month", description: "Full monthly MIRADGE access for serious work.", items: ["7,500 task credits", "40 image credits", "Chrome Agent", "Desktop/Cowork access", "Video · Coming Soon"], href: "https://rzp.io/rzp/8v1bO8Q" },
  { id: "max", name: "MAX", price: "₹799", detail: "per month", description: "Maximum launch access for heavy users.", items: ["12,000 task credits", "70 image credits", "Chrome Agent", "Desktop/Cowork access", "Video · Coming Soon"], href: "https://rzp.io/rzp/1EbGY30" },
];
const BYO_PLANS = [
  { id: "byo_daily", name: "BYO DAILY", price: "₹3", detail: "24 hours", description: "Bring your own supported AI provider API key.", items: ["Use your own provider key", "Pass expires after 24 hours", "Key stays separate from MIRADGE credits", "Provider usage may be billed by provider"], href: "https://rzp.io/rzp/wntw3oAf" },
  { id: "byo_weekly", name: "BYO WEEKLY", price: "₹21", detail: "7 days", description: "Your provider account, with MIRADGE access.", items: ["Use your own provider key", "Pass expires after 7 days", "Manage key in Safety Vault", "Provider usage may be billed by provider"], href: "https://rzp.io/rzp/qJhXnbx" },
  { id: "byo_monthly", name: "BYO MONTHLY", price: "₹84", detail: "one calendar month", description: "A lower-cost access pass using your own API key.", items: ["Use your own provider key", "Expires one calendar month after activation", "Manage key in Safety Vault", "Provider usage may be billed by provider"], href: "https://rzp.io/rzp/6Uwr6JL" },
];

export const Route = createFileRoute("/pricing")({
  ssr: false,
  head: () => ({ meta: [
    { title: "Pricing — MIRADGE" },
    { name: "description", content: "MIRADGE access passes and BYO API plans." },
    { property: "og:title", content: "Pricing — MIRADGE" },
    { property: "og:description", content: "Choose a MIRADGE access plan." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: Pricing,
});

function Pricing() {
  const navigate = useNavigate();
  const [signedIn, setSignedIn] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [mode, setMode] = useState<"normal" | "byo">("normal");
  const [checkoutPlanId, setCheckoutPlanId] = useState<string | null>(null);
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null);
  const [legalAccepted, setLegalAccepted] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("byo") === "success" || params.get("payment") === "success") {
      setCheckoutNotice("Payment return received. Your access and credits activate only after Razorpay's signed payment confirmation is verified.");
      params.delete("byo");
      params.delete("payment");
      const query = params.toString();
      window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
    }
  }, []);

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
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);

  async function choosePlan(href: string, planId?: string) {
    if (!legalAccepted) {
      alert("Please accept the Terms of Service, Privacy Policy and Refund Policy before checkout.");
      return;
    }
    if (!signedIn) {
      navigate({ to: "/auth", search: { next: "/pricing", mode: "signup" } as never });
      return;
    }
    if (!planId) {
      alert("This plan is not configured for secure checkout yet.");
      return;
    }
    setCheckoutPlanId(planId);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token || !data.session?.user?.id) {
        alert("Your session expired. Sign in again before checkout.");
        return;
      }
      const acceptedAt = new Date().toISOString();
      const { error: consentError } = await supabase.from("profiles").upsert({
        id: data.session.user.id,
        terms_accepted_at: acceptedAt,
        legal_documents_version: "2026-11-09",
        updated_at: acceptedAt,
      }, { onConflict: "id" });
      if (consentError) throw new Error("Your agreement could not be recorded. No payment has been started.");
      const endpoint = mode === "byo" ? "/api/byo/checkout" : "/api/plan/checkout";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ plan: planId, legalAccepted: true, legalVersion: "2026-11-09" }),
        cache: "no-store",
      });
      const result = await response.json() as { checkoutUrl?: string; error?: string };
      if (!response.ok || !result.checkoutUrl ||
          (!result.checkoutUrl.startsWith("https://rzp.io/") && !result.checkoutUrl.startsWith("https://checkout.razorpay.com/"))) {
        alert(result.error ?? "Secure checkout could not be prepared. No payment has been started.");
        return;
      }
      window.location.assign(result.checkoutUrl);
    } catch {
      alert("Could not prepare secure checkout. No payment has been started.");
    } finally {
      setCheckoutPlanId(null);
    }
  }

  const plans = mode === "normal" ? NORMAL_PLANS : BYO_PLANS;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-6 py-14">
        <Link to="/" className="mb-12 flex items-center gap-3">
          <BrandMark size={34} motion="idle" tile />
          <span className="text-sm font-bold tracking-[0.25em]">MIRADGE</span>
        </Link>
        <h1 className="text-4xl font-semibold tracking-tight">Choose your access.</h1>
        <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
          Choose standard MIRADGE credits or bring your own AI provider API key for a lower-cost access pass.
        </p>

        {checkoutNotice && <div role="status" className="mt-5 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm text-muted-foreground">{checkoutNotice}</div>}

        <div className="mt-8 inline-flex rounded-xl border border-border bg-card p-1" role="group" aria-label="Pricing type">
          <button type="button" onClick={() => setMode("normal")} aria-pressed={mode === "normal"} className={`rounded-lg px-5 py-2.5 text-sm font-medium transition ${mode === "normal" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>Normal plans</button>
          <button type="button" onClick={() => setMode("byo")} aria-pressed={mode === "byo"} className={`rounded-lg px-5 py-2.5 text-sm font-medium transition ${mode === "byo" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>Bring your own API</button>
        </div>

        {mode === "byo" && (
          <div className="mt-5 flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <div><p className="text-sm font-semibold">Your API key belongs in the Safety Vault</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Verify and save your provider key in Safety Vault. Each BYO checkout is tied to your MIRADGE account, and access activates only after Razorpay confirms payment.</p></div>
            </div>
            <Link to="/vault" className="inline-flex shrink-0 items-center justify-center gap-2 border border-primary px-4 py-2 text-sm font-semibold hover:bg-primary/10"><ShieldCheck className="h-4 w-4" /> Open Safety Vault</Link>
          </div>
        )}

        <label className="mt-7 flex max-w-3xl items-start gap-3 rounded-xl border border-border bg-card/30 p-4 text-xs leading-5 text-muted-foreground">
          <input type="checkbox" checked={legalAccepted} onChange={(event) => setLegalAccepted(event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-primary" />
          <span>I have read and agree to the <Link to="/terms" target="_blank" className="text-primary underline">Terms of Service</Link>, <Link to="/privacy" target="_blank" className="text-primary underline">Privacy Policy</Link> and <Link to="/refund" target="_blank" className="text-primary underline">Refund Policy</Link>. I understand that cancellation stops future renewals but does not automatically refund a completed payment, subject to my rights under applicable law.</span>
        </label>

        <div className={`mt-8 grid gap-4 ${mode === "normal" ? "md:grid-cols-2 lg:grid-cols-4" : "md:grid-cols-3"}`}>
          {plans.map((plan) => (
            <Plan key={plan.name} {...plan} onCheckout={choosePlan} authReady={authReady} checkoutBusy={checkoutPlanId !== null} checkoutPlanId={checkoutPlanId} legalAccepted={legalAccepted} cta={signedIn ? `Get ${plan.name}` : "Sign up to continue"} />
          ))}
        </div>

        {mode === "byo" && <p className="mt-6 text-center text-xs text-muted-foreground">BYO checkout is generated for your account. Access activates only after the signed Razorpay payment confirmation is received.</p>}
        <p className="mt-8 text-center text-[11px] uppercase tracking-widest text-muted-foreground/60">Create and verify your MIRADGE account before checkout. Payments are handled by Razorpay.</p>
        <div className="mt-14 flex flex-wrap gap-6 border-t border-border pt-6 text-xs text-muted-foreground">
          <Link to="/" className="hover:text-foreground">← Back to chat</Link>
          <Link to="/terms" className="hover:text-foreground">Terms</Link>
          <Link to="/privacy" className="hover:text-foreground">Privacy</Link>
          <Link to="/security" className="hover:text-foreground">Security</Link>
          <Link to="/vault" className="hover:text-foreground">Safety Vault</Link>
        </div>
      </div>
    </div>
  );
}

function Plan({ id, planId, name, price, detail, description, items, href, cta, onCheckout, authReady, checkoutBusy, checkoutPlanId, legalAccepted }: {
  id?: string; planId?: string; name: string; price: string; detail: string; description: string; items: string[]; href: string;
  cta: string; onCheckout: (href: string, planId?: string) => void; authReady: boolean; checkoutBusy: boolean; checkoutPlanId: string | null; legalAccepted: boolean;
}) {
  return (
    <div className="flex min-h-[390px] flex-col rounded-2xl border border-border bg-card/40 p-6">
      <div className="text-xs uppercase tracking-widest text-primary">{name}</div>
      <div className="mt-2 text-3xl font-semibold">{price}</div>
      <div className="text-xs text-muted-foreground">{detail}</div>
      <p className="mt-4 text-xs leading-5 text-muted-foreground">{description}</p>
      <ul className="mt-6 flex-1 space-y-3 text-sm text-muted-foreground">
        {items.map((item) => <li key={item} className="flex items-start gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /><span>{item}</span></li>)}
      </ul>
      <button type="button" disabled={!authReady || checkoutBusy || !legalAccepted} onClick={() => onCheckout(href, planId ?? id)} className="mt-7 block w-full border border-primary bg-primary py-2.5 text-center text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-wait disabled:opacity-60">
        {!authReady ? "Checking account…" : checkoutPlanId === (planId ?? id) ? "Preparing secure checkout…" : checkoutBusy ? "Please wait…" : cta}
      </button>
    </div>
  );
}
