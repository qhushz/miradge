import { createFileRoute, Link } from "@tanstack/react-router";
import { BrandMark } from "@/components/miradge/BrandMark";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy | MIRADGE" },
      {
        name: "description",
        content:
          "How MIRADGE collects, uses and protects your data: chats, account details, media generation and your rights.",
      },
      { property: "og:title", content: "Privacy Policy | MIRADGE" },
      {
        property: "og:description",
        content: "How MIRADGE collects, uses and protects your data.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Privacy,
});

function Privacy() {
  return (
    <LegalShell title="Privacy Policy" updated="Last updated: January 2026">
      <Section title="1. What we collect">
        <ul>
          <li>
            <strong>Account data</strong> — your email address and, if you use Google sign-in, the
            basic profile your provider shares.
          </li>
          <li>
            <strong>Conversations</strong> — messages, uploaded images and generated media are
            stored only when you are signed in. Guest chats are never written to our database.
          </li>
          <li>
            <strong>Usage data</strong> — message counts and timestamps, used solely to enforce
            rate limits and free-tier quotas.
          </li>
        </ul>
      </Section>
      <Section title="2. How we use it">
        <p>
          We use your data to run MIRADGE: deliver replies, keep your history in sync across
          devices, generate images, video and speech you request, prevent abuse, and process
          subscription payments. We do not sell your data. We do not use your private conversations
          for advertising.
        </p>
      </Section>
      <Section title="3. AI providers">
        <p>
          MIRADGE routes your prompts to third-party model providers to generate responses. Only the
          content needed to answer you is sent. Those providers process it under their own terms.
          Do not paste passwords, financial credentials, or other secrets into any chat.
        </p>
      </Section>
      <Section title="4. Payments">
        <p>
          Subscription payments are handled by the payment provider shown at checkout. We do not
          store your full card or bank details; MIRADGE records subscription status and plan access.
        </p>
      </Section>
      <Section title="5. Retention and deletion">
        <p>
          Your conversations stay until you delete them. Deleting a conversation removes it
          permanently. You can also use the account controls to request full account deletion and
          associated data removal.
        </p>
      </Section>
      <Section title="6. Security">
        <p>
          Data is encrypted in transit and at rest, and row-level security ensures only you can read
          your own conversations. No system is perfect, so please use MIRADGE responsibly.
        </p>
      </Section>
      <Section title="7. Children">
        <p>MIRADGE is currently available only to users 18 and older.</p>
      </Section>
      <Section title="8. Your rights">
        <p>
          You may request access to, correction of, or deletion of your data at any time. Reach out
          through the app and we will respond.
        </p>
      </Section>
      <Section title="9. Changes">
        <p>
          We may update this policy. Material changes will be announced in the app before they take
          effect.
        </p>
      </Section>
    </LegalShell>
  );
}

export function LegalShell({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-2xl px-6 py-16">
        <Link
          to="/"
          className="mb-10 inline-flex items-center gap-3 rounded-full text-foreground transition-opacity hover:opacity-80"
          aria-label="MIRADGE home"
        >
          <BrandMark
            size={42}
            motion="idle"
            tile
            className="rounded-full"
          />
          <span className="text-sm font-bold tracking-[0.25em] text-foreground">MIRADGE</span>
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 text-xs uppercase tracking-widest text-muted-foreground">{updated}</p>
        <div className="mt-10 space-y-8 text-sm leading-relaxed text-muted-foreground">
          {children}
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
          <Link to="/pricing" className="hover:text-foreground">
            Pricing
          </Link>
        </div>
      </div>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <div className="space-y-2 [&_li]:ml-4 [&_li]:list-disc [&_ul]:space-y-1">{children}</div>
    </section>
  );
}
