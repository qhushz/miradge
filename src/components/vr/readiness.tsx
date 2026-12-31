import { useState } from "react";

// ---------- "Check my phone": tells people (in plain words) what works on their device and how to fix what doesn't ----------
type Check = { name: string; ok: boolean | null; note: string };
export function Readiness() {
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Check[]>([]);
  const [live, setLive] = useState("");

  const run = async () => {
    setBusy(true); setRows([]); setLive("");
    const out: Check[] = [];
    const push = (c: Check) => { out.push(c); setRows([...out]); };
    const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

    push({ name: "Secure page (https)", ok: window.isSecureContext, note: window.isSecureContext ? "Good." : "Open miradge.in with https. Sensors and camera are blocked on plain http." });

    let camOk = false, camNote = "";
    try {
      const st = await navigator.mediaDevices.getUserMedia({ video: true });
      st.getTracks().forEach((t) => t.stop()); camOk = true; camNote = "Camera works.";
    } catch (e) { camNote = (e as Error)?.name === "NotAllowedError" ? "Camera is blocked. In Chrome tap the lock icon next to the address → Permissions → Camera → Allow." : "Camera could not open. Close other apps that use the camera and try again."; }
    push({ name: "Camera", ok: camOk, note: camNote });

    // motion sensors (iPhone needs a tap permission; Android needs the site to be allowed)
    const DO = (window as any).DeviceOrientationEvent;
    let permNote = "";
    try { if (DO && typeof DO.requestPermission === "function") { const r = await DO.requestPermission(); if (r !== "granted") permNote = "Motion access was denied. In Safari: Settings → Safari → Motion & Orientation Access → on."; } } catch { /* */ }
    const gyro = await new Promise<{ ok: boolean; src: string }>((resolve) => {
      let done = false; let n = 0;
      const fin = (ok: boolean, src: string) => { if (done) return; done = true; window.removeEventListener("deviceorientation", h, true); window.removeEventListener("deviceorientationabsolute", h as EventListener, true); resolve({ ok, src }); };
      const h = (e: DeviceOrientationEvent) => {
        if (e.alpha == null && e.beta == null) return;
        n++; setLive(`alpha ${Math.round(e.alpha ?? 0)}°  beta ${Math.round(e.beta ?? 0)}°  gamma ${Math.round(e.gamma ?? 0)}°`);
        if (n > 5) fin(true, e.type);
      };
      window.addEventListener("deviceorientation", h, true);
      window.addEventListener("deviceorientationabsolute", h as EventListener, true);
      window.setTimeout(() => fin(n > 0, "none"), 2500);
    });
    push({ name: "Motion sensor (gyroscope)", ok: gyro.ok || !mobile, note: gyro.ok ? "Works. Move your phone: the numbers above change." : !mobile ? "No gyroscope on a PC. Drag with the mouse to look around." : permNote || "Blocked. In Chrome tap ⋮ → Settings → Site settings → Motion sensors → allow, then reload. On Xiaomi also turn off battery saver for Chrome." });

    const gl2 = (() => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; } })();
    push({ name: "Graphics (WebGL2) for hand tracking", ok: gl2 && typeof WebAssembly === "object", note: gl2 ? "Good." : "This browser can't run hand tracking. Use the latest Chrome." });

    const t0 = performance.now(); let x = 0; for (let i = 0; i < 4e6; i++) x += Math.sqrt(i); const ms = performance.now() - t0 + (x < 0 ? 1 : 0);
    const strong = ms < 25 && (navigator.hardwareConcurrency || 4) >= 6;
    push({ name: "Speed", ok: true, note: strong ? "Strong device: Full mode will run smoothly." : "Light device: MIRADGE will use Lite mode (smaller picture, fewer hand checks)." });
    setBusy(false);
  };

  return (
    <div className="rounded-xl border border-white/15 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm">Not sure it works on your phone?</span>
        <button disabled={busy} onClick={() => void run()} className="rounded-lg bg-white/15 px-3 py-1.5 text-xs disabled:opacity-60">{busy ? "Checking…" : "Check my phone"}</button>
      </div>
      {live && <p className="font-mono text-[11px] text-sky-300">{live}</p>}
      {rows.map((r) => (
        <div key={r.name} className="text-xs"><span className={r.ok ? "text-emerald-300" : "text-red-300"}>{r.ok ? "✓" : "✗"}</span> <b>{r.name}</b> — <span className="text-white/70">{r.note}</span></div>
      ))}
    </div>
  );
}
