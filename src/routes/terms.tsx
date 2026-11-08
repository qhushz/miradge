import { createFileRoute } from "@tanstack/react-router";
import { LegalShell, Section } from "./privacy";

export const Route = createFileRoute("/terms")({
  head: () => ({ meta: [
    { title: "Terms of Service | MIRADGE" },
    { name: "description", content: "Terms governing access to and use of MIRADGE." },
    { property: "og:title", content: "Terms of Service | MIRADGE" },
    { property: "og:description", content: "The rules for using MIRADGE." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: Terms,
});

function Terms() {
  return (
    <LegalShell title="Terms of Service" updated="Last updated: 9 November 2026">
      <Section title="1. Operator and contact">
        <p>MIRADGE (miradge.in) is an individually operated online service operated by Khush, based in North Rajasthan, India. Support and grievance contact: <a className="text-primary underline" href="mailto:support@miradge.in">support@miradge.in</a>. This regional description is not a postal service address.</p>
      </Section>
      <Section title="2. Acceptance and eligibility">
        <p>By creating an account, purchasing a plan or using MIRADGE, you agree to these Terms of Service, our <a className="text-primary underline" href="/privacy">Privacy Policy</a> and <a className="text-primary underline" href="/refund">Refund Policy</a>. You must be at least 18 years old. If you do not agree, do not use the service. Your statutory consumer and data-protection rights are not waived by accepting these terms.</p>
      </Section>
      <Section title="3. Accounts and security">
        <p>You are responsible for keeping your credentials and API keys secure and for activity under your account. Provide accurate account information and promptly notify support of suspected unauthorized access. Guest chats may not be saved to cloud history.</p>
      </Section>
      <Section title="4. Service and feature availability">
        <p>MIRADGE provides AI chat, image generation, browser and desktop agent capabilities, local chat, connected integrations, memory, projects, artifacts and task/scheduling features as made available in the product. Features may depend on device compatibility, third-party services, permissions, model/provider availability, plan limits and network connectivity. We may modify, suspend or discontinue features where reasonably necessary, subject to applicable law.</p>
      </Section>
      <Section title="5. Acceptable use">
        <ul>
          <li>Do not use MIRADGE for unlawful activity, harassment, threats, exploitation or infringement of others' rights.</li>
          <li>Do not generate sexual content involving minors or non-consensual intimate imagery.</li>
          <li>Do not upload malware, attempt unauthorized access, scrape or overload the service, reverse engineer restricted components, or interfere with infrastructure.</li>
          <li>Do not impersonate another person or MIRADGE, resell access without permission, or use agents to perform actions you are not authorized to take.</li>
          <li>You are responsible for reviewing agent actions before allowing consequential actions such as sending messages, changing files, making purchases or modifying external accounts.</li>
        </ul>
        <p>We may restrict or suspend access for abuse or security reasons, subject to applicable law and any rights you may have.</p>
      </Section>
      <Section title="6. Plans, credits and usage">
        <p>Available plans, prices, included credits, duration and limits are displayed on the Pricing page or at checkout. Usage may be subject to rate limits, provider limits, fair-use controls and technical safeguards. BYO plans require your own supported provider key; the provider may charge you separately for its API usage. A MIRADGE BYO access fee does not pay the provider's charges.</p>
      </Section>
      <Section title="7. Payments, renewal and cancellation">
        <p>Payments are processed by the payment provider shown at checkout. The plan duration and any renewal terms displayed during checkout govern the purchase. You may cancel a subscription or recurring authorization using the available MIRADGE or payment-provider controls, as applicable, to prevent future charges. Cancellation does not itself reverse a completed payment. Check the confirmation and payment-provider instructions to verify cancellation.</p>
      </Section>
      <Section title="8. Refunds and statutory rights">
        <p>All payments made to MIRADGE are final and non-refundable as a general policy. A change of mind, non-use, dissatisfaction, or a cancellation request after a successful payment does not by itself create a voluntary refund entitlement. This policy does not exclude, restrict or waive any refund, chargeback, replacement, compensation or other remedy that must be provided under applicable law, or any remedy required where a payment was unauthorized, duplicated, incorrectly charged or the service was not provided as legally required. See the separate <a className="text-primary underline" href="/refund">Refund Policy</a>.</p>
      </Section>
      <Section title="9. AI output and user responsibility">
        <p>AI-generated text, code, images, plans and agent actions may be inaccurate, incomplete, biased or unsafe. Verify important outputs before relying on them, especially for legal, medical, financial, employment, security or safety decisions. You remain responsible for prompts, instructions, files you provide and actions you authorize.</p>
      </Section>
      <Section title="10. Content and permissions">
        <p>You retain rights you hold in your inputs. You authorize MIRADGE and the providers it uses to process your content as needed to operate the features you request. Rights in generated output may also be affected by the terms of the underlying model or tool provider. Do not submit content you lack permission to use.</p>
      </Section>
      <Section title="11. Third-party services">
        <p>MIRADGE may rely on third-party AI providers, cloud hosting, databases, payment processors, Google and other services. Their services may be subject to separate terms, availability limits and privacy practices. MIRADGE is not responsible for independent third-party outages or policy changes, except where applicable law requires otherwise.</p>
      </Section>
      <Section title="12. Availability, warranties and liability">
        <p>MIRADGE is provided on an “as available” basis. To the extent permitted by law, we do not warrant uninterrupted or error-free operation or that AI output will be correct. Nothing in these Terms excludes liability or consumer remedies that cannot legally be excluded. To the extent permitted by law, MIRADGE will not be liable for indirect or consequential losses; any limitation of liability applies only to the extent enforceable under applicable law.</p>
      </Section>
      <Section title="13. Changes and termination">
        <p>We may update these Terms and will update the date above. Where a change materially affects your rights or requires renewed consent, we will provide notice and request acceptance before you continue with the affected activity. You may stop using MIRADGE and cancel future renewals at any time.</p>
      </Section>
      <Section title="14. Contact and grievances">
        <p>Contact <a className="text-primary underline" href="mailto:support@miradge.in">support@miradge.in</a> for support or complaints. We aim to acknowledge grievances within 48 hours and address them within the period required by applicable law.</p>
      </Section>
    </LegalShell>
  );
}
