import { createFileRoute } from "@tanstack/react-router";
import { LegalShell, Section } from "./privacy";

export const Route = createFileRoute("/refund")({
  head: () => ({ meta: [
    { title: "Refund Policy | MIRADGE" },
    { name: "description", content: "MIRADGE payment finality, cancellation and statutory refund rights." },
  ] }),
  component: Refund,
});

function Refund() {
  return (
    <LegalShell title="Refund Policy" updated="Last updated: 9 November 2026">
      <Section title="1. General policy">
        <p>All payments made to MIRADGE are final and non-refundable as a general policy. Once a payment is successfully completed, a change of mind, failure to use the service, dissatisfaction or a request made shortly after payment does not by itself qualify for a voluntary refund.</p>
      </Section>
      <Section title="2. Cancellation">
        <p>You may cancel a subscription or recurring payment authorization through the available MIRADGE or payment-provider controls, as applicable. Cancellation is intended to stop future renewal charges; it does not automatically refund a payment that has already completed. The timing and effectiveness of cancellation may depend on the payment method and provider. Keep the cancellation confirmation for your records.</p>
      </Section>
      <Section title="3. Exceptions required by law">
        <p>Nothing in this policy limits or excludes rights or remedies that cannot legally be excluded. Where applicable law requires a refund or other remedy—including in cases such as an unauthorized or duplicate charge, an incorrect amount, or a failure to provide the purchased service as legally required—MIRADGE will review the issue and provide the remedy required by law.</p>
      </Section>
      <Section title="4. Report a payment issue">
        <p>Email <a className="text-primary underline" href="mailto:support@miradge.in">support@miradge.in</a> from your account email with the payment date, plan, amount and payment-provider reference. Do not email full card numbers, passwords or API keys. We may request reasonable information to locate and verify the transaction.</p>
      </Section>
      <Section title="5. Contact">
        <p>MIRADGE is individually operated by Khush, based in North Rajasthan, India. Support and grievance contact: <a className="text-primary underline" href="mailto:support@miradge.in">support@miradge.in</a>.</p>
      </Section>
    </LegalShell>
  );
}
