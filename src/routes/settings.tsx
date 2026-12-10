import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, UserRound, Palette, Keyboard, ShieldCheck, FolderKanban, Mail, CreditCard, Smartphone, Info, Sun, Moon, Check, ImagePlus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/miradge/auth";
import { useTheme, type AccentColor } from "@/lib/miradge/theme";
import { VOICE_OPTIONS, readDefaultVoice, DEFAULT_VOICE_STORAGE_KEY, type MiradgeVoiceId } from "@/lib/miradge/voice-preferences";
import { sanitizeImageForChat } from "@/lib/miradge/image-safety";

export const Route = createFileRoute("/settings")({
  ssr: false,
  head: () => ({ meta: [{ title: "Profile & Settings — MIRADGE" }, { name: "description", content: "Manage your MIRADGE profile, appearance, and preferences." }] }),
  component: SettingsPage,
});

const ACCENTS: { id: AccentColor; label: string; color: string }[] = [
  { id: "gold", label: "Premium gold", color: "#C5A85A" },
  { id: "violet", label: "Violet", color: "#A78BFA" },
  { id: "teal", label: "Teal", color: "#2DD4BF" },
  { id: "blue", label: "Blue", color: "#60A5FA" },
];

function SettingsPage() {
  const { user } = useAuth();
  const { theme, toggleTheme, accentColor, setAccentColor } = useTheme();
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [contentPreferences, setContentPreferences] = useState("");
  const [aiMode, setAiMode] = useState<"normal" | "byo">("normal");
  const [defaultVoice, setDefaultVoice] = useState<MiradgeVoiceId>(readDefaultVoice);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
    setDisplayName(String(meta.display_name ?? meta.full_name ?? meta.name ?? ""));
    setUsername(String(meta.username ?? ""));
    setAvatarUrl(String(meta.avatar_url ?? ""));
    setContentPreferences(String(meta.content_preferences ?? (typeof window !== "undefined" ? window.localStorage.getItem("miradge-content-preferences") : "") ?? ""));
    let cancelled = false;
    async function loadAiMode() {
      if (!user?.id) { setAiMode("normal"); return; }
      const { data, error } = await (supabase as any)
        .from("profiles")
        .select("ai_mode")
        .eq("id", user.id)
        .maybeSingle();
      if (!cancelled) {
        if (error || !data) setNotice({ kind: "error", text: "Could not load your saved AI Mode. Chat requests will be blocked if the account mode cannot be verified." });
        else setAiMode(data.ai_mode === "byo" ? "byo" : "normal");
      }
    }
    void loadAiMode();
    return () => { cancelled = true; };
  }, [user?.id, user?.user_metadata]);

  async function uploadAvatar(file: File) {
    if (!user) {
      setNotice({ kind: "error", text: "Sign in to upload a profile photo." });
      return;
    }
    setNotice(null);
    setUploadingAvatar(true);
    try {
      const sanitizedDataUrl = await sanitizeImageForChat(file);
      const imageBlob = await (await fetch(sanitizedDataUrl)).blob();
      if (imageBlob.type !== "image/jpeg" || imageBlob.size > 5 * 1024 * 1024) {
        throw new Error("The processed profile photo must be a JPEG under 5 MB.");
      }

      const objectPath = user.id + "/avatar.jpg";
      const { error: uploadError } = await supabase.storage
        .from("avatars")
        .upload(objectPath, imageBlob, {
          contentType: "image/jpeg",
          cacheControl: "3600",
          upsert: true,
        });
      if (uploadError) throw uploadError;

      const publicUrl = supabase.storage.from("avatars").getPublicUrl(objectPath).data.publicUrl;
      const versionedUrl = publicUrl + "?v=" + Date.now();
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session?.access_token) throw new Error("Your session expired. Please sign in again.");
      const currentMeta = (user.user_metadata ?? {}) as Record<string, unknown>;
      const profileResponse = await fetch("/api/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionData.session.access_token}` },
        body: JSON.stringify({
          display_name: String(currentMeta.display_name ?? currentMeta.full_name ?? ""),
          username: String(currentMeta.username ?? ""),
          content_preferences: String(currentMeta.content_preferences ?? ""),
          avatar_url: versionedUrl,
        }),
      });
      const profileResult = await profileResponse.json().catch(() => ({}));
      if (!profileResponse.ok) throw new Error(typeof profileResult.error === "string" ? profileResult.error : "Could not save profile photo.");

      setAvatarUrl(versionedUrl);
      setNotice({ kind: "success", text: "Profile photo uploaded and saved." });
    } catch (error) {
      setNotice({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not upload your profile photo.",
      });
    } finally {
      setUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = "";
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    if (!user) {
      setNotice({ kind: "error", text: "Sign in to edit your profile." });
      return;
    }
    const name = displayName.trim();
    if (name.length > 60) {
      setNotice({ kind: "error", text: "Display name must be 60 characters or fewer." });
      return;
    }
    const handle = username.trim().replace(/^@/, "");
    if (handle && !/^[a-zA-Z0-9_]{3,24}$/.test(handle)) {
      setNotice({ kind: "error", text: "Username must be 3–24 characters using letters, numbers, or underscores." });
      return;
    }
    const preferences = contentPreferences.trim();
    if (preferences.length > 1200) {
      setNotice({ kind: "error", text: "Personalization preferences must be 1,200 characters or fewer." });
      return;
    }
    const avatar = avatarUrl.trim();
    if (avatar) {
      try {
        const parsed = new URL(avatar);
        if (parsed.protocol !== "https:") throw new Error("Use an HTTPS image URL.");
      } catch {
        setNotice({ kind: "error", text: "Enter a valid HTTPS image URL, or leave it blank." });
        return;
      }
    }
    setSaving(true);
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session?.access_token) throw new Error("Your session expired. Please sign in again.");
      const response = await fetch("/api/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionData.session.access_token}` },
        body: JSON.stringify({ display_name: name, username: handle, avatar_url: avatar, content_preferences: preferences }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Could not save profile.");
      window.localStorage.setItem("miradge-content-preferences", preferences);
      window.dispatchEvent(new CustomEvent("miradge-content-preferences-change", { detail: preferences }));
      setNotice({ kind: "success", text: "Profile and personalization updated." });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Could not save your profile." });
    } finally {
      setSaving(false);
    }
  }

  const initial = (displayName.trim() || user?.email || "M").slice(0, 1).toUpperCase();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border bg-background/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-4 sm:px-6">
          <Link to="/" className="flex h-9 w-9 items-center justify-center rounded-xl border border-border hover:bg-secondary" aria-label="Back to MIRADGE chat">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Profile & Settings</h1>
            <p className="text-xs text-muted-foreground">Make MIRADGE feel like your workspace.</p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-3">
            <UserRound className="h-5 w-5 text-primary" />
            <div><h2 className="font-semibold">Profile</h2><p className="text-xs text-muted-foreground">Display details shown inside MIRADGE.</p></div>
          </div>
          {!user ? (
            <div className="rounded-xl border border-border p-4 text-sm text-muted-foreground">Sign in to edit your profile. <Link to="/auth" className="font-medium text-primary underline underline-offset-4">Sign in</Link></div>
          ) : (
            <form onSubmit={saveProfile} className="space-y-4">
              <div className="flex items-center gap-4">
                {avatarUrl ? (
                  <img src={avatarUrl} alt="Profile preview" referrerPolicy="no-referrer" className="h-14 w-14 rounded-full border border-border object-cover" onError={(event) => { event.currentTarget.style.visibility = "hidden"; }} />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-full border border-border bg-primary/15 text-lg font-semibold text-primary">{initial}</div>
                )}
                <div className="min-w-0"><div className="truncate text-sm font-medium">{displayName || user.email || "MIRADGE user"}</div><div className="truncate text-xs text-muted-foreground">{user.email}</div></div>
              </div>
              <label className="block space-y-1.5"><span className="text-xs font-medium">Display name</span><input value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={60} placeholder="How MIRADGE should address you" className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary" /></label>
              <label className="block space-y-1.5"><span className="text-xs font-medium">Username</span><div className="flex items-center rounded-xl border border-border bg-background px-3"><span className="text-sm text-muted-foreground">@</span><input value={username} onChange={(event) => setUsername(event.target.value.replace(/^@/, ""))} maxLength={24} placeholder="your_handle" className="w-full bg-transparent px-2 py-2.5 text-sm outline-none" /></div><span className="block text-[11px] text-muted-foreground">3–24 letters, numbers, or underscores. Public profile lookup and uniqueness checks are not enabled yet.</span></label>
              <div className="space-y-1.5">
                <span className="block text-xs font-medium">Profile photo</span>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  disabled={uploadingAvatar}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) void uploadAvatar(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={uploadingAvatar}
                  className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2.5 text-sm font-medium transition hover:bg-secondary disabled:cursor-wait disabled:opacity-50"
                >
                  <ImagePlus className="h-4 w-4" />
                  {uploadingAvatar ? "Uploading photo…" : avatarUrl ? "Change photo from gallery" : "Choose photo from gallery"}
                </button>
                <span className="block text-[11px] text-muted-foreground">Choose a JPEG, PNG or WebP photo. MIRADGE securely processes it and saves it to your account.</span>
              </div>
              <div className="flex flex-wrap items-center gap-3"><button type="submit" disabled={saving} className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Saving…" : "Save profile"}</button>{notice && <p role="status" className={"text-xs " + (notice.kind === "error" ? "text-destructive" : "text-primary")}>{notice.text}</p>}</div>
            </form>
          )}
        </section>

        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6"><div className="mb-4 flex items-center gap-3"><ShieldCheck className="h-5 w-5 text-primary" /><div><h2 className="font-semibold">AI Mode</h2><p className="text-xs text-muted-foreground">Choose the provider path used for chat.</p></div></div><div className="grid gap-3 sm:grid-cols-2"><button type="button" aria-pressed={aiMode === "normal"} onClick={async () => {
              if (!user) { setNotice({ kind: "error", text: "Sign in to save your AI Mode across devices." }); return; }
              setSaving(true); setNotice(null);
              const { data: authData, error: authError } = await supabase.auth.getUser();
              if (authError || !authData.user || authData.user.id !== user.id) {
                setNotice({ kind: "error", text: "Your session could not be verified. Please sign in again." }); setSaving(false); return;
              }
              const { data: savedMode, error } = await (supabase as any).from("profiles").update({ ai_mode: "normal", updated_at: new Date().toISOString() }).eq("id", authData.user.id).select("ai_mode").single();
              if (error || savedMode?.ai_mode !== "normal") setNotice({ kind: "error", text: "Could not confirm Normal Mode was saved to your account. The previous server setting remains active." });
              else {
                setAiMode("normal");
                window.dispatchEvent(new CustomEvent("miradge-ai-mode-change", { detail: "normal" }));
                setNotice({ kind: "success", text: "Normal Mode saved to your account." });
              }
              setSaving(false);
            }} className={"rounded-xl border p-4 text-left " + (aiMode === "normal" ? "border-primary bg-primary/10" : "border-border")}><div className="font-medium">Normal Mode</div><p className="mt-1 text-xs text-muted-foreground">MIRADGE provider access and normal plan limits.</p></button><button type="button" aria-pressed={aiMode === "byo"} onClick={async () => {
              if (!user) { setNotice({ kind: "error", text: "Sign in to save your AI Mode across devices." }); return; }
              setSaving(true); setNotice(null);
              const { data: authData, error: authError } = await supabase.auth.getUser();
              if (authError || !authData.user || authData.user.id !== user.id) {
                setNotice({ kind: "error", text: "Your session could not be verified. Please sign in again." }); setSaving(false); return;
              }
              const { data: savedMode, error } = await (supabase as any).from("profiles").update({ ai_mode: "byo", updated_at: new Date().toISOString() }).eq("id", authData.user.id).select("ai_mode").single();
              if (error || savedMode?.ai_mode !== "byo") setNotice({ kind: "error", text: "Could not confirm BYO Mode was saved to your account. The previous server setting remains active." });
              else {
                setAiMode("byo");
                window.dispatchEvent(new CustomEvent("miradge-ai-mode-change", { detail: "byo" }));
                setNotice({ kind: "success", text: "BYO Mode saved to your account." });
              }
              setSaving(false);
            }} className={"rounded-xl border p-4 text-left " + (aiMode === "byo" ? "border-primary bg-primary/10" : "border-border")}><div className="font-medium">BYO Mode</div><p className="mt-1 text-xs text-muted-foreground">Only your verified key and active BYO pass; no fallback.</p></button></div><p className="mt-3 text-xs text-muted-foreground">The server independently checks BYO access on every request.</p></section>

        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-3"><Palette className="h-5 w-5 text-primary" /><div><h2 className="font-semibold">Appearance</h2><p className="text-xs text-muted-foreground">Theme and accent color apply immediately and are saved on this device.</p></div></div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
            <div><div className="text-sm font-medium">Color theme</div><div className="text-xs text-muted-foreground">Dark or light interface</div></div>
            <button type="button" onClick={toggleTheme} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm hover:bg-secondary">{theme === "dark" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}{theme === "dark" ? "Dark mode" : "Light mode"}</button>
          </div>
          <div className="mt-3 rounded-xl border border-border p-3">
            <div className="text-sm font-medium">Chat accent color</div><div className="mt-1 text-xs text-muted-foreground">Choose the highlight color for primary actions and active states.</div>
            <div className="mt-3 flex flex-wrap gap-2">
              {ACCENTS.map((accent) => <button key={accent.id} type="button" onClick={() => setAccentColor(accent.id)} aria-pressed={accentColor === accent.id} className={"inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs transition " + (accentColor === accent.id ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-secondary")}><span className="flex h-4 w-4 items-center justify-center rounded-full" style={{ backgroundColor: accent.color }}>{accentColor === accent.id && <Check className="h-3 w-3 text-black" />}</span>{accent.label}</button>)}
            </div>
          </div>
          <div className="mt-3 rounded-xl border border-border p-3"><div className="text-sm font-medium">Chat background & personality</div><p className="mt-1 text-xs text-muted-foreground">Open the profile button in the chat sidebar to select Default/Aurora backgrounds and one of the MIRADGE personality modes. Aurora follows the active theme.</p></div>
        </section>

        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-3"><Info className="h-5 w-5 text-primary" /><div><h2 className="font-semibold">Voice</h2><p className="text-xs text-muted-foreground">Choose the default voice for read-aloud generation.</p></div></div>
          <label className="block max-w-md space-y-1.5"><span className="text-xs font-medium">Default voice</span><select value={defaultVoice} onChange={(event) => { const value = event.target.value; if (!VOICE_OPTIONS.some((voice) => voice.id === value)) return; const voice = value as MiradgeVoiceId; setDefaultVoice(voice); window.localStorage.setItem(DEFAULT_VOICE_STORAGE_KEY, voice); window.dispatchEvent(new CustomEvent("miradge-voice-change", { detail: voice })); }} className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary">{VOICE_OPTIONS.map((voice) => <option key={voice.id} value={voice.id}>{voice.label}</option>)}</select></label>
          <p className="mt-2 text-xs text-muted-foreground">When you ask MIRADGE to create spoken audio, the saved voice appears as a one-tap option. Voice typing remains available from the chat composer.</p>
        </section>

        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-3"><UserRound className="h-5 w-5 text-primary" /><div><h2 className="font-semibold">Personalization</h2><p className="text-xs text-muted-foreground">Tell MIRADGE what response style and subject matter helps you.</p></div></div>
          <label className="block space-y-1.5"><span className="text-xs font-medium">Content & response preferences</span><textarea value={contentPreferences} onChange={(event) => setContentPreferences(event.target.value)} maxLength={1200} rows={4} placeholder="Example: Prefer concise explanations, define technical terms, focus on AI products and business strategy, and separate facts from assumptions." className="w-full resize-y rounded-xl border border-border bg-background px-3 py-2.5 text-sm leading-6 outline-none focus:border-primary" /><span className="text-[11px] text-muted-foreground">{contentPreferences.length}/1200 characters. These preferences guide response style and context; they do not override safety rules.</span></label>
          <button type="button" onClick={() => { window.localStorage.setItem("miradge-content-preferences", contentPreferences.trim()); window.dispatchEvent(new CustomEvent("miradge-content-preferences-change", { detail: contentPreferences.trim() })); setNotice({ kind: "success", text: "Personalization preferences saved on this device. Save profile to sync them to your account metadata." }); }} className="mt-3 rounded-xl border border-border px-4 py-2 text-sm hover:bg-secondary">Save preferences on this device</button>
        </section>

        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-3"><Keyboard className="h-5 w-5 text-primary" /><div><h2 className="font-semibold">Keyboard shortcuts</h2><p className="text-xs text-muted-foreground">Use these while a chat is open.</p></div></div>
          <div className="divide-y divide-border">
            <div className="flex items-center justify-between gap-3 py-3 text-sm"><span>New chat</span><kbd className="rounded-md border border-border bg-background px-2 py-1 text-xs">Ctrl/⌘ + Shift + O</kbd></div>
            <div className="flex items-center justify-between gap-3 py-3 text-sm"><span>Focus message composer</span><kbd className="rounded-md border border-border bg-background px-2 py-1 text-xs">Ctrl/⌘ + Shift + K</kbd></div>
            <div className="flex items-center justify-between gap-3 py-3 text-sm"><span>Stop current response</span><kbd className="rounded-md border border-border bg-background px-2 py-1 text-xs">Esc</kbd></div>
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-3"><Info className="h-5 w-5 text-primary" /><div><h2 className="font-semibold">More settings</h2><p className="text-xs text-muted-foreground">Open the dedicated area for each part of MIRADGE.</p></div></div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Link to="/workspace" className="flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-secondary"><FolderKanban className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">Personalization & memory</span><span className="block text-xs text-muted-foreground">Workspace, memories, files</span></span></Link>
            <Link to="/" className="flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-secondary"><Mail className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">Google apps</span><span className="block text-xs text-muted-foreground">Connect Gmail, Drive and Calendar from Chat</span></span></Link>
            <Link to="/security" className="flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-secondary"><ShieldCheck className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">Security & parental controls</span><span className="block text-xs text-muted-foreground">Account and safety settings</span></span></Link>
            <Link to="/agent" className="flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-secondary"><Smartphone className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">Remote control</span><span className="block text-xs text-muted-foreground">Computer agent pairing</span></span></Link>
            <Link to="/pricing" className="flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-secondary"><CreditCard className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">Usage & credits</span><span className="block text-xs text-muted-foreground">Plan and balance</span></span></Link>
            <Link to="/privacy" className="flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-secondary"><ShieldCheck className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">Privacy</span><span className="block text-xs text-muted-foreground">How MIRADGE handles data</span></span></Link>
            <Link to="/about" className="flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-secondary"><Info className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">About MIRADGE</span><span className="block text-xs text-muted-foreground">Product overview and current capabilities</span></span></Link>
            <Link to="/terms" className="flex items-center gap-3 rounded-xl border border-border p-3 hover:bg-secondary"><Info className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">Terms & privacy</span><span className="block text-xs text-muted-foreground">Legal and data handling information</span></span></Link>
          </div>
        </section>
      </main>
    </div>
  );
}
