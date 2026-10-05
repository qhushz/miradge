import { createFileRoute, Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { BrandMark } from "@/components/miradge/BrandMark";

const PRO_MONTHLY_URL = "https://rzp.io/rzp/s2yRgdw";
const PRO_YEARLY_URL = "https://rzp.io/rzp/pZYE4fs";
const MAX_MONTHLY_URL = "https://rzp.io/rzp/TDCCy0tr";
const MAX_YEARLY_URL = "https://rzp.io/rzp/Vr7HCr1o";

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
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-5xl px-6 py-14">
        <Link to="/" className="mb-12 flex items-center gap-3">
          <BrandMark size={34} motion="idle" tile />
          <span className="text-sm font-bold tracking-[0.25em]">MIRADGE</span>
        </Link>

        <h1 className="text-4xl font-semibold tracking-tight">Choose your access.</h1>
        <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
          Your plan controls both capability access and monthly usage credits so MIRADGE stays reliable and sustainable.
        </p>

        <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">

          <Plan
            name="FREE"
            price="₹0"
            detail="every month"
            description="A safe starting allowance for trying the core MIRADGE workspace."
            items={["100 AI requests", "5 image generations", "1 video generation", "30 audio minutes", "3 Deep Research runs", "5 Cowork tasks", "Projects, memory & files"]}
            cta="Start free"
          />


          <Plan
            name="PRO"
            price="₹189"
            detail="per month"
            description="Monthly access with automatic renewal."
            items={["2,500 AI requests / month", "100 image generations", "20 video generations", "300 audio minutes", "50 Deep Research runs", "100 Cowork tasks", "Priority provider routing", "Cancel anytime"]}
            href={PRO_MONTHLY_URL}
            cta="Choose PRO monthly"
          />

          <Plan
            name="PRO"
            price="₹1,814.40"
            detail="per year · 20% off"
            description="Annual PRO access with automatic renewal."
            items={["2,500 AI requests / month", "100 image generations", "20 video generations", "300 audio minutes", "50 Deep Research runs", "100 Cowork tasks", "Priority provider routing", "20% annual saving"]}
            href={PRO_YEARLY_URL}
            cta="Choose PRO yearly"
          />

          <Plan
            name="MAX"
            price="₹699"
            detail="per month"
            description="Maximum access with automatic renewal."
            items={["10,000 AI requests / month", "500 image generations", "100 video generations", "1,500 audio minutes", "200 Deep Research runs", "500 Cowork tasks", "Priority provider routing", "Cancel anytime"]}
            href={MAX_MONTHLY_URL}
            cta="Choose MAX monthly"
          />

          <Plan
            name="MAX"
            price="₹6,710.40"
            detail="per year · 20% off"
            description="Annual MAX access with automatic renewal."
            items={["10,000 AI requests / month", "500 image generations", "100 video generations", "1,500 audio minutes", "200 Deep Research runs", "500 Cowork tasks", "Priority provider routing", "20% annual saving"]}
            href={MAX_YEARLY_URL}
            cta="Choose MAX yearly"
          />
        </div>

        <p className="mt-8 text-center text-[11px] uppercase tracking-widest text-muted-foreground/60">
          Annual plans include the 20% discount. Auto-Pay renews the plan; cancellation remains available.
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
}: {
  name: string;
  price: string;
  detail: string;
  description: string;
  items: string[];
  href?: string;
  cta: string;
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
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="mt-7 block border border-primary bg-primary py-2.5 text-center text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
        >
          {cta}
        </a>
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
