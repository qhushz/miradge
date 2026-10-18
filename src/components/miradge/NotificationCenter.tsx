import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, BellRing, CheckCheck, CircleAlert, CheckCircle2, Clock3, ExternalLink, X } from "lucide-react";
import { apiFetch } from "@/lib/miradge/api";
import { supabase } from "@/integrations/supabase/client";

type UserNotification = {
  id: string;
  schedule_id: string | null;
  title: string;
  body: string;
  kind: "reminder" | "success" | "failure" | "skipped" | "info";
  href: string | null;
  read_at: string | null;
  created_at: string;
};

type NotificationCenterProps = {
  enabled: boolean;
};

const ALERT_SOUND_PARTS = [
  "/alert-sound/part-1.b64",
  "/alert-sound/part-2.b64",
  "/alert-sound/part-3.b64",
  "/alert-sound/part-4.b64",
  "/alert-sound/part-5.b64",
];
let encodedAlertSound: Promise<string> | null = null;

async function loadUserAlertSound(context: AudioContext): Promise<AudioBuffer> {
  if (!encodedAlertSound) {
    encodedAlertSound = Promise.all(ALERT_SOUND_PARTS.map(async (path) => {
      const response = await fetch(path, { cache: "force-cache" });
      if (!response.ok) throw new Error("Could not load the custom MIRADGE alert sound.");
      return (await response.text()).trim();
    })).then((parts) => parts.join("")).catch((error) => {
      encodedAlertSound = null;
      throw error;
    });
  }

  const base64 = await encodedAlertSound;
  const binary = window.atob(base64);
  const audioBytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) audioBytes[index] = binary.charCodeAt(index);
  return context.decodeAudioData(audioBytes.buffer as ArrayBuffer);
}

async function playNotificationAlarm(context: AudioContext) {
  try {
    if (context.state === "closed") return;
    if (context.state === "suspended") await context.resume();
    if (context.state !== "running") return;

    const buffer = await loadUserAlertSound(context);
    if (context.state !== "running") return;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    gain.gain.value = 1.0;
    source.connect(gain);
    gain.connect(context.destination);
    source.start();
    source.stop(context.currentTime + 5);
  } catch (error) {
    console.warn("[MIRADGE alert sound]", error instanceof Error ? error.message : error);
  }
}

function decodeApplicationServerKey(base64Url: string): ArrayBuffer {
  const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/")
    + "=".repeat((4 - base64Url.length % 4) % 4);
  const binary = window.atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return buffer;
}

function notificationIcon(kind: UserNotification["kind"]) {
  if (kind === "reminder") return <BellRing className="h-4 w-4 text-primary" />;
  if (kind === "success") return <CheckCircle2 className="h-4 w-4 text-emerald-500" />;
  if (kind === "failure") return <CircleAlert className="h-4 w-4 text-destructive" />;
  if (kind === "skipped") return <Clock3 className="h-4 w-4 text-amber-500" />;
  return <Bell className="h-4 w-4 text-muted-foreground" />;
}

export function NotificationCenter({ enabled }: NotificationCenterProps) {
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [browserAlerts, setBrowserAlerts] = useState(() =>
    typeof window !== "undefined" && window.localStorage.getItem("miradge-browser-notifications") === "true",
  );
  const [soundAlerts, setSoundAlerts] = useState(() =>
    typeof window !== "undefined" && window.localStorage.getItem("miradge-sound-notifications") === "true",
  );
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushPublicKey, setPushPublicKey] = useState<string | null>(null);
  const [toast, setToast] = useState<UserNotification | null>(null);
  const knownIds = useRef(new Set<string>());
  const initialFetchDone = useRef(false);
  const toastTimer = useRef<number | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const refreshing = useRef(false);

  const refresh = useCallback(async () => {
    if (!enabled || refreshing.current) return;
    refreshing.current = true;
    try {
      const response = await apiFetch("/api/notifications?limit=30");
      if (!response.ok) {
        if (response.status !== 401) setError("Notifications could not be refreshed.");
        return;
      }
      const data = await response.json() as {
        notifications?: UserNotification[];
        unreadCount?: number;
        pushPublicKey?: string | null;
      };
      const items = Array.isArray(data.notifications) ? data.notifications : [];
      setNotifications(items);
      setUnreadCount(Number.isFinite(data.unreadCount) ? Number(data.unreadCount) : 0);
      if (typeof data.pushPublicKey === "string") setPushPublicKey(data.pushPublicKey);
      setError(null);

      if (!initialFetchDone.current) {
        for (const item of items) knownIds.current.add(item.id);
        initialFetchDone.current = true;
        return;
      }

      const fresh = items
        .filter((item) => !knownIds.current.has(item.id))
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
      for (const item of fresh) knownIds.current.add(item.id);
      if (!fresh.length) return;

      const newest = fresh[fresh.length - 1];
      setToast(newest);
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), 9000);

      if (browserAlerts && !pushSubscribed && "Notification" in window && Notification.permission === "granted") {
        for (const item of fresh) {
          try {
            const popup = new Notification(item.title, {
              body: item.body,
              icon: "/miradge.svg",
              tag: item.id,
            });
            popup.onclick = () => {
              window.focus();
              void apiFetch("/api/notifications", {
                method: "PATCH",
                body: JSON.stringify({ action: "mark_read", id: item.id }),
              }).then((response) => {
                if (response.ok) {
                  setNotifications((items) => items.map((candidate) =>
                    candidate.id === item.id
                      ? { ...candidate, read_at: candidate.read_at ?? new Date().toISOString() }
                      : candidate,
                  ));
                  if (!item.read_at) setUnreadCount((count) => Math.max(0, count - 1));
                }
              }).catch(() => {}).finally(() => {
                if (item.href) navigateToNotification(item.href);
              });
              popup.close();
            };
          } catch {
            // The inbox remains authoritative if the browser suppresses a popup.
          }
        }
      }
      if (soundAlerts && audioContextRef.current) {
        if (audioContextRef.current.state === "suspended") {
          void audioContextRef.current.resume().then(() => {
            if (soundAlerts) playNotificationAlarm(audioContextRef.current!);
          }).catch(() => {});
        } else {
          playNotificationAlarm(audioContextRef.current);
        }
      }
    } catch {
      // Poll failures are retried quietly; do not disrupt a conversation.
    } finally {
      refreshing.current = false;
    }
  }, [browserAlerts, enabled, pushSubscribed, soundAlerts]);

  useEffect(() => {
    if (!enabled) {
      setNotifications([]);
      setUnreadCount(0);
      setToast(null);
      knownIds.current.clear();
      initialFetchDone.current = false;
      return;
    }
    void refresh();
    // Realtime is the primary delivery path; this fast polling is a resilience
    // fallback for dropped websocket connections and mobile-tab suspension.
    const interval = window.setInterval(() => { void refresh(); }, 5000);
    return () => {
      window.clearInterval(interval);
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, [enabled, refresh]);

  useEffect(() => {
    window.localStorage.setItem("miradge-browser-notifications", String(browserAlerts));
  }, [browserAlerts]);

  useEffect(() => {
    window.localStorage.setItem("miradge-sound-notifications", String(soundAlerts));
  }, [soundAlerts]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const userId = data.session?.user.id;
        if (!active || !userId) return;

        channel = supabase
          .channel("miradge-notifications-" + userId)
          .on(
            "postgres_changes",
            {
              event: "INSERT",
              schema: "public",
              table: "user_notifications",
              filter: "user_id=eq." + userId,
            },
            () => {
              // Fetch the canonical unread count and current read/dismiss state.
              void refresh();
            },
          )
          .subscribe((status) => {
            if (status === "SUBSCRIBED") void refresh();
          });
      } catch (error) {
        console.warn("[MIRADGE notifications] Realtime connection unavailable; polling remains active.", error);
      }
    })();

    return () => {
      active = false;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [enabled, refresh]);

  // Restore this device's saved Push subscription automatically on reload.
  // No permission prompt is shown unless the user explicitly clicks Enable.
  useEffect(() => {
    if (!enabled || !browserAlerts || pushSubscribed ||
      !("serviceWorker" in navigator) || !("PushManager" in window) ||
      !("Notification" in window) || Notification.permission !== "granted") return;

    let active = true;
    void (async () => {
      try {
        const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        const subscription = await registration.pushManager.getSubscription();
        if (!active || !subscription) return;
        const response = await apiFetch("/api/notifications", {
          method: "POST",
          body: JSON.stringify({ action: "subscribe_push", subscription: subscription.toJSON() }),
        });
        if (active && response.ok) setPushSubscribed(true);
      } catch (error) {
        console.warn("[MIRADGE push] Could not restore this device's subscription; use Enable alerts to retry.", error);
      }
    })();

    return () => { active = false; };
  }, [browserAlerts, enabled, pushSubscribed]);

  // A remembered Sound preference survives reloads, but Chrome suspends AudioContext
  // until a real user gesture in the new page session. Unlock it on the first click/key.
  useEffect(() => {
    if (!enabled || !soundAlerts || audioContextRef.current?.state === "running" || !("AudioContext" in window)) return;
    const unlock = () => {
      try {
        const context = audioContextRef.current && audioContextRef.current.state !== "closed"
          ? audioContextRef.current
          : new window.AudioContext();
        audioContextRef.current = context;
        void context.resume().catch(() => {});
      } catch {
        // The explicit Sound control reports any browser-level audio failure.
      }
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [enabled, soundAlerts]);

  useEffect(() => {
    if (!enabled || !("serviceWorker" in navigator)) return;
    const onServiceWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type === "MIRADGE_PUSH_NOTIFICATION") void refresh();
    };
    navigator.serviceWorker.addEventListener("message", onServiceWorkerMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onServiceWorkerMessage);
  }, [enabled, refresh]);

  const toggleSoundAlerts = useCallback(async () => {
    setError(null);
    if (soundAlerts && audioContextRef.current?.state === "running") {
      setSoundAlerts(false);
      return;
    }

    try {
      if (!("AudioContext" in window)) {
        setError("Sound is not supported in this browser. In-app notifications will still work.");
        return;
      }
      // Create/resume within the user's click, as browsers block autoplay after reload.
      const context = audioContextRef.current && audioContextRef.current.state !== "closed"
        ? audioContextRef.current
        : new window.AudioContext();
      audioContextRef.current = context;
      await context.resume();
      if (context.state !== "running") {
        setError("Chrome blocked audio. Click the page once and check your device volume.");
        return;
      }
      setSoundAlerts(true);
      void playNotificationAlarm(context); // Plays the user's actual alarm audio for five seconds.
    } catch {
      setError("Chrome blocked sound. Click Sound again and check your tab/device volume.");
    }
  }, [soundAlerts]);

  const testNotificationSound = useCallback(async () => {
    setError(null);
    try {
      if (!("AudioContext" in window)) {
        setError("This browser does not support custom alert audio.");
        return;
      }
      const context = audioContextRef.current && audioContextRef.current.state !== "closed"
        ? audioContextRef.current
        : new window.AudioContext();
      audioContextRef.current = context;
      await context.resume();
      if (context.state !== "running") {
        setError("Chrome blocked audio. Click the page once and check your device volume.");
        return;
      }
      await playNotificationAlarm(context);
    } catch {
      setError("Could not play the custom alarm. Check Chrome and device volume, then retry.");
    }
  }, []);

  const markRead = useCallback(async (id: string) => {
    const item = notifications.find((candidate) => candidate.id === id);
    if (!item || item.read_at) return;
    const response = await apiFetch("/api/notifications", {
      method: "PATCH",
      body: JSON.stringify({ action: "mark_read", id }),
    });
    if (!response.ok) throw new Error("Could not mark notification as read.");
    const readAt = new Date().toISOString();
    setNotifications((items) => items.map((candidate) =>
      candidate.id === id ? { ...candidate, read_at: readAt } : candidate,
    ));
    setUnreadCount((count) => Math.max(0, count - 1));
  }, [notifications]);

  const markAllRead = useCallback(async () => {
    const response = await apiFetch("/api/notifications", {
      method: "PATCH",
      body: JSON.stringify({ action: "mark_all_read" }),
    });
    if (!response.ok) throw new Error("Could not mark notifications as read.");
    setNotifications((items) => items.map((item) => ({ ...item, read_at: item.read_at ?? new Date().toISOString() })));
    setUnreadCount(0);
  }, []);

  const dismiss = useCallback(async (id: string) => {
    const response = await apiFetch("/api/notifications?id=" + encodeURIComponent(id), { method: "DELETE" });
    if (!response.ok) throw new Error("Could not dismiss notification.");
    setNotifications((items) => items.filter((item) => item.id !== id));
    const target = notifications.find((item) => item.id === id);
    if (target && !target.read_at) setUnreadCount((count) => Math.max(0, count - 1));
  }, [notifications]);

  const requestBrowserAlerts = useCallback(async () => {
    setError(null);

    if (pushSubscribed) {
      try {
        const registration = await navigator.serviceWorker.getRegistration("/");
        const subscription = await registration?.pushManager.getSubscription();
        const endpoint = subscription?.endpoint ?? "";
        if (!subscription || !endpoint) {
          setPushSubscribed(false);
          setBrowserAlerts(false);
          return;
        }
        await subscription.unsubscribe();
        const response = await apiFetch("/api/notifications", {
          method: "POST",
          body: JSON.stringify({ action: "unsubscribe_push", endpoint }),
        });
        if (!response.ok) throw new Error("Could not turn off push alerts on this device.");
        setPushSubscribed(false);
        setBrowserAlerts(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not disable push alerts.");
      }
      return;
    }

    if (!("Notification" in window)) {
      setError("This browser does not support desktop notifications. In-app reminders still work.");
      return;
    }
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setError("This browser does not support background push. Use Chrome or install MIRADGE as an app.");
      return;
    }

    // Unlock audio immediately in the click gesture; awaiting the permission prompt first can lose autoplay activation.
    let context: AudioContext | null = null;
    let audioActivation: Promise<void> | null = null;
    try {
      if ("AudioContext" in window) {
        context = audioContextRef.current && audioContextRef.current.state !== "closed"
          ? audioContextRef.current
          : new window.AudioContext();
        audioContextRef.current = context;
        audioActivation = context.resume().catch(() => {});
      }
    } catch {
      // Push can still work if this device has no Web Audio support.
    }

    try {
      let permission = Notification.permission;
      if (permission === "default") permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setBrowserAlerts(false);
        setError(
          permission === "denied"
            ? "Chrome has notifications blocked for miradge.in. Click the site controls icon beside the address bar → Site settings → Notifications → Allow, then return and click this button again."
            : "Notification permission was not granted. Allow notifications for miradge.in and retry.",
        );
        return;
      }

      setBrowserAlerts(true);
      let applicationServerKey = pushPublicKey;
      if (!applicationServerKey) {
        const configResponse = await apiFetch("/api/notifications?limit=1&includePushKey=1");
        const config = await configResponse.json().catch(() => ({})) as {
          pushPublicKey?: string | null;
          pushSupported?: boolean;
        };
        if (!configResponse.ok || !config.pushPublicKey) {
          throw new Error("MIRADGE couldn't load its push key. Refresh the page and retry; if it repeats, contact support.");
        }
        applicationServerKey = config.pushPublicKey;
        setPushPublicKey(applicationServerKey);
      }

      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeApplicationServerKey(applicationServerKey),
        });
      }

      const saved = await apiFetch("/api/notifications", {
        method: "POST",
        body: JSON.stringify({ action: "subscribe_push", subscription: subscription.toJSON() }),
      });
      const savedBody = await saved.json().catch(() => ({})) as { error?: string };
      if (!saved.ok) throw new Error(savedBody.error ?? "MIRADGE could not save this device's push subscription.");

      setPushSubscribed(true);
      if (context && audioActivation) {
        await audioActivation;
        if (context.state === "running") {
          setSoundAlerts(true);
          void playNotificationAlarm(context); // Verify the exact supplied five-second sound during setup.
        } else {
          setError("Push is enabled. Click Sound on to unlock the alarm audio for this browser session.");
        }
      } else {
        setError("Push is enabled, but this browser does not support the custom sound. OS notification sound may still play.");
      }
    } catch (err) {
      console.error("[MIRADGE enable push]", err);
      setError(err instanceof Error ? err.message : "Could not enable push notifications.");
    }
  }, [pushPublicKey, pushSubscribed]);

  const openNotification = useCallback(async (item: UserNotification) => {
    try {
      await markRead(item.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update notification.");
    }
    setOpen(false);
    setToast(null);
    if (item.href) navigateToNotification(item.href);
  }, [markRead]);

  if (!enabled) return null;

  return (
    <>
      <div className="fixed right-3 top-3 z-[80]">
        <button
          type="button"
          aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"}
          aria-expanded={open}
          onClick={() => { setOpen((value) => !value); setToast(null); }}
          className="relative flex h-10 w-10 items-center justify-center rounded-full border border-border bg-background/90 text-foreground shadow-lg backdrop-blur-xl transition hover:bg-secondary"
        >
          <Bell className="h-4 w-4" />
          {unreadCount > 0 && (
            <span className="absolute -right-1 -top-1 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>

        {open && (
          <section
            aria-label="Notifications"
            className="absolute right-0 top-12 flex max-h-[min(76vh,620px)] w-[min(92vw,390px)] flex-col overflow-hidden rounded-2xl border border-border bg-background/95 text-foreground shadow-2xl backdrop-blur-2xl"
          >
            <header className="flex items-center gap-3 border-b border-border p-4">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">Notifications</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {unreadCount ? `${unreadCount} unread` : "You're all caught up"}
                </p>
              </div>
              {unreadCount > 0 && (
                <button
                  type="button"
                  title="Mark all as read"
                  aria-label="Mark all as read"
                  onClick={() => { setLoading(true); void markAllRead().catch((err) => setError(err.message)).finally(() => setLoading(false)); }}
                  disabled={loading}
                  className="rounded-lg p-2 text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50"
                >
                  <CheckCheck className="h-4 w-4" />
                </button>
              )}
              <button type="button" aria-label="Close notifications" onClick={() => setOpen(false)} className="rounded-lg p-2 text-muted-foreground hover:bg-secondary">
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="flex flex-wrap gap-2 border-b border-border px-3 py-2.5">
              <button
                type="button"
                onClick={() => void requestBrowserAlerts()}
                className={`rounded-full border px-3 py-1.5 text-[10px] font-medium ${pushSubscribed ? "border-primary/50 bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-secondary"}`}
              >
                {pushSubscribed ? "Push alerts on · turn off" : "Enable push alerts"}
              </button>
              <button
                type="button"
                aria-pressed={soundAlerts}
                onClick={() => void toggleSoundAlerts()}
                className={`rounded-full border px-3 py-1.5 text-[10px] font-medium ${soundAlerts ? "border-primary/50 bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-secondary"}`}
              >
                {soundAlerts ? "Sound on · click to turn off" : "Enable sound"}
              </button>
              <button
                type="button"
                onClick={() => void testNotificationSound()}
                className="rounded-full border border-border px-3 py-1.5 text-[10px] font-medium text-muted-foreground hover:bg-secondary"
              >
                Test sound · 5 sec
              </button>
              <button type="button" onClick={() => void refresh()} className="ml-auto rounded-full border border-border px-3 py-1.5 text-[10px] text-muted-foreground hover:bg-secondary">
                Refresh
              </button>
            </div>

            {error && <p role="status" className="border-b border-border px-4 py-2 text-xs text-destructive">{error}</p>}

            <p className="border-b border-border px-4 py-2 text-[10px] leading-4 text-muted-foreground">
              Push alerts work with MIRADGE in another tab or closed once enabled. The custom 5-second sound plays while this page is open and audio is unlocked; with no open tab, Chrome and your operating system control the notification tone.
            </p>
            <div className="min-h-24 flex-1 overflow-y-auto">
              {notifications.length === 0 ? (
                <div className="px-5 py-10 text-center">
                  <Bell className="mx-auto h-6 w-6 text-muted-foreground/60" />
                  <p className="mt-3 text-sm font-medium">No notifications yet</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">Scheduled reminders and completed tasks will appear here.</p>
                </div>
              ) : notifications.map((item) => (
                <div key={item.id} className={`group flex gap-3 border-b border-border/70 px-4 py-3 transition hover:bg-secondary/40 ${item.read_at ? "opacity-75" : "bg-primary/[0.04]"}`}>
                  <div className="mt-0.5 shrink-0">{notificationIcon(item.kind)}</div>
                  <button type="button" onClick={() => void openNotification(item)} className="min-w-0 flex-1 text-left">
                    <div className="flex items-start gap-2">
                      <span className="min-w-0 flex-1 text-xs font-semibold leading-5">{item.title}</span>
                      {!item.read_at && <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />}
                      {item.href && <ExternalLink className="mt-1 h-3 w-3 shrink-0 text-muted-foreground" />}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">{item.body}</p>
                    <p className="mt-1.5 text-[10px] text-muted-foreground/80">{new Date(item.created_at).toLocaleString()}</p>
                  </button>
                  <button
                    type="button"
                    aria-label={`Dismiss ${item.title}`}
                    title="Dismiss"
                    onClick={() => void dismiss(item.id).catch((err) => setError(err.message))}
                    className="h-7 shrink-0 rounded-md px-1 text-muted-foreground opacity-100 hover:bg-secondary hover:text-foreground sm:opacity-0 sm:group-hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {toast && (
        <div className="fixed left-1/2 top-14 z-[79] w-[min(92vw,480px)] -translate-x-1/2" aria-live="polite" role="status">
          <button
            type="button"
            onClick={() => void openNotification(toast)}
            className="flex w-full items-start gap-3 rounded-2xl border border-primary/30 bg-background/95 p-4 text-left text-foreground shadow-2xl backdrop-blur-2xl"
          >
            <div className="mt-0.5 shrink-0">{notificationIcon(toast.kind)}</div>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">{toast.title}</span>
              <span className="mt-1 block text-xs leading-5 text-muted-foreground">{toast.body}</span>
            </span>
            <X
              className="h-4 w-4 shrink-0 text-muted-foreground"
              onClick={(event) => { event.stopPropagation(); setToast(null); }}
            />
          </button>
        </div>
      )}
    </>
  );
}

function navigateToNotification(href: string) {
  try {
    const target = new URL(href, window.location.origin);
    if (target.origin !== window.location.origin) return;
    if (target.pathname === "/workspace") {
      const tab = target.searchParams.get("tab");
      const validTabs = new Set(["overview", "projects", "research", "files", "data", "artifacts", "agent", "apps", "memory", "reminders", "schedules", "activity"]);
      if (tab && validTabs.has(tab)) window.localStorage.setItem("miradge-workspace-tab", tab);
    }
    window.location.assign(target.pathname + target.search + target.hash);
  } catch {
    // Ignore invalid internal links.
  }
}
