import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, BrainCircuit, Code2, Search, FolderKanban, ShieldCheck, Cable } from "lucide-react";

export const Route = createFileRoute("/about")({
  ssr: false,
  head: () => ({ meta: [{ title: "About MIRADGE" }, { name: "description", content: "About MIRADGE: an AI agent from India that controls your phone and PC by voice, with a 360° VR workspace, chat, image creation and research." }] }),
  component: AboutPage,
});

function AboutPage() {
  const capabilities = [
    { icon: BrainCircuit, title: "AI chat", text: "Reasoning, image understanding, multimodal prompts, and selectable response personalities." },
    { icon: Search, title: "Research", text: "Research workflows designed to distinguish evidence, current information, and uncertainty." },
    { icon: Code2, title: "Code & execution", text: "A dedicated code workspace for building and debugging projects." },
    { icon: FolderKanban, title: "Workspace & memory", text: "Projects, project files, and saved memories for relevant context." },
    { icon: Cable, title: "Connected tools", text: "Google integrations and connected-app controls, subject to the scopes and APIs enabled for your account." },
    { icon: ShieldCheck, title: "Security & privacy", text: "Account security controls and information about how MIRADGE handles data." },
  ];
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-background/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-4 sm:px-6">
          <Link to="/settings" className="flex h-9 w-9 items-center justify-center rounded-xl border border-border hover:bg-secondary" aria-label="Back to settings"><ArrowLeft className="h-4 w-4" /></Link>
          <div><h1 className="text-lg font-semibold tracking-tight">About MIRADGE</h1><p className="text-xs text-muted-foreground">The AI operating layer for focused work.</p></div>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <section className="rounded-3xl border border-border bg-card p-6 sm:p-8">
          <div className="text-xs font-semibold uppercase tracking-[0.28em] text-primary">MIRADGE</div>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Stop playing with toys. Build empires.</h2>
          <p className="mt-4 max-w-2xl text-sm leading-7 text-muted-foreground">MIRADGE brings AI chat, research, coding, workspace context, and connected tools into one place. The goal is practical leverage: clear reasoning, useful execution, and honest reporting of what did and did not complete.</p>
          <div className="mt-5 flex flex-wrap gap-2"><Link to="/" className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Open chat</Link><Link to="/settings" className="rounded-xl border border-border px-4 py-2.5 text-sm hover:bg-secondary">Profile & settings</Link></div>
        </section>
        <section className="mt-6 grid gap-3 sm:grid-cols-2">
          {capabilities.map(({ icon: Icon, title, text }) => <article key={title} className="rounded-2xl border border-border bg-card p-5"><Icon className="h-5 w-5 text-primary" /><h3 className="mt-3 font-semibold">{title}</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">{text}</p></article>)}
        </section>
        <p className="mt-6 text-xs leading-5 text-muted-foreground">Capabilities can depend on your plan, connected accounts, permissions, and enabled provider configuration. MIRADGE should show a clear status when a tool is unavailable rather than imply that work succeeded.</p>
      </main>
    </div>
  );
}
