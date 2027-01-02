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
    <LegalShell title="Privacy Policy" updated="Last updated: 2 January 2027">
      <Section title="In short">
        <ul>
          <li>MIRADGE is an AI assistant that can control your phone and your computer when you ask it to. To do that it needs to see the screen it is working on, hear your voice and move files you choose.</li>
          <li>We use your information to do the job you asked for, keep your account safe and run the service. We do not sell your personal data and we do not use it for advertising.</li>
          <li>You decide: you can say no, withdraw consent, download or correct your data, delete it, or complain to us at any time.</li>
          <li>We handle your data in line with India's Digital Personal Data Protection Act, 2023 and the DPDP Rules, 2025, whose duties are phasing in. This page is the notice we give you under that law.</li>
        </ul>
      </Section>
      <Section title="1. Who is responsible (Data Fiduciary)">
        <p>MIRADGE (miradge.in) is operated by Khush, an individual based in North Rajasthan, India. For privacy questions, requests and grievances contact <a className="text-primary underline" href="mailto:support@miradge.in">support@miradge.in</a> with the subject “Privacy / Grievance”. The operator acts as Grievance Officer.</p>
      </Section>
      <Section title="2. What we collect, and why">
        <ul>
          <li><strong>Account:</strong> email address, sign-in identifiers, basic Google profile details if you use Google sign-in, and the date-of-birth or age confirmation that shows you are 18 or older. Purpose: create and secure your account.</li>
          <li><strong>What you ask and what we reply:</strong> your messages, prompts, files you upload, generated text or images, saved memory, projects and artifacts. Purpose: answer you and keep your saved work.</li>
          <li><strong>Voice:</strong> when you use voice, your speech is turned into text so MIRADGE can act on it. On Android this uses your phone's speech recogniser, which is provided by Google or your phone maker and may process audio on-device or on their servers under their own policy. On Windows a voice model on your PC is used where installed. MIRADGE does not keep recordings of your voice. Replies read aloud are produced by sending the reply text to a text-to-speech provider. Always-listening mode, when you turn it on, shows a visible indicator and you can switch it off at any time.</li>
          <li><strong>What is on the screen while an agent works:</strong> on Android, the text, labels and layout of the screen currently in front of the agent, and sometimes a screenshot, are sent to our server and to the AI provider so the next step can be chosen. On Windows the agent reads window controls and may take a screenshot for the same reason. Purpose: carry out the task you gave. The agent is built not to read or type into password fields and to hand one-time passwords (OTP), captchas, card numbers and PINs back to you to enter yourself. Anything shown on the screen can reach the AI provider, so do not run an agent while sensitive information you do not want processed is visible.</li>
          <li><strong>Task records and learned skills:</strong> your goal, the steps taken, the outcome and short action labels so repeat tasks go faster and so you can review what the agent did. Learned skills keep action names and labels, not screen text.</li>
          <li><strong>Devices:</strong> device name, platform, app version, online status and a pairing token (stored only as a one-way hash) so your phone and PC can work together and you can revoke any device.</li>
          <li><strong>Files you send between your devices:</strong> the file and its name, size and type. See section 4.</li>
          <li><strong>Support traces:</strong> a short technical trace (step names, page paths, error codes, service state and a random install identifier). It is designed never to contain tokens, passwords or the query strings of web addresses. Purpose: find and fix failures.</li>
          <li><strong>Payments:</strong> plan, status, amounts and the payment provider's references. Card and bank details are entered with the payment provider (Razorpay) and are not received or stored by MIRADGE.</li>
          <li><strong>Connected services:</strong> data from services you connect, such as Google, limited to the permissions you approve.</li>
        </ul>
      </Section>
      <Section title="3. Phone permissions in plain words">
        <ul>
          <li><strong>Accessibility service:</strong> lets MIRADGE read what is on the screen and tap, type and scroll for you, only when you ask for a task. It is used for nothing else: not for ads, not for tracking, and not to watch your phone when no task is running.</li>
          <li><strong>Microphone:</strong> only for voice commands you give.</li>
          <li><strong>Display over other apps:</strong> to show the small orb, captions and the thin edge light while a task runs.</li>
          <li><strong>Notifications, foreground service and battery settings:</strong> to keep the agent running reliably and to tell you what it is doing.</li>
          <li><strong>Files and Share:</strong> only the files you choose or share to MIRADGE are read.</li>
        </ul>
        <p>You can switch any permission off in your phone settings at any time. Features that need it will then stop working.</p>
      </Section>
      <Section title="3A. VR mode (miradge.in/vr)">
        <ul>
          <li><strong>Camera:</strong> the camera picture is shown on your screen and used on your device to track your hands. Hand tracking runs in your browser using files hosted by us. Camera images and hand positions are not uploaded, recorded or stored by MIRADGE.</li>
          <li><strong>Motion sensors:</strong> your phone's gyroscope and accelerometer turn the view as you turn your head. Readings stay on your device.</li>
          <li><strong>Microphone:</strong> only if you use voice in VR, as described in section 2.</li>
          <li><strong>What does leave your device:</strong> the text you type to search YouTube, and anything you choose to open or send in a VR window (for example a website, or a question to MIRADGE), which is handled as described elsewhere in this policy.</li>
          <li><strong>Saved on your device only:</strong> VR notes, installed VR apps and settings are kept in your browser's storage. Clearing site data removes them.</li>
          <li>Anyone in view of the camera is visible on your screen. Do not point it at people who have not agreed.</li>
        </ul>
      </Section>
      <Section title="4. Sending files between your phone and PC">
        <p>A file you send goes to a private storage area, is reachable only through a short-lived link given to your own paired receiving device, and is deleted as soon as that device confirms it arrived, or after 24 hours if it is never collected. Files can be up to 25 MB; programs and scripts cannot be sent. We do not open, scan for advertising or use the content of your files to train models.</p>
      </Section>
      <Section title="4A. Multiple AI models and agents">
        <p>Where a feature lets several AI models or agents work on your request, the relevant text and files are sent to each model provider you or the feature selects, under that provider's own terms. If you add your own API key for a provider, it is stored encrypted for your account and used only for your requests. MIRADGE does not sign in to your accounts on other AI websites and does not ask for your passwords to them. You can remove a key at any time and we will delete it.</p>
      </Section>
      <Section title="5. AI providers and other processors">
        <p>To do what you ask, we send the relevant prompt, screen context, files you attach or task details to service providers acting for us, including AI model providers (depending on the feature and the model you choose, for example Google, OpenAI, OpenRouter, DeepSeek and Groq), database and file hosting (Supabase), web hosting (Vercel), text-to-speech (ElevenLabs), payments (Razorpay), email delivery and Google where you connect it. They may only use the data to provide their service to us under their terms. With BYO plans your prompts go to the provider using your own key and that provider's terms also apply. We do not use your content to train our own or third-party models without a separate opt-in from you.</p>
      </Section>
      <Section title="6. Modes">
        <ul>
          <li><strong>Cloud chat:</strong> signed-in conversations are stored so history works across devices. You can delete supported items in the app.</li>
          <li><strong>BYO:</strong> prompts pass through MIRADGE to the provider you chose using your key. BYO chats are not saved as cloud history under the current design. Your key is stored encrypted for your account.</li>
          <li><strong>Local Chat and Local Mode on PC:</strong> run on your device. Updates, sign-in and any cloud feature you use still connect to the internet.</li>
        </ul>
      </Section>
      <Section title="7. Your consent">
        <p>We rely on your consent for the optional features that handle your data in new ways, such as screen reading by an agent, voice, always-listening, file send and connected services, and we ask for it when you first turn each one on. You may withdraw consent at any time as easily as you gave it, by turning the feature or permission off, disconnecting the service, revoking a device, or emailing us. Withdrawing stops future processing for that feature; it does not undo what was lawfully done before. We may also process data without consent where the law allows, for example to meet legal duties or respond to a legal order.</p>
      </Section>
      <Section title="8. How long we keep data">
        <ul>
          <li>Account, chats, memory and saved work: until you delete them or your account.</li>
          <li>Files sent between devices: deleted on receipt, or within 24 hours.</li>
          <li>Support traces: only as long as needed to fix problems.</li>
          <li>Payment and billing records: for the period tax, accounting and other laws require.</li>
          <li>When you delete your account we erase or anonymise your personal data, except what we must keep by law or to settle a dispute, after which it is also removed.</li>
        </ul>
      </Section>
      <Section title="9. Security">
        <p>We use access controls, row-level security on our database, encrypted connections, hashed device tokens, private file storage with short-lived links and approval prompts before risky agent actions. No system is perfectly secure. If a personal data breach occurs that affects you we will tell you and the Data Protection Board of India as the law requires, describing what happened, what data is involved, what we have done and what you can do.</p>
      </Section>
      <Section title="10. Children">
        <p>MIRADGE is for people aged 18 or over. We do not knowingly collect personal data of anyone under 18 and we do not track, profile or advertise to children. If you are a parent or guardian and believe a child has created an account, email us and we will delete it.</p>
      </Section>
      <Section title="11. Your rights">
        <p>Under the DPDP Act you can: ask for a summary of the personal data we hold and how it is used; ask us to correct, complete or update it; ask us to erase it; get your grievance addressed; withdraw consent; and nominate another person to exercise these rights if you die or become unable to. Email <a className="text-primary underline" href="mailto:support@miradge.in">support@miradge.in</a>. We may need to confirm it is you. We aim to acknowledge within 48 hours and resolve within 15 days; the law allows up to 90 days for grievances. If we have not resolved your complaint you may complain to the Data Protection Board of India. Nothing here limits rights that cannot legally be waived.</p>
      </Section>
      <Section title="12. Where data is processed">
        <p>Our providers may process data in India or in other countries. We transfer data only to the extent allowed by Indian law and the Government's notifications and we choose providers that commit to protect it.</p>
      </Section>
      <Section title="13. Changes">
        <p>When we change how we handle personal data we will update this page and its date and, for material changes, tell you in the app or by email and ask for fresh consent where the law requires it.</p>
      </Section>
      <Section title="14. Contact and grievance officer">
        <p>Khush, Grievance Officer, MIRADGE. Email <a className="text-primary underline" href="mailto:support@miradge.in">support@miradge.in</a> with the subject “Privacy / Grievance”.</p>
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
