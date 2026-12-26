import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/remote")({
  ssr: false,
  head: () => ({ meta: [{ title: "MIRADGE Link — your PC and phone, one brain" }] }),
  component: Remote,
});

type Task = { id: string; title: string; status: string; result?: any; error?: string | null; created_at: string };
type Device = { id: string; name: string | null; platform: string; last_seen_at: string | null; revoked_at: string | null; online: boolean };

const STATUS_TEXT: Record<string, string> = {
  pending: "Waiting for the device…",
  planning: "Thinking…",
  executing: "Working on the device…",
  awaiting_user_approval: "Needs your OK",
  completed: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};
const ACTIVE = new Set(["pending", "planning", "executing", "awaiting_user_approval"]);

function summary(task: Task): string {
  if (task.error) return task.error;
  const r = task.result;
  if (!r) return "";
  if (typeof r === "string") return r;
  if (typeof r.summary === "string") return r.summary;
  if (typeof r.message === "string") return r.message;
  return task.status === "completed" ? "Finished." : "";
}

type Ev = { id: number; kind: string; data: any; created_at: string };

/** What the agent planned and did, step by step. Loads only when opened; refreshes while the task is running. */
function TaskDetails({ task, access }: { task: Task; access: () => Promise<string | null> }) {
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<Ev[] | null>(null);
  const active = ACTIVE.has(task.status);
  useEffect(() => {
    if (!open) return;
    let stop = false;
    const load = async () => {
      const t = await access();
      if (!t || stop) return;
      try {
        const r = await fetch("/api/agent/events?taskId=" + encodeURIComponent(task.id), { headers: { Authorization: "Bearer " + t }, cache: "no-store" });
        if (r.ok && !stop) setEvents((await r.json()).events ?? []);
      } catch { /* offline: keep what we have */ }
    };
    void load();
    const id = active ? window.setInterval(() => void load(), 3000) : 0;
    return () => { stop = true; if (id) window.clearInterval(id); };
  }, [open, active, task.id, task.status, access]);

  const plan: string[] = (events ?? []).filter((e) => e.kind === "plan").flatMap((e) => (Array.isArray(e.data?.steps) ? e.data.steps : []));
  const steps = (events ?? []).filter((e) => e.kind === "action");
  return (
    <div className="mt-2">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="text-xs text-muted-foreground underline">{open ? "Hide details" : "What did it do?"}</button>
      {open && (
        <div className="mt-2 space-y-2 rounded-2xl border border-border bg-background/60 p-3 text-xs">
          {events === null && <p className="text-muted-foreground">Loading…</p>}
          {events !== null && events.length === 0 && <p className="text-muted-foreground">No steps recorded for this task.</p>}
          {plan.length > 0 && (
            <div>
              <p className="font-semibold">Plan</p>
              <ol className="ml-4 list-decimal space-y-0.5 text-muted-foreground">{plan.map((p, i) => <li key={i}>{p}</li>)}</ol>
            </div>
          )}
          {steps.length > 0 && (
            <div>
              <p className="font-semibold">Steps</p>
              <ol className="ml-4 list-decimal space-y-1 text-muted-foreground">
                {steps.map((e) => (
                  <li key={e.id}>
                    {String(e.data?.summary ?? "").slice(0, 200)}
                    {Array.isArray(e.data?.actions) && e.data.actions.length > 0 && <span className="block opacity-70">{e.data.actions.join(" → ")}</span>}
                    {e.data?.approval && <span className="block text-amber-500">Needed your approval</span>}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {events?.some((e) => e.kind === "error") && <p className="text-destructive">It stopped before finishing.</p>}
          {events?.some((e) => e.kind === "done") && <p className="text-emerald-500">Finished.</p>}
        </div>
      )}
    </div>
  );
}

function Remote() {
  const [goal, setGoal] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [lang, setLang] = useState<"hi-IN" | "en-IN">("hi-IN");
  const [speakBack, setSpeakBack] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [repeat, setRepeat] = useState<"" | "once" | "daily" | "weekly">("");
  const [repeatTime, setRepeatTime] = useState("09:00");
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<"auto" | "ask" | "preview">("auto");
  const recRef = useRef<any>(null);
  const spoken = useRef<Set<string>>(new Set());
  const nativeTokenRef = useRef("");

  const access = useCallback(async () => (await supabase.auth.getSession()).data.session?.access_token ?? null, []);

  const refresh = useCallback(async () => {
    const t = await access();
    setSignedIn(!!t);
    // Keep the native phone agent authenticated, but avoid writing the same access token every 2.5-second refresh.
    if (nativeTokenRef.current !== (t ?? "")) {
      try { (window as any).MiradgeAndroid?.setToken(t ?? ""); } catch { /* Web browsers have no native bridge. */ }
      nativeTokenRef.current = t ?? "";
    }
    if (!t) return;
    const headers = { Authorization: "Bearer " + t };
    try {
      const [tr, dr] = await Promise.all([
        fetch("/api/agent/tasks?kind=desktop", { headers, cache: "no-store" }),
        fetch("/api/agent/fabric", { headers, cache: "no-store" }),
      ]);
      if (tr.ok) setTasks(((await tr.json()).tasks ?? []).slice(0, 8));
      if (dr.ok) {
        const nextDevices = ((await dr.json()).devices ?? []).filter((d: Device) => !d.revoked_at && (d.platform === "desktop" || d.platform === "android"));
        setDevices(nextDevices);
        if (!selectedDeviceId && nextDevices.filter((d: Device) => d.online).length === 1) {
          setSelectedDeviceId(nextDevices.find((d: Device) => d.online)?.id ?? "");
        }
      }
    } catch {
      /* offline: keep what we have */
    }
  }, [access, selectedDeviceId]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 2500);
    return () => window.clearInterval(id);
  }, [refresh]);

  // Live updates: any change to this user's tasks (made on the phone, the PC or the site) refreshes the list at once.
  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    void supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user.id;
      if (!uid || cancelled) return;
      channel = supabase
        .channel("agent-tasks-" + uid)
        .on("postgres_changes", { event: "*", schema: "public", table: "agent_tasks", filter: "user_id=eq." + uid }, () => void refresh())
        .subscribe();
    });
    return () => { cancelled = true; if (channel) void supabase.removeChannel(channel); };
  }, [refresh]);

  // Read finished results aloud once.
  useEffect(() => {
    if (!speakBack || typeof speechSynthesis === "undefined") return;
    for (const t of tasks) {
      if ((t.status === "completed" || t.status === "failed") && !spoken.current.has(t.id)) {
        spoken.current.add(t.id);
        if (Date.now() - new Date(t.created_at).getTime() < 10 * 60 * 1000) {
          const u = new SpeechSynthesisUtterance((t.status === "failed" ? "That didn't work. " : "Done. ") + summary(t).slice(0, 200));
          u.lang = lang;
          speechSynthesis.speak(u);
        }
      }
    }
  }, [tasks, speakBack, lang]);

  async function send(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    try {
      const t = await access();
      if (!t) throw new Error("Sign in first.");
      const onlineDevices = devices.filter((device) => device.online);
      const target = onlineDevices.find((device) => device.id === selectedDeviceId) ??
        (onlineDevices.length === 1 ? onlineDevices[0] : null);
      if (!target) {
        if (onlineDevices.length > 1) throw new Error("Choose which device should receive this task.");
        throw new Error("No device is online. Open MIRADGE on your PC or phone and keep it connected.");
      }
      const dispatch = await fetch("/api/agent/fabric", {
        method: "POST",
        headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" },
        body: JSON.stringify({ goal: clean.slice(0, 4000), title: clean.slice(0, 120), targetDeviceId: target.id, mode }),
        cache: "no-store",
      });
      const dispatched = await dispatch.json().catch(() => ({}));
      if (!dispatch.ok || !dispatched.task?.id) throw new Error(dispatched.error ?? "Could not route the task to your PC.");
      setGoal("");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send that.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadSkills() {
    setError(null);
    const t = await access();
    if (!t) return;
    const res = await fetch("/api/agent/skills-export", { headers: { Authorization: "Bearer " + t }, cache: "no-store" });
    if (!res.ok) { setError("Could not download your skills."); return; }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url; a.download = "miradge-skills.md"; a.click();
    URL.revokeObjectURL(url);
  }

  async function schedule() {
    const clean = goal.trim();
    const target = devices.find((d) => d.id === selectedDeviceId) ?? devices.find((d) => d.online);
    if (!clean || !repeat || !target) { setError("Type a command, pick a device and choose when."); return; }
    setBusy(true); setError(null); setNotice(null);
    try {
      const t = await access();
      if (!t) throw new Error("Sign in first.");
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const today = new Date();
      const body: Record<string, unknown> = {
        action: "schedule", taskKind: "device", targetPlatform: target.platform === "android" ? "android" : "desktop",
        name: clean.slice(0, 60), goal: clean.slice(0, 4000), scheduleType: repeat, scheduleTime: repeatTime, scheduleTimezone: tz,
      };
      if (repeat === "once") body.scheduleDate = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0") + "-" + String(today.getDate()).padStart(2, "0");
      if (repeat === "weekly") body.scheduleDay = today.getDay();
      const res = await fetch("/api/workspace", { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error ?? "Could not schedule that.");
      setNotice("Scheduled. It will run on your " + (target.platform === "android" ? "phone" : "PC") + " when it is online.");
      setGoal("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not schedule that.");
    } finally { setBusy(false); }
  }

  async function patch(taskId: string, status: "pending" | "cancelled") {
    const t = await access();
    if (!t) return;
    await fetch("/api/agent/tasks", { method: "PATCH", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ taskId, status }) });
    await refresh();
  }

  function toggleMic() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { setError("Voice input is not supported in this browser. Type instead."); return; }
    if (listening) { recRef.current?.stop(); return; }
    const rec = new SR();
    rec.lang = lang;
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (e: any) => {
      let text = "";
      for (const r of e.results) text += r[0].transcript;
      setGoal(text);
      if (e.results[e.results.length - 1].isFinal) void send(text);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  // The Android app hands spoken goals to the page through this hook.
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    (window as any).miradgeSend = (text: string) => void sendRef.current(String(text ?? ""));
    return () => { delete (window as any).miradgeSend; };
  }, []);

  const online = devices.some((d) => d.online);
  const pcs = devices.filter((d) => d.platform === "desktop");
  const phones = devices.filter((d) => d.platform === "android");
  const label = (d: Device) => (d.platform === "android" ? "Phone" : "PC") + " · " + (d.name || (d.platform === "android" ? "Android phone" : "Windows PC"));

  if (signedIn === false) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-2xl font-semibold">MIRADGE Remote</h1>
        <p className="text-sm text-muted-foreground">Sign in with the same account on every device. Then your PC and phone can control each other.</p>
        <a href="/auth" className="rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground">Sign in</a>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">MIRADGE Link</h1>
        <span className={"rounded-full px-3 py-1 text-xs " + (online ? "bg-emerald-500/15 text-emerald-500" : "bg-secondary text-muted-foreground")}>
          {online ? devices.filter((d) => d.online).length + " online" : devices.length ? "All offline" : "Nothing linked"}
        </span>
      </header>

      <button
        onClick={toggleMic}
        aria-label={listening ? "Stop listening" : "Speak a command"}
        className={"mx-auto flex h-36 w-36 items-center justify-center rounded-full text-sm font-semibold transition " + (listening ? "animate-pulse bg-primary text-primary-foreground" : "border border-border bg-card")}
      >
        {listening ? "Listening…" : "Tap & speak"}
      </button>

      <section aria-label="Your devices" className="space-y-2 rounded-3xl border border-border bg-card/55 p-3 text-sm">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Your devices</h2>
        {devices.length === 0 && <p className="text-xs text-muted-foreground">Nothing is linked yet. Follow the two steps below.</p>}
        <ul className="space-y-1">
          {devices.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                onClick={() => d.online && setSelectedDeviceId(d.id)}
                disabled={!d.online}
                className={"flex w-full items-center justify-between rounded-2xl border px-3 py-2 text-left " + (selectedDeviceId === d.id ? "border-primary bg-primary/10" : "border-border") + (d.online ? "" : " opacity-50")}
              >
                <span>{label(d)}</span>
                <span className={"text-xs " + (d.online ? "text-emerald-500" : "text-muted-foreground")}>{d.online ? (selectedDeviceId === d.id ? "Selected" : "Online") : "Offline"}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">Commands go to the selected device. With one device online, it is picked for you.</p>
      </section>

      {(pcs.length === 0 || phones.length === 0) && (
        <section aria-label="Link another device" className="space-y-2 rounded-3xl border border-border bg-card/55 p-3 text-sm">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Link a device</h2>
          {pcs.length === 0 && <p className="text-xs"><strong>PC:</strong> install MIRADGE for Windows from <a className="underline" href="/#download">the download section</a>, open it and sign in with this same account.</p>}
          {phones.length === 0 && <p className="text-xs"><strong>Phone:</strong> install the MIRADGE Android app, tap the status bar, choose “Sign in with a code”, then type that code at <a className="underline" href="/link">miradge.in/link</a>.</p>}
        </section>
      )}
      <form onSubmit={(e) => { e.preventDefault(); void send(goal); }} className="flex gap-2 rounded-3xl border border-border bg-card/55 p-2">
        <input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="e.g. open YouTube and play lofi" className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm outline-none" maxLength={4000} />
        <button disabled={busy || !goal.trim()} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-40">Send</button>
      </form>

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>Or run it later:</span>
        <select value={repeat} onChange={(e) => setRepeat(e.target.value as "" | "once" | "daily" | "weekly")} className="rounded-lg border border-border bg-background px-2 py-1 text-foreground">
          <option value="">Not scheduled</option>
          <option value="once">Once today</option>
          <option value="daily">Every day</option>
          <option value="weekly">Every week</option>
        </select>
        {repeat && <input type="time" value={repeatTime} onChange={(e) => setRepeatTime(e.target.value)} className="rounded-lg border border-border bg-background px-2 py-1 text-foreground" aria-label="Time" />}
        {repeat && <button type="button" disabled={busy || !goal.trim()} onClick={() => void schedule()} className="rounded-full border border-border px-3 py-1 text-foreground disabled:opacity-40">Schedule</button>}
      </div>
      {notice && <p role="status" className="rounded-2xl border border-emerald-500/40 p-3 text-sm text-emerald-500">{notice}</p>}
      <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>How much freedom?</span>
        <select value={mode} onChange={(e) => setMode(e.target.value as "auto" | "ask" | "preview")} className="rounded-lg border border-border bg-background px-2 py-1 text-foreground">
          <option value="auto">Act (asks only for risky things)</option>
          <option value="ask">Ask me before every action</option>
          <option value="preview">Preview only (do nothing)</option>
        </select>
      </label>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <label className="flex items-center gap-2">Language
          <select value={lang} onChange={(e) => setLang(e.target.value as "hi-IN" | "en-IN")} className="rounded-lg border border-border bg-background px-2 py-1">
            <option value="hi-IN">Hindi / Hinglish</option>
            <option value="en-IN">English</option>
          </select>
        </label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={speakBack} onChange={(e) => setSpeakBack(e.target.checked)} /> Speak results</label>
      </div>

      <button type="button" onClick={() => void downloadSkills()} className="self-start text-xs text-muted-foreground underline">Download the skills MIRADGE learned for me</button>
      {error && <p role="alert" className="rounded-2xl border border-destructive/40 p-3 text-sm text-destructive">{error}</p>}
      {!online && <p className="text-sm text-muted-foreground">Open MIRADGE on a linked device and sign in with the same account. It appears here when connected.</p>}

      <ul className="space-y-2">
        {tasks.map((t) => (
          <li key={t.id} className="rounded-2xl border border-border bg-card/55 p-3 text-sm">
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 break-words font-medium">{t.title}</span>
              <span className={"shrink-0 text-xs " + (t.status === "failed" ? "text-destructive" : "text-muted-foreground")}>{STATUS_TEXT[t.status] ?? t.status}</span>
            </div>
            {summary(t) && <p className="mt-1 break-words text-xs text-muted-foreground">{summary(t).slice(0, 300)}</p>}
            <TaskDetails task={t} access={access} />
            {t.status === "awaiting_user_approval" && (
              <div className="mt-2 flex gap-2">
                <button onClick={() => void patch(t.id, "pending")} className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">Approve</button>
                <button onClick={() => void patch(t.id, "cancelled")} className="rounded-full border border-border px-3 py-1.5 text-xs">Cancel</button>
              </div>
            )}
            {ACTIVE.has(t.status) && t.status !== "awaiting_user_approval" && (
              <button onClick={() => void patch(t.id, "cancelled")} className="mt-2 text-xs text-muted-foreground underline">Stop</button>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
