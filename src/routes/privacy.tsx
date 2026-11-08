import { createFileRoute, Link } from "@tanstack/react-router";
import { BrandMark } from "@/components/miradge/BrandMark";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy | MIRADGE" },
      { name: "description", content: "How MIRADGE handles account data, conversations, connected services, AI providers, payments and privacy requests." },
      { property: "og:title", content: "Privacy Policy | MIRADGE" },
      { property: "og:description", content: "How MIRADGE handles your information." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Privacy,
});

function Privacy() {
  return (
    <LegalShell title="Privacy Policy" updated="Last updated: 9 November 2026">
      <Section title="1. Who operates MIRADGE">
        <p>MIRADGE (miradge.in) is an individually operated online service operated by Khush, based in North Rajasthan, India. For privacy questions, data requests and grievances, contact <a className="text-primary underline" href="mailto:support@miradge.in">support@miradge.in</a>. This regional description is not a postal service address.</p>
      </Section>
      <Section title="2. Information we handle">
        <ul>
          <li><strong>Account information:</strong> email address, authentication identifiers, date-of-birth eligibility information and basic Google profile information when you choose Google sign-in.</li>
          <li><strong>Conversations and content:</strong> messages, files, prompts, generated media and related records depending on the feature and mode you use.</li>
          <li><strong>Usage and device information:</strong> service activity, timestamps, usage counters, technical logs and device/agent pairing information needed to operate, secure and troubleshoot MIRADGE.</li>
          <li><strong>Payments:</strong> plan, payment status, transaction and payment-provider references. Payment processing is handled by the provider shown at checkout; MIRADGE does not ask you to send full card or bank credentials in chat.</li>
          <li><strong>Connected services:</strong> information needed to provide integrations you explicitly connect, such as Google services. The permissions and data available depend on the connection and scopes you authorize.</li>
        </ul>
      </Section>
      <Section title="3. How modes and features handle data">
        <ul>
          <li><strong>Normal cloud chat:</strong> signed-in conversations may be stored in MIRADGE's cloud database so that chat history and related features work across sessions. You can use available account controls to delete supported records.</li>
          <li><strong>Bring Your Own (BYO):</strong> prompts are processed through MIRADGE's service and forwarded to the selected provider using the key you save. BYO chats are not saved as MIRADGE cloud conversation history under the current implementation. Do not interpret this as meaning that prompts never pass through MIRADGE servers or that the selected provider does not retain or process them.</li>
          <li><strong>Local Chat:</strong> local chat history and model processing are designed to run on your own device. Desktop agent pairing, cloud tasks, updates or connected features may still communicate with online services where those features are used. We do not promise that every desktop diagnostic or network request is offline.</li>
          <li><strong>Image generation and AI tools:</strong> prompts, uploaded content and necessary context may be sent to the model or tool provider used to fulfil your request.</li>
          <li><strong>Gmail and Google integrations:</strong> when you connect Google, MIRADGE processes the data and permissions needed for the actions you authorize, such as reading, drafting or sending email. Disconnect the integration and review Google account permissions when you no longer want access.</li>
          <li><strong>Memory, projects, artifacts and scheduled tasks:</strong> information you save or ask MIRADGE to process may be stored to provide those features. Review and delete available saved items using the controls provided in the product.</li>
        </ul>
      </Section>
      <Section title="4. Why we use information">
        <p>We use information to authenticate accounts, provide chat and agent features, maintain saved work, fulfil image and other AI requests, operate integrations you connect, process subscriptions, enforce usage limits, prevent abuse, maintain security, troubleshoot failures and respond to support or legal requests.</p>
      </Section>
      <Section title="5. AI and other service providers">
        <p>To provide requested features, MIRADGE may send relevant prompts, files, account or task metadata to third-party AI model providers, cloud/database hosts, payment processors, email providers, Google and other service providers. Each provider processes data under its own terms and privacy practices. Provider retention and model-training practices may differ. Check the provider's terms before submitting sensitive information.</p>
      </Section>
      <Section title="6. Payments and subscriptions">
        <p>Payments are processed by the payment provider displayed at checkout. MIRADGE receives transaction references and plan/payment status needed to activate and administer access. Provider fees, billing records and payment data may be subject to that provider's own privacy policy.</p>
      </Section>
      <Section title="7. Retention and deletion">
        <p>We retain information for as long as reasonably needed to provide the service, maintain account and payment records, enforce agreements, resolve disputes, meet legal obligations and protect the service. Deleting an item in the app may not immediately remove every backup, provider copy, payment record or legally required record. Account deletion requests are handled through the available account controls or by contacting support; we will process them subject to applicable law and technical/provider limitations.</p>
      </Section>
      <Section title="8. Security">
        <p>We use access controls and security measures intended to protect information. No internet service or storage system can be guaranteed completely secure. This policy does not promise a particular encryption certification, security standard or absolute protection. Protect your account credentials and avoid submitting passwords, API secrets, financial credentials or other highly sensitive information in chat.</p>
      </Section>
      <Section title="9. Children and eligibility">
        <p>MIRADGE is intended for people aged 18 or older. Do not create an account if you are under 18.</p>
      </Section>
      <Section title="10. Your choices and rights">
        <p>Depending on applicable law, you may have rights to request access, correction, deletion, grievance redressal or other remedies concerning your personal data. You can use available account controls or email <a className="text-primary underline" href="mailto:support@miradge.in">support@miradge.in</a>. We may need to verify your identity before responding. Nothing in this policy limits rights that cannot legally be waived.</p>
      </Section>
      <Section title="11. International processing">
        <p>Some service providers may process information in locations outside your state or country. Where applicable, we take steps required by relevant data-protection law for such processing.</p>
      </Section>
      <Section title="12. Changes">
        <p>We may update this policy as MIRADGE changes. We will update the date above and, where required, provide notice or request renewed consent for material changes.</p>
      </Section>
      <Section title="13. Contact and grievance">
        <p>For privacy requests, complaints or grievances, email <a className="text-primary underline" href="mailto:support@miradge.in">support@miradge.in</a> with the subject “Privacy / Grievance”. We aim to acknowledge complaints within 48 hours and address them within the period required by applicable law.</p>
      </Section>
    </LegalShell>
  );
}

export function LegalShell({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-2xl px-6 py-16">
        <Link to="/" className="mb-10 inline-flex items-center gap-3 rounded-full text-foreground transition-opacity hover:opacity-80" aria-label="MIRADGE home">
          <BrandMark size={42} motion="idle" tile className="rounded-full" />
          <span className="text-sm font-bold tracking-[0.25em] text-foreground">MIRADGE</span>
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 text-xs uppercase tracking-widest text-muted-foreground">{updated}</p>
        <div className="mt-10 space-y-8 text-sm leading-relaxed text-muted-foreground">{children}</div>
        <div className="mt-14 flex flex-wrap gap-6 border-t border-border pt-6 text-xs text-muted-foreground">
          <Link to="/" className="hover:text-foreground">← Back to chat</Link>
          <Link to="/terms" className="hover:text-foreground">Terms</Link>
          <Link to="/privacy" className="hover:text-foreground">Privacy</Link>
          <Link to="/refund" className="hover:text-foreground">Refund Policy</Link>
          <Link to="/pricing" className="hover:text-foreground">Pricing</Link>
        </div>
      </div>
    </div>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="space-y-2"><h2 className="text-base font-semibold text-foreground">{title}</h2><div className="space-y-2 [&_li]:ml-4 [&_li]:list-disc [&_ul]:space-y-1">{children}</div></section>;
}
