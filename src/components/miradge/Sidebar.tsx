import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  createProject,
  createThread,
  deleteProject,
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
  Search,
  Mail,
  HardDrive,
  CalendarDays,
  CheckCircle2,
  Unplug,
  Cable,
  ChevronUp,
  Settings2,
  CreditCard,
  Palette,
  KeyRound,
  AlarmClock,
  CalendarClock,
  Monitor,
  Shield,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/miradge/auth";
import { useInstallPrompt } from "@/lib/miradge/pwa";
import { BrandMark } from "@/components/miradge/BrandMark";
import { useTheme } from "@/lib/miradge/theme";
import { fetchUsage, type QuotaInfo } from "@/lib/miradge/api";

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
  const profileDisplayName = String(user?.user_metadata?.display_name ?? user?.user_metadata?.full_name ?? user?.user_metadata?.name ?? user?.email ?? "MIRADGE");
  const profileUsername = typeof user?.user_metadata?.username === "string" ? user.user_metadata.username : "";
  const profileAvatarUrl = typeof user?.user_metadata?.avatar_url === "string" ? user.user_metadata.avatar_url : "";
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadSearch, setThreadSearch] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(() =>
    typeof window === "undefined" ? null : localStorage.getItem("miradge-project-id"),
  );
  const [projectName, setProjectName] = useState("");
  const [showInstall, setShowInstall] = useState(false);
  const [showAuthGate, setShowAuthGate] = useState(false);
  const [authFeature, setAuthFeature] = useState("this feature");
  const [googleConnected, setGoogleConnected] = useState(false);
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [googleScopes, setGoogleScopes] = useState<string[]>([]);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleNotice, setGoogleNotice] = useState<string | null>(null);
  const googleCanCompose = googleScopes.includes("https://www.googleapis.com/auth/gmail.compose") ||
    googleScopes.includes("https://mail.google.com/");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteProjectId, setDeleteProjectId] = useState<string | null>(null);
  const [projectDeleteError, setProjectDeleteError] = useState<string | null>(null);
  const [usage, setUsage] = useState<QuotaInfo | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [backgroundPickerOpen, setBackgroundPickerOpen] = useState(false);
  const [selectedChatBackground, setSelectedChatBackground] = useState<"default" | "ember" | "forest" | "crimson" | "aurora" | "redcream" | "incognito">(() => {
    if (typeof window === "undefined") return "default";
    const stored = window.localStorage.getItem("miradge-chat-background");
    return stored === "ember" || stored === "forest" || stored === "crimson" || stored === "aurora" || stored === "redcream" || stored === "incognito" ? stored : "default";
  });
  const [personaPickerOpen, setPersonaPickerOpen] = useState(false);
  const [selectedPersona, setSelectedPersona] = useState("default");
  const [preferredMode, setPreferredMode] = useState<"chat" | "cowork">(() =>
    typeof window !== "undefined" && localStorage.getItem("miradge-mode") === "cowork" ? "cowork" : "chat",
  );
  const { installed, install, isIOS } = useInstallPrompt();
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    const stored = window.localStorage.getItem("miradge-persona");
    const allowed = ["default", "coach", "sprinter", "operator", "analyst", "mirror", "scholar", "closer", "realist"];
    setSelectedPersona(stored && allowed.includes(stored) ? stored : "default");
  }, []);

  const normalizedThreadSearch = threadSearch.trim().toLowerCase();
  const visibleThreads = threads.filter((thread) =>
    (thread.title || "New Chat").toLowerCase().includes(normalizedThreadSearch),
  );

  useEffect(() => {
    if (!user) {
      setThreads([]);
      setProjects([]);
      return;
    }
    listProjects().then(setProjects).catch(console.error);
  }, [refreshKey, user]);

  useEffect(() => {
    let cancelled = false;
    if (!user) {
      setThreads([]);
      return;
    }
    // Do not reload history just because the active chat changed. Also ignore
    // stale responses if the user switches projects while a query is pending.
    listThreads(projectId)
      .then((items) => { if (!cancelled) setThreads(items); })
      .catch((error) => { if (!cancelled) console.error("[MIRADGE history]", error); });
    return () => { cancelled = true; };
  }, [refreshKey, projectId, user]);

  useEffect(() => {
    let cancelled = false;
    if (!user) {
      setUsage(null);
      return;
    }
    const loadUsage = async () => {
      const next = await fetchUsage();
      if (!cancelled) setUsage(next);
    };
    void loadUsage();
    const interval = window.setInterval(loadUsage, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [user, refreshKey]);

  useEffect(() => {
    const status = (() => {
      try {
        const value = window.sessionStorage.getItem("miradge-google-status");
        if (value) window.sessionStorage.removeItem("miradge-google-status");
        return value;
      } catch { return null; }
    })();
    const messages: Record<string, string> = {
      connected: "Google connected. You can now draft Gmail and review your inbox.",
      denied: "Google access was cancelled. Connect again and approve the requested permissions to use Gmail.",
      invalid_client: "Google rejected the OAuth client (invalid_client). Verify GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel belong to the same Google OAuth client.",
      redirect_uri_mismatch: "Google rejected the callback URL. Add the exact MIRADGE callback URL shown in the OAuth request to the Authorized redirect URIs for this client.",
      invalid_grant: "Google rejected the authorization grant. Start Connect again; if it repeats, verify the client secret and callback URL.",
      token_exchange_failed: "Google could not finish authorization. Check the OAuth client ID, client secret, and authorized redirect URI in Google Cloud Console.",
      no_refresh_token: "Google did not provide a refresh token. Disconnect any old MIRADGE Google connection, then connect again and approve access.",
      no_access_token: "Google did not return an access token. Please connect again.",
      not_configured: "Google OAuth is missing server configuration. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel.",
      state_error: "MIRADGE could not verify the Google connection state. Start Connect again.",
      callback_error: "Google returned an incomplete authorization response. Start Connect again.",
      save_error: "Google authorized the account, but MIRADGE couldn't save the connection. Check the Google connection table and server credentials.",
      error: "Google connection failed. Check the OAuth credentials and authorized callback URL, then retry.",
    };
    if (status && messages[status]) setGoogleNotice(messages[status]);
  }, []);

  useEffect(() => {
    if (!user) {
      setGoogleConnected(false);
      setGoogleEmail(null);
      setGoogleScopes([]);
      return;
    }
    (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      try {
        const response = await fetch("/api/integrations/google", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) return;
        const status = await response.json() as { connected?: boolean; email?: string | null; scopes?: string[] };
        setGoogleConnected(Boolean(status.connected));
        setGoogleEmail(status.email ?? null);
        setGoogleScopes(Array.isArray(status.scopes) ? status.scopes : []);
      } catch {
        // Keep the sidebar usable if the integration status endpoint is unavailable.
      }
    })();
  }, [refreshKey, user]);

  async function connectGoogle() {
    if (!requireAuth("Google apps")) return;
    setGoogleLoading(true);
    setGoogleNotice(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Your session expired. Sign in again.");
      const response = await fetch("/api/integrations/google", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await response.json().catch(() => ({})) as { url?: string; error?: string };
      if (!response.ok || !body.url) throw new Error(body.error ?? "Could not start Google connection.");
      window.location.assign(body.url);
    } catch (err) {
      console.error("[MIRADGE Google connect]", err);
      setGoogleNotice(err instanceof Error ? err.message : "Could not start Google connection. Retry or check Vercel environment variables.");
      setGoogleLoading(false);
    }
  }

  async function disconnectGoogle() {
    if (!user) return;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    setGoogleLoading(true);
    try {
      await fetch("/api/integrations/google", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      setGoogleConnected(false);
      setGoogleEmail(null);
      setGoogleScopes([]);
      setGoogleNotice("Google disconnected.");
    } finally {
      setGoogleLoading(false);
    }
  }

  function requireAuth(feature: string) {
    if (user) return true;
    setAuthFeature(feature);
    setShowAuthGate(true);
    return false;
  }

  function openWorkspace(tab: string) {
    if (typeof window !== "undefined") localStorage.setItem("miradge-workspace-tab", tab);
    navigate({ to: "/workspace" });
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

  function onDeleteProject(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    e.preventDefault();
    setProjectDeleteError(null);
    setDeleteProjectId(id);
  }

  async function confirmDeleteProject() {
    const id = deleteProjectId;
    if (!id) return;

    setProjectDeleteError(null);
    try {
      await deleteProject(id);
      setProjects((prev) => prev.filter((project) => project.id !== id));
      if (projectId === id) {
        setProjectId(null);
        if (typeof window !== "undefined") localStorage.removeItem("miradge-project-id");
      }
      setDeleteProjectId(null);
    } catch (error) {
      console.error("[MIRADGE project delete]", error);
      setProjectDeleteError("Couldn't delete this project. Check your connection and try again.");
    }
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
            className="flex w-full items-center gap-2 rounded-xl border border-border bg-secondary/60 px-4 py-2.5 text-sm font-medium text-foreground transition hover:border-primary/60 hover:bg-secondary"
          >
            <Plus className="h-4 w-4" />
            <span>New chat</span>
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
                  <div
                    key={project.id}
                    className={"group flex items-center gap-1 rounded-lg " + (projectId === project.id ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground")}
                  >
                    <button
                      type="button"
                      onClick={() => selectProject(project.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition"
                    >
                      <FolderKanban className="h-3.5 w-3.5 shrink-0 opacity-60" />
                      <span className="truncate">{project.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(event) => onDeleteProject(project.id, event)}
                      className="mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-80 transition hover:bg-secondary hover:text-destructive"
                      title="Delete project"
                      aria-label={`Delete project ${project.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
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
                onClick={() => {
                  if (requireAuth("MIRADGE CODE")) navigate({ to: "/code" });
                }}
                className="rounded-xl border border-border bg-background/40 p-3 text-left transition hover:border-primary/50 hover:bg-secondary/60"
              >
                <Code2 className="h-4 w-4 text-primary" />
                <div className="mt-2 text-sm font-semibold text-foreground">Code</div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">Build & debug</div>
              </button>
              <button
                type="button"
                onClick={() => navigate({ to: "/research" })}
                className="rounded-xl border border-border bg-background/40 p-3 text-left transition hover:border-primary/50 hover:bg-secondary/60"
              >
                <Search className="h-4 w-4 text-primary" />
                <div className="mt-2 text-sm font-semibold text-foreground">Research</div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">Investigate & synthesize</div>
              </button>
              <button
                type="button"
                onClick={() => { if (requireAuth("MIRADGE Workspace")) openWorkspace("overview"); }}
                className="rounded-xl border border-border bg-background/40 p-3 text-left transition hover:border-primary/50 hover:bg-secondary/60"
              >
                <FolderKanban className="h-4 w-4 text-primary" />
                <div className="mt-2 text-sm font-semibold text-foreground">Workspace</div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">Projects & tools</div>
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
              Quick access
            </div>
            <div className="space-y-1">
              <Link to="/vault" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-foreground transition hover:bg-secondary/70">
                <KeyRound className="h-4 w-4 text-primary" />
                <span className="flex-1">Secret Vault</span>
                <span className="text-[9px] uppercase tracking-wider text-muted-foreground">BYO keys</span>
              </Link>
              <button type="button" onClick={() => { if (requireAuth("Reminders")) openWorkspace("reminders"); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-foreground transition hover:bg-secondary/70">
                <AlarmClock className="h-4 w-4 text-primary" />
                <span className="flex-1">Reminders</span>
              </button>
              <button type="button" onClick={() => { if (requireAuth("Scheduled tasks")) openWorkspace("schedules"); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-foreground transition hover:bg-secondary/70">
                <CalendarClock className="h-4 w-4 text-primary" />
                <span className="flex-1">Scheduled tasks</span>
              </button>
              <Link to="/agent" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-foreground transition hover:bg-secondary/70">
                <Monitor className="h-4 w-4 text-primary" />
                <span className="flex-1">Browser & desktop agents</span>
              </Link>
              <Link to="/security" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-foreground transition hover:bg-secondary/70">
                <Shield className="h-4 w-4 text-primary" />
                <span className="flex-1">Security & privacy</span>
              </Link>
              <Link to="/settings" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-foreground transition hover:bg-secondary/70">
                <Settings2 className="h-4 w-4 text-primary" />
                <span className="flex-1">Profile & appearance</span>
              </Link>
            </div>
          </section>

          <section className="mb-5">
            <div className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Connected apps
            </div>
            <button
              type="button"
              onClick={googleConnected && googleCanCompose ? undefined : connectGoogle}
              disabled={googleLoading}
              className="w-full rounded-xl border border-border bg-background/40 p-3 text-left transition hover:border-primary/50 hover:bg-secondary/60 disabled:opacity-60"
            >
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10">
                  <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
                    <path fill="#4285F4" d="M21.35 12.23c0-.73-.07-1.43-.2-2.1H12v3.98h5.24a4.48 4.48 0 0 1-1.94 2.94v2.45h3.14c1.84-1.69 2.91-4.18 2.91-7.27Z" />
                    <path fill="#34A853" d="M12 21.75c2.63 0 4.84-.87 6.45-2.35l-3.14-2.45c-.87.58-1.98.92-3.31.92-2.54 0-4.69-1.72-5.46-4.03H3.3v2.53A9.75 9.75 0 0 0 12 21.75Z" />
                    <path fill="#FBBC05" d="M6.54 13.84A5.86 5.86 0 0 1 6.24 12c0-.64.11-1.26.3-1.84V7.63H3.3A9.75 9.75 0 0 0 2.25 12c0 1.57.38 3.05 1.05 4.37l3.24-2.53Z" />
                    <path fill="#EA4335" d="M12 6.13c1.43 0 2.72.49 3.73 1.46l2.8-2.8C16.84 3.13 14.63 2.25 12 2.25a9.75 9.75 0 0 0-8.7 5.38l3.24 2.53C7.31 7.85 9.46 6.13 12 6.13Z" />
                  </svg>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-foreground">Google</div>
                  <div className="truncate text-[10px] text-muted-foreground">
                    {googleConnected
                      ? (googleEmail ?? "Connected") + (!googleCanCompose ? " · reconnect for Gmail drafts/sending" : "")
                      : "Gmail · Drive · Calendar"}
                  </div>
                </div>
                {googleConnected && googleCanCompose ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                ) : (
                  <span className="text-[9px] uppercase tracking-wider text-primary">{googleConnected ? "Reconnect" : "Connect"}</span>
                )}
              </div>
            </button>
            {googleNotice && (
              <p role="status" className="mt-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-[11px] leading-5 text-muted-foreground">
                {googleNotice}
              </p>
            )}
            {googleConnected && (
              <button
                type="button"
                onClick={disconnectGoogle}
                disabled={googleLoading}
                className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-[10px] text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-60"
              >
                <Unplug className="h-3 w-3" />
                Disconnect Google
              </button>
            )}
            <Link
              to="/connectors"
              className="mt-2 flex w-full items-center gap-2 rounded-xl border border-border bg-background/40 p-3 transition hover:border-primary/50 hover:bg-secondary/60"
            >
              <Cable className="h-4 w-4 text-primary" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-foreground">MCP Connectors</div>
                <div className="truncate text-[10px] text-muted-foreground">Bring your tools into MIRADGE</div>
              </div>
            </Link>
            <div className="mt-2 grid grid-cols-3 gap-1.5">
              <div className="rounded-lg border border-border/70 px-2 py-2 text-center">
                <Mail className="mx-auto h-3.5 w-3.5 text-muted-foreground" />
                <div className="mt-1 text-[9px] text-muted-foreground">Gmail</div>
              </div>
              <div className="rounded-lg border border-border/70 px-2 py-2 text-center">
                <HardDrive className="mx-auto h-3.5 w-3.5 text-muted-foreground" />
                <div className="mt-1 text-[9px] text-muted-foreground">Drive</div>
              </div>
              <div className="rounded-lg border border-border/70 px-2 py-2 text-center">
                <CalendarDays className="mx-auto h-3.5 w-3.5 text-muted-foreground" />
                <div className="mt-1 text-[9px] text-muted-foreground">Calendar</div>
              </div>
            </div>
          </section>

          <section className="mb-5">
            <div className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              MIRADGE capabilities
            </div>
            <div className="space-y-1">
              {[
                ["Deep Research", "Search, investigate, synthesize", "research"],
                ["File Intelligence", "Ask questions about your files", "files"],
                ["Artifacts", "Build editable documents and outputs", "artifacts"],
                ["Data Analysis", "Analyze data and run code", "data"],

                ["Connected Apps", "Work with your external tools", "apps"],
                ["Memory", "Keep useful context across chats", "memory"],
                ["Reminders", "Get notified at the times you choose", "reminders"],
                ["Scheduled", "Run AI tasks automatically", "schedules"],
              ].map(([name, description, workspaceTab]) => (
                <button
                  key={name}
                  onClick={() => { if (requireAuth(name)) openWorkspace(workspaceTab); }}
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
          

                              <div className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {user ? (projectId ? "Project chats" : "Chats") : "Guest mode"}
                    </div>
                    {user && (
                      <div className="px-3 pb-2">
                        <div className="flex items-center gap-2 rounded-lg border border-border bg-background/50 px-2.5">
                          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <input
                            aria-label="Search conversations"
                            value={threadSearch}
                            onChange={(event) => setThreadSearch(event.target.value)}
                            placeholder="Search conversations"
                            className="min-w-0 flex-1 bg-transparent py-2 text-xs text-foreground outline-none placeholder:text-muted-foreground"
                          />
                          {threadSearch && (
                            <button type="button" onClick={() => setThreadSearch("")} className="text-[10px] text-muted-foreground hover:text-foreground">
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                    )}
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
                      {visibleThreads.map((t) => {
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
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-100 transition hover:bg-secondary hover:text-destructive"
                              title="Delete conversation"
                    aria-label={`Delete ${t.title || "conversation"}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        );
                      })}
                      {user && visibleThreads.length === 0 && (
                        <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                          {threads.length === 0 ? "No conversations yet" : "No matching conversations"}
                        </div>
                      )}
                    </div></section>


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
            <div className="relative">
              {profileMenuOpen && (
                <div className="absolute bottom-full left-0 right-0 z-50 mb-2 max-h-[min(75vh,640px)] overflow-y-auto rounded-2xl border border-border bg-card/95 p-2 shadow-2xl backdrop-blur-xl">
                  <div className="border-b border-border px-3 py-2">
                    <div className="text-xs font-semibold text-foreground">Your MIRADGE</div>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{user.email}</div>
                    <div className="mt-1 text-[10px] text-muted-foreground">Task {usage?.credits?.requests.remaining ?? "—"}/{usage?.credits?.requests.limit ?? "—"} · Image {usage?.credits?.images.remaining ?? "—"}/{usage?.credits?.images.limit ?? "—"}</div>
                  </div>
                  <Link to="/settings" onClick={() => { setProfileMenuOpen(false); setBackgroundPickerOpen(false); setPersonaPickerOpen(false); }} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-foreground hover:bg-secondary">
                    <Settings2 className="h-4 w-4 text-primary" /> Profile & settings
                  </Link>
                  <button
                    type="button"
                    onClick={() => setPersonaPickerOpen((value) => !value)}
                    aria-expanded={personaPickerOpen}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-foreground hover:bg-secondary"
                  >
                    <Settings2 className="h-4 w-4 text-primary" />
                    <span className="flex-1">MIRADGE personality</span>
                    <span className="text-[10px] text-muted-foreground">{({
                      "default": "MIRADGE Classic", "coach": "The Coach", "sprinter": "The Sprinter",
                      "operator": "The Operator", "analyst": "The Analyst", "mirror": "The Mirror",
                      "scholar": "The Scholar", "closer": "The Closer", "realist": "The Realist",
                    } as Record<string, string>)[selectedPersona] ?? "Default"}</span>
                  </button>
                  {personaPickerOpen && (
                    <div className="mb-2 rounded-xl border border-border bg-background/70 p-2">
                      {[
                        ["default", "MIRADGE Classic", "Balanced, sharp, natural all-purpose assistant"],
                        ["coach", "The Coach", "Goals, accountability, measurable progress"],
                        ["sprinter", "The Sprinter", "Concise answers, action first"],
                        ["operator", "The Operator", "Execution, workflows, verification"],
                        ["analyst", "The Analyst", "Evidence, logic, trade-offs, decisions"],
                        ["mirror", "The Mirror", "Socratic questions, clearer thinking"],
                        ["scholar", "The Scholar", "Research, context, evidence synthesis"],
                        ["closer", "The Closer", "Persuasive communication and ethical negotiation"],
                        ["realist", "The Realist", "Risks, constraints, downside, practical alternatives"],
                      ].map(([value, label, description]) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={selectedPersona === value}
                          onClick={() => {
                            setSelectedPersona(value);
                            window.localStorage.setItem("miradge-persona", value);
                            window.dispatchEvent(new CustomEvent("miradge-persona-change", { detail: value }));
                          }}
                          className={"mb-1 flex w-full flex-col rounded-lg border px-3 py-2 text-left transition last:mb-0 " + (selectedPersona === value ? "border-primary/50 bg-primary/10" : "border-transparent hover:bg-secondary")}
                        >
                          <span className="text-xs font-medium text-foreground">{label}</span>
                          <span className="mt-0.5 text-[10px] text-muted-foreground">{description}</span>
                        </button>
                      ))}
                      <p className="px-1 pt-2 text-[10px] leading-relaxed text-muted-foreground">Each persona changes the response approach and structure for new replies; it does not change model access or safety rules.</p>
                    </div>
                  )}
                  <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Work mode</div>
                  <div className="grid grid-cols-2 gap-1 px-1 pb-2">
                    {(["chat", "cowork"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={preferredMode === mode}
                        onClick={() => {
                          setPreferredMode(mode);
                          localStorage.setItem("miradge-mode", mode);
                          window.dispatchEvent(new CustomEvent("miradge-mode-change", { detail: mode }));
                        }}
                        className={"rounded-xl border px-3 py-2 text-xs font-medium transition " + (preferredMode === mode ? "border-primary/50 bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-secondary")}
                      >
                        {mode === "chat" ? "Boardroom" : "Execution"}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setBackgroundPickerOpen(false);
                      navigate({ to: "/$threadId", params: { threadId: "temp-" + crypto.randomUUID() } });
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-foreground hover:bg-secondary"
                  >
                    <img src="/incognito-knot.svg" alt="" className="h-5 w-5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block">Temporary chat</span>
                      <span className="mt-0.5 block text-[10px] text-muted-foreground">Not saved to conversation history</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBackgroundPickerOpen((value) => !value)}
                    aria-expanded={backgroundPickerOpen}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-foreground hover:bg-secondary"
                  >
                    <Palette className="h-4 w-4 text-primary" />
                    <span className="flex-1">Chat background</span>
                    <span className="text-[10px] text-muted-foreground">{selectedChatBackground === "default" ? "Default" : selectedChatBackground.charAt(0).toUpperCase() + selectedChatBackground.slice(1)}</span>
                  </button>
                  {backgroundPickerOpen && (
                    <div className="mb-2 rounded-xl border border-border bg-background/70 p-2">
                      {([
                        { id: "default", label: "Default", swatch: "var(--background)" },
                        { id: "ember", label: "Ember", swatch: "radial-gradient(ellipse at 10% 80%, #e66a3a, transparent 65%), #100b09" },
                        { id: "forest", label: "Forest", swatch: "radial-gradient(ellipse at 80% 55%, #9bbd85, transparent 60%), #08130f" },
                        { id: "crimson", label: "Crimson", swatch: "radial-gradient(ellipse at 50% 100%, #d43d42, transparent 65%), #100809" },
                        { id: "aurora", label: "Aurora", swatch: "radial-gradient(ellipse at 5% 50%, #8b38bd, transparent 55%), radial-gradient(ellipse at 90% 75%, #d59b45, transparent 42%), #080812" },
                        { id: "redcream", label: "Redcream", swatch: "radial-gradient(ellipse at 15% 100%, #9f1727, transparent 65%), #160b0b" },
                        { id: "incognito", label: "Incognito", swatch: "radial-gradient(ellipse at 50% 75%, #626baf, transparent 65%), #0a0b19" },
                      ] as const).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={selectedChatBackground === item.id}
                          onClick={() => {
                            setSelectedChatBackground(item.id);
                            window.localStorage.setItem("miradge-chat-background", item.id);
                            window.dispatchEvent(new CustomEvent("miradge-chat-background-change", { detail: item.id }));
                          }}
                          className={"mb-1.5 flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs transition " + (selectedChatBackground === item.id ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-secondary")}
                        >
                          <span>{item.label}{item.id !== "default" ? ` · ${theme === "dark" ? "Dark" : "Light"}` : ""}</span>
                          <span aria-hidden="true" className="h-5 w-9 rounded-md border border-border" style={{ background: item.id === "default" ? (theme === "dark" ? "#101010" : "#f8f8f8") : item.swatch }} />
                        </button>
                      ))}
                      <p className="px-1 pt-1 text-[10px] leading-relaxed text-muted-foreground">Smooth, scalable artwork follows your MIRADGE theme. Your choice is saved on this device. Incognito artwork is used only in temporary chats.</p>
                    </div>
                  )}
                  <Link to="/workspace" onClick={() => setProfileMenuOpen(false)} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-foreground hover:bg-secondary">
                    <FolderKanban className="h-4 w-4 text-primary" /> Workspace & memory
                  </Link>
                  <Link to="/code" onClick={() => setProfileMenuOpen(false)} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-foreground hover:bg-secondary">
                    <Code2 className="h-4 w-4 text-primary" /> Code & execution
                  </Link>
                  <Link to="/research" onClick={() => setProfileMenuOpen(false)} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-foreground hover:bg-secondary">
                    <Search className="h-4 w-4 text-primary" /> Deep Research
                  </Link>
                  <Link to="/agent" onClick={() => setProfileMenuOpen(false)} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-foreground hover:bg-secondary">
                    <Smartphone className="h-4 w-4 text-primary" /> Connect computer agent
                  </Link>
                  <Link to="/connectors" onClick={() => setProfileMenuOpen(false)} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-foreground hover:bg-secondary">
                    <Cable className="h-4 w-4 text-primary" /> Connected tools
                  </Link>
                  <Link to="/security" onClick={() => setProfileMenuOpen(false)} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-foreground hover:bg-secondary">
                    <ShieldCheck className="h-4 w-4 text-primary" /> Security & privacy
                  </Link>
                  <Link to="/pricing" onClick={() => setProfileMenuOpen(false)} className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm text-foreground hover:bg-secondary">
                    <CreditCard className="h-4 w-4 text-primary" /> Plan & credits
                  </Link>
                  <button onClick={() => { toggleTheme(); setProfileMenuOpen(false); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-foreground hover:bg-secondary">
                    <Settings2 className="h-4 w-4 text-primary" /> Appearance: {theme === "dark" ? "Dark" : "Light"}
                  </button>
                  <div className="my-1 border-t border-border" />
                  <button onClick={() => { setProfileMenuOpen(false); void signOut(); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-destructive hover:bg-destructive/10">
                    <LogOut className="h-4 w-4" /> Sign out
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setProfileMenuOpen((open) => !open)}
                aria-expanded={profileMenuOpen}
                aria-label="Open profile and settings"
                className="flex w-full items-center gap-2 rounded-xl border border-border/70 px-3 py-2 text-left transition hover:bg-secondary/60"
              >
                {profileAvatarUrl ? (
                  <img src={profileAvatarUrl} alt="" referrerPolicy="no-referrer" className="h-8 w-8 shrink-0 rounded-full border border-border object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/20 text-xs font-bold text-primary">
                    {profileDisplayName.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-foreground">{profileDisplayName}</div>
                  <div className="truncate text-[10px] text-muted-foreground">{profileUsername ? "@" + profileUsername + " · " : ""}{user.email}</div>
                </div>
                <ChevronUp className={"h-4 w-4 shrink-0 text-muted-foreground transition-transform " + (profileMenuOpen ? "rotate-180" : "")} />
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

      {deleteProjectId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-6 backdrop-blur-sm"
          onClick={() => { setDeleteProjectId(null); setProjectDeleteError(null); }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-foreground">Delete project?</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              This removes the project from the sidebar. Its conversations are kept and moved to All conversations.
            </p>
            {projectDeleteError && (
              <p role="alert" className="mt-3 text-sm text-destructive">{projectDeleteError}</p>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setDeleteProjectId(null); setProjectDeleteError(null); }}
                className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDeleteProject()}
                className="rounded-lg bg-destructive px-4 py-2 text-sm font-semibold text-destructive-foreground hover:bg-destructive/90"
              >
                Delete project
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
