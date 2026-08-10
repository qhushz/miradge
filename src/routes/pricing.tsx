import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Check, Zap, Infinity as InfinityIcon } from "lucide-react";
import logoAsset from "@/assets/miradge-logo.asset.json";
import { fetchUsage, type QuotaInfo } from "@/lib/miradge/api";

const PAYPAL_URL = import.meta.env["VITE_PAYPAL_SUBSCRIBE_URL"] as string | undefined;

export const Route = createFileRoute("/pricing")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Pricing — MIRADGE Unlimited for $2/month" },
      {
        name: "description",
        content:
          "Start free with 20 messages, or unlock unlimited MIRADGE chats, images, video and voice for $2 a month via PayPal.",
      },
      { property: "og:title", content: "Pricing — MIRADGE Unlimited for $2/month" },
      {
        property: "og:description",
        content: "20 free messages, or unlimited MIRADGE for $2 a month.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Pricing,
});

function Pricing() {
  const [usage, setUsage] = useState<QuotaInfo | null>(null);

  useEffect(() => {
    fetchUsage().then(setUsage);
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-3xl px-6 py-16">
        <Link to="/" className="mb-12 flex items-center gap-3">
          <img
            src={logoAsset.url}
            alt="MIRADGE"
            className="h-9 w-9 rounded-xl object-cover ring-1 ring-border"
          />
          <span className="text-sm font-bold tracking-[0.25em]">MIRADGE</span>
        </Link>

        <h1 className="text-4xl font-semibold tracking-tight">Stop hitting the wall.</h1>
        <p className="mt-3 max-w-xl text-sm text-muted-foreground">
          MIRADGE is free to use. When you're running hard, two dollars a month removes the leash.
        </p>

        {usage && !usage.unlimited && (
          <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-border bg-secondary/50 px-4 py-1.5 text-xs text-muted-foreground">
            <Zap className="h-3 w-3 text-primary" />
            {usage.lockedUntil
              ? `Locked until ${new Date(usage.lockedUntil).toLocaleTimeString()}`
              : `${usage.used} / ${usage.limit} free messages used`}
          </div>
        )}
        {usage?.unlimited && (
          <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-4 py-1.5 text-xs text-primary">
            <InfinityIcon className="h-3 w-3" /> Unlimited active
          </div>
        )}

        <div className="mt-10 grid gap-5 md:grid-cols-2">
          <div className="rounded-3xl border border-border bg-card/40 p-7">
            <div className="text-xs uppercase tracking-widest text-muted-foreground">Free</div>
            <div className="mt-2 text-3xl font-semibold">$0</div>
            <ul className="mt-6 space-y-3 text-sm text-muted-foreground">
              <Item>20 messages, then a 2-hour cooldown</Item>
              <Item>20 requests per minute</Item>
              <Item>Image, video and voice generation</Item>
              <Item>Saved history when signed in</Item>
            </ul>
            <Link
              to="/"
              className="mt-7 block rounded-full border border-border py-2.5 text-center text-sm font-medium transition hover:bg-secondary"
            >
              Keep chatting
            </Link>
          </div>

          <div className="rounded-3xl border border-primary/50 bg-primary/5 p-7 shadow-[0_0_40px_-20px] shadow-primary/40">
            <div className="text-xs uppercase tracking-widest text-primary">Unlimited</div>
            <div className="mt-2 text-3xl font-semibold">
              $2 <span className="text-sm font-normal text-muted-foreground">/ month</span>
            </div>
            <ul className="mt-6 space-y-3 text-sm text-muted-foreground">
              <Item>No message cap, no 2-hour lock</Item>
              <Item>Priority routing to the fastest engines</Item>
              <Item>Unlimited images, video and voice</Item>
              <Item>Cancel anytime from PayPal</Item>
            </ul>
            {PAYPAL_URL ? (
              <a
                href={PAYPAL_URL}
                target="_blank"
                rel="noreferrer"
                className="mt-7 block rounded-full bg-primary py-2.5 text-center text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
              >
                Subscribe with PayPal
              </a>
            ) : (
              <div className="mt-7 rounded-2xl border border-dashed border-border px-4 py-3 text-center text-xs text-muted-foreground">
                PayPal checkout link not configured yet.
              </div>
            )}
          </div>
        </div>

        <div className="mt-14 flex gap-6 border-t border-border pt-6 text-xs text-muted-foreground">
          <Link to="/" className="hover:text-foreground">
            ← Back to chat
          </Link>
          <Link to="/terms" className="hover:text-foreground">
            Terms
          </Link>
          <Link to="/privacy" className="hover:text-foreground">
            Privacy
          </Link>
        </div>
      </div>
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
