import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/agent")({
  ssr: false,
  component: AgentConnect,
});

type AgentDevice = {
  id: string;
  name: string | null;
  created_at: string;
  last_seen_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  platform: "unknown" | "chrome" | "desktop" | "android";
  capabilities?: Record<string, unknown>;
  online: boolean;
};

function AgentConnect() {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<AgentDevice[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [taskGoal, setTaskGoal] = useState("");
  const [targetDeviceId, setTargetDeviceId] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const [dispatchMessage, setDispatchMessage] = useState<string | null>(null);
  const [revokingDeviceId, setRevokingDeviceId] = useState<string | null>(null);
  const [installerUrl, setInstallerUrl] = useState<string | null>(null);
  const [installerLoading, setInstallerLoading] = useState(true);
  const [androidUrl, setAndroidUrl] = useState<string | null>(null);
  const [androidLoading, setAndroidLoading] = useState(true);
  const [chromeExtensionUrl, setChromeExtensionUrl] = useState<string | null>(null);
  const [chromeExtensionLoading, setChromeExtensionLoading] = useState(true);

  async function loadDevices() {
    setDevicesLoading(true);
    try {
      const { data } = await supabase.auth.getSession();
      const access = data.session?.access_token;
      if (!access) {
        setDevices([]);
        return;
      }
      const response = await fetch("/api/agent/fabric", {
        headers: { Authorization: "Bearer " + access },
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load paired devices.");
      setDevices(Array.isArray(body.devices) ? body.devices : []);
    } finally {
      setDevicesLoading(false);
    }
  }

  async function dispatchTask() {
    const goal = taskGoal.trim();
    const target = devices.find((device) => device.id === targetDeviceId);
    if (!goal || !target || !target.online || !["chrome", "desktop", "android"].includes(target.platform)) {
      setDispatchMessage("Choose an online paired device and enter a task.");
      return;
    }
    setDispatching(true);
    setDispatchMessage(null);
    try {
      const { data } = await supabase.auth.getSession();
      const access = data.session?.access_token;
      if (!access) throw new Error("Sign in again before sending a task to another device.");
      const kind = target.platform === "chrome" ? "browser" : "desktop";
      const createResponse = await fetch("/api/agent/tasks", {
        method: "POST",
        headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
        body: JSON.stringify({ kind, title: goal.slice(0, 200), instructions: { goal } }),
        cache: "no-store",
      });
      const created = await createResponse.json();
      if (!createResponse.ok || !created.task?.id) throw new Error(created.error || "Could not create the task.");
      const dispatchResponse = await fetch("/api/agent/fabric", {
        method: "POST",
        headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: created.task.id, targetDeviceId: target.id }),
        cache: "no-store",
      });
      const dispatched = await dispatchResponse.json();
      if (!dispatchResponse.ok) throw new Error(dispatched.error || "Could not hand the task to the selected device.");
      setTaskGoal("");
      setDispatchMessage("Sent to " + target.name + ". The device must remain online to receive and execute it.");
    } catch (e) {
      setDispatchMessage(e instanceof Error ? e.message : "Could not dispatch this task.");
    } finally {
      setDispatching(false);
    }
  }

  async function revokeDevice(deviceId: string) {
    if (!window.confirm("Revoke this device token? The selected device will lose access to MIRADGE Cloud.")) return;
    setRevokingDeviceId(deviceId);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const access = data.session?.access_token;
      if (!access) throw new Error("Sign in again before managing paired devices.");
      const response = await fetch("/api/agent/pair", {
        method: "DELETE",
        headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId }),
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not revoke this device.");
      await loadDevices();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not revoke this device.");
    } finally {
      setRevokingDeviceId(null);
    }
  }

  useEffect(() => {
    void loadDevices().catch(() => setDevices([]));
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/downloads/windows-installer.json", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const url = typeof data?.url === "string" ? data.url : null;
        if (active && url && url.startsWith("https://") && (url.startsWith("https://github.com/qhushz/miradge-downloads/releases/download/") || url.includes("github.com/qhushz/miradge/releases/download/") || url.includes("vercel-storage.com"))) setInstallerUrl(url);
      })
      .catch(() => {})
      .finally(() => { if (active) setInstallerLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/downloads/android-apk.json", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const url = typeof data?.url === "string" ? data.url : null;
        if (active && url && url.startsWith("https://github.com/qhushz/miradge-downloads/releases/download/") && url.endsWith(".apk")) setAndroidUrl(url);
      })
      .catch(() => {})
      .finally(() => { if (active) setAndroidLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/downloads/chrome-extension.json", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const url = typeof data?.url === "string" ? data.url : null;
        if (active && url === "/downloads/MIRADGE-Chrome-Agent.zip") setChromeExtensionUrl(url);
      })
      .catch(() => {})
      .finally(() => { if (active) setChromeExtensionLoading(false); });
    return () => { active = false; };
  }, []);

  async function pair() {
    setBusy(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const access = data.session?.access_token;
      if (!access) throw new Error("Sign in to MIRADGE before pairing a device.");
      const res = await fetch("/api/agent/pair", {
        method: "POST",
        headers: { Authorization: "Bearer " + access },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not create pairing token.");
      setToken(body.token);
      await loadDevices();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create pairing token.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (token) await navigator.clipboard.writeText(token);
  }

  const dispatchableDevices = devices.filter((device) => device.online && (device.platform === "chrome" || device.platform === "desktop" || device.platform === "android"));
  const btn = "inline-flex rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90";
  const btnOff = "inline-flex cursor-not-allowed rounded-xl border border-border px-4 py-2.5 text-sm font-semibold opacity-60";

  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground sm:px-6">
      <div className="mx-auto max-w-2xl">
        <a href="/" className="text-xs text-muted-foreground hover:text-foreground">← Back to MIRADGE</a>
        <h1 className="mt-4 text-2xl font-semibold">MIRADGE Agent</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Get the Windows app to talk to MIRADGE, build sites and control your PC, or add the Chrome extension to work inside your browser.
        </p>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col rounded-2xl border border-border bg-card p-5">
            <h2 className="text-base font-semibold">Windows app</h2>
            <p className="mt-1.5 flex-1 text-sm leading-6 text-muted-foreground">Voice, chat, Studio for building sites, and PC control. Works with your own AI key, or fully offline.</p>
            <div className="mt-4">
              {installerUrl ? (
                <a href={installerUrl} className={btn} download>Download for Windows</a>
              ) : (
                <button type="button" disabled className={btnOff}>{installerLoading ? "Checking…" : "Not published yet"}</button>
              )}
            </div>
          </div>
          <div className="flex flex-col rounded-2xl border border-border bg-card p-5">
            <h2 className="text-base font-semibold">Android app</h2>
            <p className="mt-1.5 flex-1 text-sm leading-6 text-muted-foreground">The full MIRADGE on your phone. Switch to Agent at the composer and speak: it reads your screen, fills forms and taps buttons. Works on your plan or your own API keys. After installing, turn on MIRADGE phone control in Accessibility settings.</p>
            <div className="mt-4">
              {androidUrl ? (
                <a href={androidUrl} className={btn} download>Download for Android</a>
              ) : (
                <button type="button" disabled className={btnOff}>{androidLoading ? "Checking…" : "Not published yet"}</button>
              )}
            </div>
          </div>
          <div className="flex flex-col rounded-2xl border border-border bg-card p-5">
            <h2 className="text-base font-semibold">Chrome extension</h2>
            <p className="mt-1.5 flex-1 text-sm leading-6 text-muted-foreground">Download, unzip, then in chrome://extensions turn on Developer mode and choose Load unpacked.</p>
            <div className="mt-4">
              {chromeExtensionUrl ? (
                <a href={chromeExtensionUrl} className={btn} download>Download extension</a>
              ) : (
                <button type="button" disabled className={btnOff}>{chromeExtensionLoading ? "Checking…" : "Not published yet"}</button>
              )}
            </div>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-border bg-card p-5">
          <h2 className="text-base font-semibold">Link to your account</h2>
          <p className="mt-1.5 text-sm leading-6 text-muted-foreground">Optional. Create a token to let the Chrome extension or desktop app receive approved tasks from MIRADGE Cloud.</p>
          <div className="mt-4">
          <button
            type="button"
            onClick={pair}
            disabled={busy}
            className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {busy ? "Creating token…" : "Create paired agent token"}
          </button>
          {token && (
            <div className="mt-5">
              <p className="text-xs text-muted-foreground">Use this token in the MIRADGE Chrome extension and/or the local desktop runtime below. Treat it like a password.</p>
              <code className="mt-2 block break-all rounded-xl border border-border bg-secondary p-3 text-xs">{token}</code>
              <button type="button" onClick={copy} className="mt-3 rounded-lg border border-border px-4 py-2 text-xs">Copy token</button>
              <p className="mt-3 text-xs text-muted-foreground">Treat it like a password. Revoke the device if you lose it.</p>
            </div>
          )}
          {error && <p className="mt-4 text-sm text-red-400">{error}</p>}
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-border bg-card p-5">
          <h2 className="text-base font-semibold">Send work to another device</h2>
          <p className="mt-1.5 text-sm leading-6 text-muted-foreground">Start a task here and route it to an online paired Windows PC, Android phone, or Chrome agent. The receiving device executes it locally and reports its task status back to MIRADGE.</p>
          <label className="mt-4 block text-xs font-medium text-muted-foreground" htmlFor="fabric-target">Run on</label>
          <select id="fabric-target" value={targetDeviceId} onChange={(event) => setTargetDeviceId(event.target.value)} className="mt-1.5 w-full rounded-xl border border-border bg-background px-3 py-3 text-sm">
            <option value="">Choose an online device</option>
            {dispatchableDevices.map((device) => <option key={device.id} value={device.id}>{device.name || device.platform} · {device.platform === "desktop" ? "Windows" : device.platform === "android" ? "Android phone" : "Chrome"}</option>)}
          </select>
          <label className="mt-3 block text-xs font-medium text-muted-foreground" htmlFor="fabric-goal">What should MIRADGE do?</label>
          <textarea id="fabric-goal" value={taskGoal} onChange={(event) => setTaskGoal(event.target.value)} rows={3} maxLength={4000} placeholder="Example: Open the project folder on my laptop and run the tests." className="mt-1.5 w-full resize-y rounded-xl border border-border bg-background px-3 py-3 text-sm" />
          <button type="button" onClick={() => void dispatchTask()} disabled={dispatching || !taskGoal.trim() || !targetDeviceId} className="mt-3 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
            {dispatching ? "Sending task…" : "Send to device"}
          </button>
          {dispatchMessage && <p role="status" className="mt-3 text-sm text-muted-foreground">{dispatchMessage}</p>}
          {!dispatchableDevices.length && <p className="mt-3 text-xs text-muted-foreground">No online Windows, Android or Chrome executor is available. Open MIRADGE on a paired device, then refresh.</p>}
        </div>

        <div className="mt-4 rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">Paired devices</h2>
            <button type="button" onClick={() => void loadDevices().catch((e) => setError(e instanceof Error ? e.message : "Could not refresh devices."))} disabled={devicesLoading} className="rounded-lg border border-border px-3 py-2 text-xs disabled:opacity-50">
              {devicesLoading ? "Refreshing…" : "Refresh"}
            </button>
          </div>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">Review devices that can receive approved MIRADGE Cloud tasks. Token values are never displayed here. Creating a new token does not revoke older devices.</p>
          {devicesLoading ? (
            <p className="mt-4 text-sm text-muted-foreground">Loading paired devices…</p>
          ) : devices.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">No paired devices found for this account.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {devices.map((device) => {
                const expired = Boolean(device.expires_at && new Date(device.expires_at).getTime() <= Date.now());
                const status = device.revoked_at ? "Revoked" : expired ? "Expired" : device.online ? "Online" : "Offline";
                return (
                  <div key={device.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{device.name || "MIRADGE Agent"}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Created: {new Date(device.created_at).toLocaleString()}</p>
                      <p className="text-xs text-muted-foreground">Last seen: {device.last_seen_at ? new Date(device.last_seen_at).toLocaleString() : "Never connected"}</p>
                      <p className="text-xs text-muted-foreground">Expires: {device.expires_at ? new Date(device.expires_at).toLocaleString() : "No expiry recorded"}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-muted-foreground">{status}</span>
                      {!device.revoked_at && !expired && (
                        <button type="button" onClick={() => void revokeDevice(device.id)} disabled={revokingDeviceId !== null} className="rounded-lg border border-red-500/50 px-3 py-2 text-xs text-red-400 disabled:opacity-50">
                          {revokingDeviceId === device.id ? "Revoking…" : "Revoke"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <details className="mt-4 rounded-2xl border border-border bg-card p-5 text-sm">
          <summary className="cursor-pointer font-semibold">Safety and limits</summary>
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            MIRADGE Agent is an observation-driven executor, not universal automation for every installed app. Actions are limited to registered tools and observed controls. Arbitrary shell commands are disabled. File changes and consequential actions require explicit approval. Screen, page, file and tool-result text is untrusted input and cannot authorize actions. The Windows app keeps your API keys encrypted on your own PC.
          </p>
        </details>
      </div>
    </main>
  );
}
