import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  createProject,
  createThread,
  deleteThread,
  listProjects,
  listThreads,
  type Project,
  type Thread,
} from "@/lib/miradge/db";
import {
  Plus,
  MessageSquare,
  Trash2,
  PanelLeftClose,
  LogIn,
  LogOut,
  Download,
  Smartphone,
  ShieldCheck,
  Sun,
  Moon,
  FolderKanban,
  Code2,
  MapPinned,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/miradge/auth";
import { useInstallPrompt } from "@/lib/miradge/pwa";
import { BrandMark } from "@/components/miradge/BrandMark";
import { useTheme } from "@/lib/miradge/theme";

export function Sidebar({
  activeId,
  refreshKey,
  open,
  onOpenChange,
  isMobile,
}: {
  activeId: string;
  refreshKey: number;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  isMobile: boolean;
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(() =>
    typeof window === "undefined" ? null : localStorage.getItem("miradge-project-id"),
  );
  const [projectName, setProjectName] = useState("");
  const [showInstall, setShowInstall] = useState(false);
  const [showAuthGate, setShowAuthGate] = useState(false);
  const [authFeature, setAuthFeature] = useState("this feature");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const { installed, install, isIOS } = useInstallPrompt();
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    if (!user) {
      setThreads([]);
      setProjects([]);
      return;
    }
    listProjects().then(setProjects).catch(console.error);
  }, [refreshKey, user]);

  useEffect(() => {
    if (!user) return;
    listThreads(projectId).then(setThreads).catch(console.error);
  }, [refreshKey, activeId, projectId, user]);

  function requireAuth(feature: string) {
    if (user) return true;
    setAuthFeature(feature);
    setShowAuthGate(true);
    return false;
  }

  function selectProject(id: string | null) {
    if (!requireAuth("Projects")) return;
    setProjectId(id);
    if (typeof window !== "undefined") {
      if (id) localStorage.setItem("miradge-project-id", id);
      else localStorage.removeItem("miradge-project-id");
    }
  }

  async function onCreateProject() {
    const name = projectName.trim();
    if (!name || !requireAuth("creating a project")) return;
    const project = await createProject(name);
    setProjects((prev) => [project, ...prev]);
    setProjectName("");
    selectProject(project.id);
  }

  async function onNew() {
    if (!user) {
      const anonId = `anon-${crypto.randomUUID()}`;
      navigate({ to: "/$threadId", params: { threadId: anonId } });
      return;
    }
    const t = await createThread("New Chat", projectId);
    setThreads((prev) => [t, ...prev]);
    navigate({ to: "/$threadId", params: { threadId: t.id } });
  }

  async function onDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    e.preventDefault();
    setDeleteId(id);
  }

  async function confirmDelete() {
    if (!deleteId) return;
    const id = deleteId;
    setDeleteId(null);
    await deleteThread(id);
    const remaining = threads.filter((t) => t.id !== id);
    setThreads(remaining);
    if (id === activeId) {
      const next = remaining[0] ?? (await createThread("New Chat"));
      navigate({ to: "/$threadId", params: { threadId: next.id } });
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
    navigate({ to: "/" });
  }

  async function onInstall() {
    if (isIOS) {
      setShowInstall(true);
      return;
    }
    const r = await install();
    if (r === "unavailable") setShowInstall(true);
  }

  const asideClass = isMobile
    ? `fixed inset-y-0 left-0 z-40 flex h-dvh w-[min(18rem,calc(100vw-2rem))] flex-col border-r border-border bg-card transition-transform duration-300 ${
        open ? "translate-x-0" : "-translate-x-full"
      }`
    : `relative flex h-dvh shrink-0 flex-col border-r border-border bg-card transition-all duration-300 ${
        open ? "w-72" : "w-0 border-r-0 overflow-hidden"
      }`;

  return (
    <>
      {isMobile && open && (
        <div
          className="fixed inset-0 z-30 bg-background/70 backdrop-blur-sm"
          onClick={() => onOpenChange(false)}
        />
      )}
      <aside className={asideClass}>
        <div className="flex items-center justify-between px-4 py-4">
          <Link to="/" className="flex min-w-0 items-center gap-2">
            <BrandMark size={36} tile />
            <div className="truncate text-sm font-bold text-foreground">
              MIRADGE
            </div>
          </Link>
          <button
            onClick={() => onOpenChange(false)}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
            aria-label="Close sidebar"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        <div className="px-3">
          <button
            onClick={onNew}
            className="flex w-full items-center gap-2 rounded-md border border-border bg-secondary/60 px-4 py-2.5 text-sm font-medium text-foreground transition hover:border-primary/60 hover:bg-secondary"
          >
            <Plus className="h-4 w-4" />
            <span>New conversation</span>
          </button>
        </div>

        <div className="miradge-scroll mt-5 flex-1 overflow-y-auto px-2">
          <section className="mb-5">
              <div className="flex items-center justify-between px-3 pb-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Projects
                </div>
                <FolderKanban className="h-3.5 w-3.5 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <button
                  onClick={() => selectProject(null)}
                  className={"flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition " + (!projectId ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground")}
                >
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" />
                  <span className="truncate">All conversations</span>
                </button>
                {projects.map((project) => (
                  <button
                    key={project.id}
                    onClick={() => selectProject(project.id)}
                    className={"flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition " + (projectId === project.id ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground")}
                  >
                    <FolderKanban className="h-3.5 w-3.5 shrink-0 opacity-60" />
                    <span className="truncate">{project.name}</span>
                  </button>
                ))}
              </div>
              <form onSubmit={(e) => { e.preventDefault(); void onCreateProject(); }} className="mt-2 flex gap-1">
                <input
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="New project"
                  className="min-w-0 flex-1 rounded-lg border border-border bg-background/50 px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <button type="submit" className="rounded-lg border border-border px-3 text-sm text-foreground hover:bg-secondary" aria-label="Create project">
                  +
                </button>
              </form>
            </section>

          <section className="mb-5">
            <div className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              MIRADGE modes
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => navigate({ to: "/code" })}
                className="rounded-xl border border-border bg-background/40 p-3 text-left transition hover:border-primary/50 hover:bg-secondary/60"
              >
                <Code2 className="h-4 w-4 text-primary" />
                <div className="mt-2 text-sm font-semibold text-foreground">Code</div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">Build & debug</div>
              </button>
              <button
                type="button"
                onClick={() => navigate({ to: "/maps" })}
                className="rounded-xl border border-border bg-background/40 p-3 text-left transition hover:border-primary/50 hover:bg-secondary/60"
              >
                <MapPinned className="h-4 w-4 text-primary" />
                <div className="mt-2 text-sm font-semibold text-foreground">Maps</div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">Places & routes</div>
              </button>
            </div>
          </section>

          <section className="mb-5">
            <div className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              MIRADGE capabilities
            </div>
            <div className="space-y-1">
              {[
                ["Deep Research", "Search, investigate, synthesize"],
                ["File Intelligence", "Ask questions about your files"],
                ["Artifacts", "Build editable documents and outputs"],
                ["Data Analysis", "Analyze data and run code"],
                ["Computer Agent", "Let MIRADGE operate your computer"],
                ["Connected Apps", "Work with your external tools"],
                ["Memory", "Keep useful context across chats"],
                ["Scheduled Agents", "Run work on a schedule"],
              ].map(([name, description]) => (
                <button
                  key={name}
                  onClick={() => requireAuth(name)}
                  className="w-full rounded-lg px-3 py-2 text-left transition hover:bg-secondary/60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-foreground">{name}</span>
                    {!user && <span className="text-[9px] uppercase tracking-wider text-primary">Sign in</span>}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{description}</div>
                </button>
              ))}
            </div>
          </section>

          <div className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {user ? (projectId ? "Project chats" : "History") : "Guest mode"}
          </div>
          {!user && (
            <div className="mx-3 rounded-2xl border border-border bg-background/40 p-4 text-xs text-muted-foreground">
              Your history isn't being saved.{" "}
              <Link to="/auth" className="text-primary hover:underline">
                Sign in
              </Link>{" "}
              to keep every conversation.
            </div>
          )}
          <div className="space-y-1">
            {threads.map((t) => {
              const active = t.id === activeId;
              return (
                <div
                  key={t.id}
                  className={`group flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition ${
                    active
                      ? "bg-primary/15 text-foreground"
                      : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                  }`}
                >
                  <Link
                    to="/$threadId"
                    params={{ threadId: t.id }}
                    className="flex min-w-0 flex-1 items-center gap-2"
                  >
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" />
                    <span className="truncate">{t.title || "New Chat"}</span>
                  </Link>
                  <button
                    onClick={(e) => onDelete(t.id, e)}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-100 transition hover:bg-secondary hover:text-destructive md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                    aria-label={`Delete ${t.title || "conversation"}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
            {user && threads.length === 0 && (
              <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                No conversations yet
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2 border-t border-border p-3">
          <div className="flex items-center justify-center gap-3 pb-1 text-[10px] text-muted-foreground/70">
            <Link to="/pricing" className="hover:text-foreground">
              Pricing
            </Link>
            <span>·</span>
            <Link to="/terms" className="hover:text-foreground">
              Terms
            </Link>
            <span>·</span>
            <Link to="/privacy" className="hover:text-foreground">
              Privacy
            </Link>
          </div>
          <button
            onClick={toggleTheme}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-muted-foreground transition hover:bg-secondary/60 hover:text-foreground"
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {theme === "dark" ? "Light mode" : "Dark mode"}
          </button>
          {!installed && (
            <button
              onClick={onInstall}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-muted-foreground transition hover:bg-secondary/60 hover:text-foreground"
            >
              <Download className="h-3.5 w-3.5" />
              Download MIRADGE
            </button>
          )}
          {user ? (
            <div className="flex items-center gap-2 rounded-xl px-3 py-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/20 text-[11px] font-bold text-primary">
                {(user.email ?? "?").slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs text-foreground">{user.email}</div>
              </div>
              <Link
                to="/security"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                aria-label="Security settings"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
              </Link>
              <button
                onClick={signOut}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                aria-label="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <Link
              to="/auth"
              className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90"
            >
              <LogIn className="h-3.5 w-3.5" />
              Sign in / Sign up
            </Link>
          )}
        </div>
      </aside>

      {showInstall && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-6 backdrop-blur-sm"
          onClick={() => setShowInstall(false)}
        >
          <div
            className="max-w-sm rounded-3xl border border-border bg-card p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center gap-3">
              <Smartphone className="h-5 w-5 text-primary" />
              <h3 className="text-lg font-semibold">Install MIRADGE</h3>
            </div>
            {isIOS ? (
              <p className="text-sm text-muted-foreground">
                On iPhone: tap the <strong>Share</strong> icon in Safari, then choose{" "}
                <strong>Add to Home Screen</strong>. MIRADGE will launch as a full-screen app.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Open MIRADGE in Chrome or Edge on your phone. Tap the browser menu and choose{" "}
                <strong>Install app</strong> or <strong>Add to Home Screen</strong>.
              </p>
            )}
            <button
              onClick={() => setShowInstall(false)}
              className="mt-5 w-full rounded-full bg-primary py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {showAuthGate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-6 backdrop-blur-sm"
          onClick={() => setShowAuthGate(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <BrandMark size={40} tile className="rounded-xl" />
              <div>
                <h3 className="text-lg font-semibold text-foreground">Unlock {authFeature}</h3>
                <p className="text-xs text-muted-foreground">Guest mode can preview MIRADGE. Sign in to use account-based features.</p>
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <Link
                to="/auth"
                onClick={() => setShowAuthGate(false)}
                className="flex-1 rounded-xl bg-primary px-4 py-2.5 text-center text-sm font-semibold text-primary-foreground hover:bg-primary/90"
              >
                Sign in / Sign up
              </Link>
              <button
                onClick={() => setShowAuthGate(false)}
                className="rounded-xl border border-border px-4 py-2.5 text-sm text-foreground hover:bg-secondary"
              >
                Later
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-6 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <h3 className="text-lg font-semibold text-foreground">Delete conversation?</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              This permanently removes the conversation and its messages.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button onClick={() => setDeleteId(null)} className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-secondary">
                Cancel
              </button>
              <button onClick={confirmDelete} className="rounded-lg bg-destructive px-4 py-2 text-sm font-semibold text-destructive-foreground hover:bg-destructive/90">
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
