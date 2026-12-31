import { createFileRoute, Link } from "@tanstack/react-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

// MIRADGE VR: your camera is the passthrough. Windows float in the room around you (pinned in 3D, they stay
// put when you turn your head — gyroscope on phones, drag-to-look on PC). You control them with hand pinches
// or, on weak phones, by just looking at a button for a second (gaze). Everything runs in your browser.
// The camera picture and hand positions never leave your device; only YouTube search text is sent to MIRADGE.
// Hand tracking: Google MediaPipe Hands (Apache-2.0), self-hosted under /vr/hands.

export const Route = createFileRoute("/vr")({
  ssr: false,
  head: () => ({ meta: [{ title: "MIRADGE VR — your camera, floating windows, hand control" }] }),
  component: VrPage,
});

type Kind = "video" | "memory" | "keyboard" | "help" | "apps" | "g2048" | "ttt" | "pairs" | "maps";
type Win = { id: string; kind: Kind; az: number; el: number; w: number };
type Lm = { x: number; y: number }[];
type HandView = { id: number; fx: number; fy: number; pinch: boolean; lm: Lm };
type VideoHit = { id: string; title: string };
type Mat = number[][];

const P = 1000; // CSS perspective (logical px)
const R = 820; // distance of windows from you (logical px)
const MEM_KEY = "miradge.vr.memory.v1";
const TITLES: Record<Kind, string> = { video: "YouTube", memory: "Memory", keyboard: "Keyboard", help: "How to use", apps: "Apps", g2048: "2048", ttt: "Tic-Tac-Toe", pairs: "Match pairs", maps: "Maps" };
const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const DEG = Math.PI / 180;

// ---------- small math helpers (3x3 rotations, three.js-style world: x right, y up, camera looks down -z) ----------
const matMul = (a: Mat, b: Mat): Mat => a.map((_, r) => b[0].map((__, c) => a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c]));
const rotY = (t: number): Mat => [[Math.cos(t), 0, Math.sin(t)], [0, 1, 0], [-Math.sin(t), 0, Math.cos(t)]];
const rotX = (t: number): Mat => [[1, 0, 0], [0, Math.cos(t), -Math.sin(t)], [0, Math.sin(t), Math.cos(t)]];
const IDENT: Mat = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

type Q = [number, number, number, number];
function qMul(a: Q, b: Q): Q {
  return [
    a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
    a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
    a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
function qFromDevice(alpha: number, beta: number, gamma: number, orient: number): Q {
  const x = beta * DEG, y = alpha * DEG, z = -gamma * DEG;
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  let q: Q = [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 - s1 * s2 * c3,
    c1 * c2 * c3 + s1 * s2 * s3,
  ];
  q = qMul(q, [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
  const h = (-orient * DEG) / 2;
  return qMul(q, [0, 0, Math.sin(h), Math.cos(h)]);
}
function qToMat([x, y, z, w]: Q): Mat {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

function loadMemory(): string[] {
  try { const v = JSON.parse(localStorage.getItem(MEM_KEY) || "[]"); return Array.isArray(v) ? v.filter((s) => typeof s === "string").slice(0, 200) : []; } catch { return []; }
}
function saveMemory(items: string[]) { try { localStorage.setItem(MEM_KEY, JSON.stringify(items.slice(0, 200))); } catch { /* storage blocked */ } }

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[data-src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src; s.async = true; s.dataset.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Could not load hand tracking."));
    document.head.appendChild(s);
  });
}

function detectLowEnd(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const cores = navigator.hardwareConcurrency || 4;
  const mem = nav.deviceMemory ?? 4;
  return mobile ? cores <= 6 || mem <= 4 : cores <= 4 || mem <= 2;
}

function VrPage() {
  const [phase, setPhase] = useState<"intro" | "starting" | "live">("intro");
  const [facing, setFacing] = useState<"user" | "environment">("environment");
  const [stereo, setStereo] = useState(false);
  const [error, setError] = useState("");
  const [lite, setLite] = useState(true);
  const [handsOn, setHandsOn] = useState(false);
  const [gaze, setGaze] = useState(true);
  const [gyro, setGyro] = useState(false);
  const [gyroSrc, setGyroSrc] = useState("");
  const [menuOpen, setMenuOpen] = useState(true);
  const [fx, setFx] = useState(true);
  const fxRef = useRef(true); fxRef.current = fx;
  const [wins, setWins] = useState<Win[]>([]);
  const [memory, setMemory] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const [toast, setToast] = useState("");
  const [videoHits, setVideoHits] = useState<VideoHit[]>([]);
  const [playing, setPlaying] = useState("");
  const [videoBusy, setVideoBusy] = useState(false);
  const [box, setBox] = useState({ w: 800, h: 400 });
  const [handStat, setHandStat] = useState<"off" | "loading" | "none" | "tracking" | "error">("off");
  const statRef = useRef("off");
  const setStat = (v: "off" | "loading" | "none" | "tracking" | "error") => { if (statRef.current !== v) { statRef.current = v; setHandStat(v); } };

  const streamRef = useRef<MediaStream | null>(null);
  const videosRef = useRef<HTMLVideoElement[]>([]);
  const eyeRef = useRef<HTMLDivElement | null>(null);
  const sceneEls = useRef<HTMLDivElement[]>([]);
  const canvasEls = useRef<HTMLCanvasElement[]>([]);
  const reticleEls = useRef<HTMLDivElement[]>([]);
  const handsRef = useRef<{ send: (i: { image: CanvasImageSource }) => Promise<void>; close?: () => void } | null>(null);
  const handViews = useRef<HandView[]>([]);
  const winsRef = useRef(wins); winsRef.current = wins;
  const facingRef = useRef(facing); facingRef.current = facing;
  const stereoRef = useRef(stereo); stereoRef.current = stereo;
  const kRef = useRef(1);
  const recogRef = useRef<{ stop: () => void } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const grabs = useRef<Map<number, { kind: "drag" | "scroll"; id?: string; el?: HTMLElement; lastY: number }>>(new Map());
  const pinchPrev = useRef<Map<number, boolean>>(new Map());
  const smooth = useRef<Map<number, { x: number; y: number }>>(new Map());
  const scaleRef = useRef<{ id: string; dist: number; w: number } | null>(null);
  // look direction
  const devQ = useRef<Q | null>(null);
  const man = useRef({ yaw: 0, pitch: 0, yaw0: 0 });
  const look = useRef({ yaw: 0, pitch: 0, rc: IDENT as Mat });

  const k = Math.min(1.3, Math.max(0.45, box.h / 700));
  kRef.current = k;

  useEffect(() => { setMemory(loadMemory()); }, []);

  const say = useCallback((text: string) => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 3500);
  }, []);

  const remember = useCallback((text: string) => {
    const clean = text.replace(/\s+/g, " ").trim().slice(0, 300);
    if (!clean) return;
    setMemory((prev) => { const next = [clean, ...prev.filter((m) => m !== clean)].slice(0, 200); saveMemory(next); return next; });
    say("Remembered");
  }, [say]);

  // ---- windows live at a spot in the room (az = left/right degrees, el = up/down degrees) ----
  const spawn = useCallback((kind: Kind) => {
    const { yaw, pitch } = look.current;
    const set: Record<Kind, { da: number; de: number; w: number }> = {
      video: { da: 0, de: 2, w: 480 }, memory: { da: 34, de: 4, w: 300 },
      keyboard: { da: 0, de: -26, w: 560 }, help: { da: -32, de: 4, w: 320 },
      apps: { da: 0, de: 2, w: 440 }, g2048: { da: 30, de: 2, w: 340 }, ttt: { da: 30, de: 2, w: 320 },
      pairs: { da: 30, de: 2, w: 360 }, maps: { da: -30, de: 2, w: 520 },
    };
    const s = set[kind];
    return { id: `w-${kind}-${Date.now()}`, kind, az: yaw + s.da, el: Math.max(-70, Math.min(70, pitch + s.de)), w: s.w } as Win;
  }, []);

  const openWin = useCallback((kind: Kind) => {
    setWins((prev) => {
      const ex = prev.find((w) => w.kind === kind);
      return ex ? prev.filter((w) => w.id !== ex.id) : [...prev, spawn(kind)];
    });
  }, [spawn]);
  const ensureWin = useCallback((kind: Kind) => setWins((p) => (p.some((w) => w.kind === kind) ? p : [...p, spawn(kind)])), [spawn]);
  const closeWin = useCallback((id: string) => setWins((p) => p.filter((w) => w.id !== id)), []);
  const bringFront = useCallback((id: string) => setWins((p) => { const w = p.find((x) => x.id === id); return w && p[p.length - 1] !== w ? [...p.filter((x) => x.id !== id), w] : p; }), []);

  // screen point (fractions of an eye) -> direction in the room
  const rayAt = useCallback((fx: number, fy: number) => {
    const kk = kRef.current;
    const el = eyeRef.current;
    const W = el?.clientWidth ?? 800, H = el?.clientHeight ?? 400;
    const dx = ((fx - 0.5) * W) / kk, dy = ((fy - 0.5) * H) / kk;
    const v = [dx, -dy, -P];
    const rc = look.current.rc;
    const d = [0, 1, 2].map((r) => rc[r][0] * v[0] + rc[r][1] * v[1] + rc[r][2] * v[2]);
    const len = Math.hypot(d[0], d[1], d[2]) || 1;
    return { az: Math.atan2(d[0], -d[2]) / DEG, el: Math.asin(d[1] / len) / DEG };
  }, []);

  const dragTo = useCallback((id: string, fx: number, fy: number) => {
    const r = rayAt(fx, fy);
    setWins((p) => p.map((w) => (w.id === id ? { ...w, az: r.az, el: Math.max(-75, Math.min(75, r.el)) } : w)));
  }, [rayAt]);

  // ---- YouTube ----
  const searchVideos = useCallback(async (q: string) => {
    const query = q.trim();
    if (!query) return;
    setVideoBusy(true); setVideoHits([]);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) { say("Sign in to MIRADGE to search videos"); return; }
      const res = await fetch(`/api/vr-video?q=${encodeURIComponent(query)}`, { headers: { Authorization: `Bearer ${token}` } });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { say(json?.error || "Video search is unavailable right now"); return; }
      const hits: VideoHit[] = Array.isArray(json.results) ? json.results : [];
      setVideoHits(hits);
      if (hits[0]) setPlaying(hits[0].id);
      else say("No videos found");
    } catch { say("Video search failed"); } finally { setVideoBusy(false); }
  }, [say]);

  const playUrlOrId = useCallback((input: string): boolean => {
    const m = input.match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([A-Za-z0-9_-]{11})/) || input.match(/^([A-Za-z0-9_-]{11})$/);
    if (!m) return false;
    setPlaying(m[1]); ensureWin("video");
    return true;
  }, [ensureWin]);

  // ---- camera ----
  const attachStream = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    for (const v of videosRef.current) if (v && v.srcObject !== stream) { v.srcObject = stream; void v.play().catch(() => {}); }
  }, []);

  const startCamera = useCallback(async (face: "user" | "environment", low: boolean) => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: face }, width: { ideal: low ? 640 : 1280 }, height: { ideal: low ? 480 : 720 }, frameRate: { ideal: low ? 24 : 30 } },
    });
    streamRef.current = stream;
    setFacing(face);
    attachStream();
  }, [attachStream]);

  // ---- gyroscope ----
  const startGyro = useCallback(async () => {
    const DO = (window as any).DeviceOrientationEvent;
    if (!DO) return false;
    try { if (typeof DO.requestPermission === "function") { const r = await DO.requestPermission(); if (r !== "granted") return false; } } catch { return false; }
    return true;
  }, []);

  useEffect(() => {
    if (phase !== "live") return;
    let got = false;
    const on = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      got = true; setGyro(true); setGyroSrc(e.type === "deviceorientationabsolute" ? "compass" : "motion");
      const orient = (screen.orientation?.angle ?? (window as any).orientation ?? 0) as number;
      const q = qFromDevice(e.alpha, e.beta, e.gamma, orient);
      const prev = devQ.current;
      if (!prev) { devQ.current = q; return; }
      // light smoothing to hide sensor jitter (nlerp)
      const dot = prev[0] * q[0] + prev[1] * q[1] + prev[2] * q[2] + prev[3] * q[3];
      const sgn = dot < 0 ? -1 : 1, a = 0.35;
      const n: Q = [0, 1, 2, 3].map((i) => prev[i] * (1 - a) + q[i] * sgn * a) as Q;
      const l = Math.hypot(...n) || 1;
      devQ.current = n.map((v) => v / l) as Q;
    };
    window.addEventListener("deviceorientation", on, true);
    window.addEventListener("deviceorientationabsolute", on as EventListener, true);
    let sensor: any = null;
    const t = window.setTimeout(() => {
      if (got) return;
      // Some phones don't send the old motion event. Try the newer sensor API (needs Chrome on Android).
      try {
        const S = (window as any).RelativeOrientationSensor;
        if (!S) throw new Error("none");
        sensor = new S({ frequency: 30, referenceFrame: "screen" });
        sensor.addEventListener("reading", () => {
          const q = sensor.quaternion as number[] | null;
          if (!q) return;
          const m = qToMat([q[0], q[1], q[2], q[3]]);
          let alpha: number, beta: number, gamma: number;
          if (m[2][2] > 0) { alpha = Math.atan2(-m[0][1], m[1][1]); beta = Math.asin(m[2][1]); gamma = Math.atan2(-m[2][0], m[2][2]); }
          else { alpha = Math.atan2(m[0][1], -m[1][1]); beta = -Math.asin(m[2][1]); beta += beta >= 0 ? -Math.PI : Math.PI; gamma = Math.atan2(m[2][0], -m[2][2]); }
          const nq = qFromDevice(alpha / DEG, beta / DEG, gamma / DEG, 0);
          const prev = devQ.current;
          if (!prev) { devQ.current = nq; setGyro(true); setGyroSrc("sensor"); return; }
          const dot = prev[0] * nq[0] + prev[1] * nq[1] + prev[2] * nq[2] + prev[3] * nq[3], sg = dot < 0 ? -1 : 1;
          const n = [0, 1, 2, 3].map((i) => prev[i] * 0.65 + nq[i] * sg * 0.35); const l = Math.hypot(n[0], n[1], n[2], n[3]) || 1;
          devQ.current = n.map((v) => v / l) as Q;
        });
        sensor.addEventListener("error", () => { setGyro(false); setGyroSrc(/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? "blocked" : "none"); });
        sensor.start();
      } catch { setGyro(false); setGyroSrc("none"); }
    }, 1200);
    return () => {
      try { sensor?.stop?.(); } catch { /* */ } window.removeEventListener("deviceorientation", on, true); window.removeEventListener("deviceorientationabsolute", on as EventListener, true); window.clearTimeout(t); };
  }, [phase]);

  // ---- render loop: only touches the DOM directly, never React state ----
  useEffect(() => {
    if (phase !== "live") return;
    let raf = 0;
    const loop = () => {
      const m = man.current;
      const yawOff = rotY(-(m.yaw - m.yaw0) * DEG);
      const pitchOff = rotX(m.pitch * DEG);
      const dev = devQ.current ? qToMat(devQ.current) : IDENT;
      const rc = matMul(matMul(yawOff, dev), pitchOff);
      const f = [-rc[0][2], -rc[1][2], -rc[2][2]];
      look.current = { yaw: Math.atan2(f[0], -f[2]) / DEG, pitch: Math.asin(Math.max(-1, Math.min(1, f[1]))) / DEG, rc };
      // view = transpose, then flip y for CSS
      const s = [1, -1, 1];
      const col = (c: number) => [0, 1, 2].map((r) => rc[c][r] * s[r] * s[c]);
      const c0 = col(0), c1 = col(1), c2 = col(2);
      const mtx = `matrix3d(${c0[0]},${c0[1]},${c0[2]},0,${c1[0]},${c1[1]},${c1[2]},0,${c2[0]},${c2[1]},${c2[2]},0,0,0,0,1)`;
      const ipd = stereoRef.current ? 14 : 0;
      sceneEls.current.forEach((el, i) => {
        if (!el) return;
        const dx = stereoRef.current ? (i === 0 ? ipd : -ipd) : 0;
        el.style.transform = `translate3d(${dx}px,0,0) ${mtx}`;
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  // track the size of the view
  useEffect(() => {
    if (phase !== "live") return;
    const el = eyeRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [phase, stereo]);

  const enter = useCallback(async (face: "user" | "environment") => {
    setError(""); setPhase("starting");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't open the camera. Use Chrome or Safari over https.");
      const low = detectLowEnd();
      setLite(low); setHandsOn(true); setGaze(low);
      await startGyro();
      await startCamera(face, low);
      man.current = { yaw: 0, pitch: 0, yaw0: 0 }; devQ.current = null;
      setWins([]);
      setPhase("live");
      setTimeout(() => setWins([spawn("help"), spawn("video")]), 600);
      try { await document.documentElement.requestFullscreen?.(); } catch { /* optional */ }
      try { await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.("landscape"); } catch { /* optional */ }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Camera permission was blocked. Allow the camera and try again.");
      setPhase("intro");
    }
  }, [startCamera, startGyro, spawn]);

  const flip = useCallback(async () => {
    try { await startCamera(facingRef.current === "user" ? "environment" : "user", lite); } catch { say("Could not switch camera"); }
  }, [startCamera, say, lite]);

  const recenter = useCallback(() => {
    // bring your windows back in front of you, keeping their arrangement
    setWins((p) => {
      if (!p.length) return p;
      const delta = look.current.yaw - p[0].az;
      return p.map((w) => ({ ...w, az: w.az + delta }));
    });
    say("Windows brought back in front of you");
  }, [say]);

  useEffect(() => { if (phase === "live") attachStream(); });

  // ---- hand tracking (light, adaptive) ----
  useEffect(() => {
    if (phase !== "live" || !handsOn) return;
    let cancelled = false;
    let timer = 0;
    setStat("loading");
    const work = document.createElement("canvas");
    const width = lite ? 320 : 480;
    (async () => {
      try {
        await loadScript("/vr/hands/hands.js");
        const Ctor = (window as unknown as { Hands?: new (c: { locateFile: (f: string) => string }) => any }).Hands;
        if (!Ctor) throw new Error("no hands");
        const h = new Ctor({ locateFile: (f: string) => `/vr/hands/${f}` });
        h.setOptions({ maxNumHands: lite ? 1 : 2, modelComplexity: 0, minDetectionConfidence: 0.4, minTrackingConfidence: 0.4 });
        h.onResults((r: { multiHandLandmarks?: Lm[] }) => handleResults(r.multiHandLandmarks ?? []));
        handsRef.current = h;
        await h.initialize();
        let interval = lite ? 100 : 50, avg = 0, lastSeen = performance.now();
        const run = async () => {
          if (cancelled) return;
          const v = videosRef.current[0];
          const t0 = performance.now();
          if (v && v.readyState >= 2 && v.videoWidth) {
            work.width = width; work.height = Math.round((width * v.videoHeight) / v.videoWidth);
            const cx = work.getContext("2d");
            cx?.drawImage(v, 0, 0, work.width, work.height);
            try { await h.send({ image: work }); } catch { /* skip frame */ }
            if (handViews.current.length) lastSeen = performance.now();
          }
          const took = performance.now() - t0;
          avg = avg ? avg * 0.8 + took * 0.2 : took;
          // adapt: never spend more than ~60% of the time on tracking; idle slower when no hand is visible
          const floor = lite ? 80 : 40;
          interval = Math.min(220, Math.max(floor, avg / 0.6));
          if (performance.now() - lastSeen > 2500) interval = Math.max(interval, 160);
          timer = window.setTimeout(run, Math.max(0, interval - took));
        };
        timer = window.setTimeout(run, 0);
      } catch {
        if (!cancelled) { say("Hand tracking could not start on this phone. Gaze still works."); setStat("error"); setHandsOn(false); setGaze(true); }
      }
    })();
    return () => { cancelled = true; window.clearTimeout(timer); try { handsRef.current?.close?.(); } catch { /* */ } handsRef.current = null; handViews.current = []; drawHands(); setStat("off"); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, handsOn, lite]);

  function mapPoint(lm: { x: number; y: number }, rect: DOMRect, vw: number, vh: number) {
    const scale = Math.max(rect.width / vw, rect.height / vh);
    const dx = (rect.width - vw * scale) / 2, dy = (rect.height - vh * scale) / 2;
    let sx = lm.x * vw * scale + dx;
    const sy = lm.y * vh * scale + dy;
    if (facingRef.current === "user") sx = rect.width - sx;
    return { fx: Math.min(1, Math.max(0, sx / rect.width)), fy: Math.min(1, Math.max(0, sy / rect.height)) };
  }

  function drawHands() {
    for (const cv of canvasEls.current) {
      if (!cv) continue;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== w) cv.width = w;
      if (cv.height !== h) cv.height = h;
      const c = cv.getContext("2d");
      if (!c) continue;
      c.clearRect(0, 0, w, h);
      for (const hd of handViews.current) {
        c.strokeStyle = "rgba(255,255,255,0.85)"; c.lineWidth = 2; c.lineJoin = "round";
        for (const chain of [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [0, 9, 10, 11, 12], [0, 13, 14, 15, 16], [0, 17, 18, 19, 20]]) {
          c.beginPath();
          chain.forEach((i, n) => { const p = hd.lm[i]; if (!p) return; if (n) c.lineTo(p.x * w, p.y * h); else c.moveTo(p.x * w, p.y * h); });
          c.stroke();
        }
        if (fxRef.current) {
          const orb = (x: number, y: number, r: number, c1: string, c2: string) => {
            const g = c.createRadialGradient(x, y, 0, x, y, r);
            g.addColorStop(0, "#fff"); g.addColorStop(0.25, c1); g.addColorStop(1, c2);
            c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
          };
          const pulse = 1 + 0.12 * Math.sin(performance.now() / 120);
          const up = (tip: number, pip: number) => hd.lm[tip] && hd.lm[pip] && hd.lm[tip].y < hd.lm[pip].y - 0.02;
          if (hd.pinch) orb(hd.fx * w, hd.fy * h, 34 * pulse, "rgba(200,120,255,0.95)", "rgba(120,0,200,0)");
          else {
            if (up(8, 6)) orb(hd.lm[8].x * w, hd.lm[8].y * h - 16, 20 * pulse, "rgba(90,170,255,0.95)", "rgba(0,60,255,0)");
            if (up(12, 10)) orb(hd.lm[12].x * w, hd.lm[12].y * h - 16, 20 * pulse, "rgba(255,90,90,0.95)", "rgba(255,0,0,0)");
          }
        }
        c.beginPath(); c.arc(hd.fx * w, hd.fy * h, hd.pinch ? 7 : 12, 0, Math.PI * 2);
        c.strokeStyle = "#7dd3fc"; c.lineWidth = 3; c.stroke();
        if (hd.pinch) { c.fillStyle = "#7dd3fc"; c.fill(); }
      }
    }
  }

  function handleResults(all: Lm[]) {
    const eye = eyeRef.current;
    const v = videosRef.current[0];
    if (!eye || !v || !v.videoWidth) return;
    const rect = eye.getBoundingClientRect();
    const vw = v.videoWidth, vh = v.videoHeight;
    const next: HandView[] = all.slice(0, 2).map((lm, i) => {
      // pointer = middle of thumb tip and index tip, smoothed so it doesn't shake
      const mid = mapPoint({ x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 }, rect, vw, vh);
      const sm = smooth.current.get(i) ?? { x: mid.fx, y: mid.fy };
      sm.x += (mid.fx - sm.x) * 0.55; sm.y += (mid.fy - sm.y) * 0.55;
      smooth.current.set(i, sm);
      const size = Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y) || 0.1;
      const ratio = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y) / size;
      const was = pinchPrev.current.get(i) ?? false;
      const pinch = was ? ratio < 0.6 : ratio < 0.38;
      return { id: i, fx: sm.x, fy: sm.y, pinch, lm: lm.map((p) => { const q = mapPoint(p, rect, vw, vh); return { x: q.fx, y: q.fy }; }) };
    });
    for (const hnd of next) {
      const was = pinchPrev.current.get(hnd.id) ?? false;
      if (hnd.pinch && !was) pinchStart(hnd.id, hnd.fx, hnd.fy, rect);
      else if (hnd.pinch && was) pinchMove(hnd.id, hnd.fx, hnd.fy, rect);
      else if (!hnd.pinch && was) { grabs.current.delete(hnd.id); scaleRef.current = null; }
      pinchPrev.current.set(hnd.id, hnd.pinch);
    }
    for (const id of [...pinchPrev.current.keys()]) {
      if (!next.some((h) => h.id === id)) { pinchPrev.current.delete(id); grabs.current.delete(id); smooth.current.delete(id); scaleRef.current = null; }
    }
    if (next.length === 2 && next[0].pinch && next[1].pinch) {
      const d = Math.hypot(next[0].fx - next[1].fx, next[0].fy - next[1].fy);
      const grabbed = [...grabs.current.values()].find((g) => g.kind === "drag");
      if (grabbed?.id) {
        const cur = winsRef.current.find((w) => w.id === grabbed.id);
        if (cur && !scaleRef.current) scaleRef.current = { id: cur.id, dist: d || 0.01, w: cur.w };
        const s = scaleRef.current;
        if (s) setWins((p) => p.map((w) => (w.id === s.id ? { ...w, w: Math.min(1100, Math.max(260, s.w * (d / s.dist))) } : w)));
      }
    }
    handViews.current = next;
    setStat(next.length ? "tracking" : "none");
    drawHands();
  }

  function pinchStart(id: number, fx: number, fy: number, rect: DOMRect) {
    const el = document.elementFromPoint(rect.left + fx * rect.width, rect.top + fy * rect.height) as HTMLElement | null;
    if (!el) return;
    const winEl = el.closest("[data-win]") as HTMLElement | null;
    if (winEl?.dataset.win && winEl.dataset.win !== "dock") bringFront(winEl.dataset.win);
    if (el.closest("[data-grab]") && winEl?.dataset.win) { grabs.current.set(id, { kind: "drag", id: winEl.dataset.win, lastY: 0 }); return; }
    const tap = el.closest("button, a, input, textarea, [data-tap]") as HTMLElement | null;
    if (tap) { if (tap instanceof HTMLInputElement || tap instanceof HTMLTextAreaElement) tap.focus(); else tap.click(); return; }
    const scroller = el.closest("[data-scroll]") as HTMLElement | null;
    if (scroller) grabs.current.set(id, { kind: "scroll", el: scroller, lastY: fy * rect.height });
  }

  function pinchMove(id: number, fx: number, fy: number, rect: DOMRect) {
    const g = grabs.current.get(id);
    if (!g) return;
    if (g.kind === "drag" && g.id && !scaleRef.current) dragTo(g.id, fx, fy);
    else if (g.kind === "scroll" && g.el) { const y = fy * rect.height; g.el.scrollTop -= y - g.lastY; g.lastY = y; }
  }

  // ---- gaze: look at a button for a moment to press it (works on any phone, no hand tracking needed) ----
  useEffect(() => {
    if (phase !== "live" || !gaze) { reticleEls.current.forEach((r) => r && (r.style.setProperty("--p", "0"))); return; }
    let last: Element | null = null, held = 0, cool = 0;
    const t = window.setInterval(() => {
      const eye = eyeRef.current;
      if (!eye) return;
      const r = eye.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) as HTMLElement | null;
      const tgt = el?.closest("button, a, [data-tap]") ?? null;
      if (cool > 0) { cool -= 100; held = 0; }
      else if (tgt && tgt === last) held += 100; else held = 0;
      last = tgt;
      const pct = tgt ? Math.min(1, held / 1100) : 0;
      reticleEls.current.forEach((x) => x && x.style.setProperty("--p", String(pct)));
      if (tgt && held >= 1100) { (tgt as HTMLElement).click(); held = 0; cool = 900; }
    }, 100);
    return () => window.clearInterval(t);
  }, [phase, gaze]);

  // ---- look around by dragging the background (PC mouse / phone finger); drag a window title to move it ----
  const lookDrag = useRef<{ x: number; y: number } | null>(null);
  const winDrag = useRef<{ id: string; eye: HTMLElement } | null>(null);
  const onBgDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    const grab = t.closest("[data-grab]") as HTMLElement | null;
    const winEl = t.closest("[data-win]") as HTMLElement | null;
    if (grab && winEl?.dataset.win) {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      winDrag.current = { id: winEl.dataset.win, eye: e.currentTarget as HTMLElement };
      bringFront(winEl.dataset.win);
    } else if (!winEl && !t.closest("button")) {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      lookDrag.current = { x: e.clientX, y: e.clientY };
    }
  };
  const onBgMove = (e: React.PointerEvent) => {
    if (winDrag.current) {
      const r = winDrag.current.eye.getBoundingClientRect();
      dragTo(winDrag.current.id, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    } else if (lookDrag.current) {
      const dx = e.clientX - lookDrag.current.x, dy = e.clientY - lookDrag.current.y;
      lookDrag.current = { x: e.clientX, y: e.clientY };
      const perPx = (2.2 / (P * kRef.current)) / DEG;
      man.current.yaw -= dx * perPx;
      man.current.pitch = Math.max(-80, Math.min(80, man.current.pitch + dy * perPx));
    }
  };
  const onBgUp = () => { winDrag.current = null; lookDrag.current = null; };

  // ---- keyboard & voice ----
  const typeKey = useCallback((key: string) => {
    const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    if (!el || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) { say("Tap a text box first"); return; }
    if (key === "⌫") setNativeValue(el, el.value.slice(0, -1));
    else if (key === "⏎") el.form?.requestSubmit?.() ?? el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    else setNativeValue(el, el.value + key);
  }, [say]);

  const runVoice = useCallback((raw: string) => {
    const t = raw.toLowerCase().trim();
    let m: RegExpMatchArray | null;
    if ((m = t.match(/^(?:remember|memorize|note|save)(?: that)? (.+)/))) { remember(m[1]); return; }
    if ((m = t.match(/^(?:play|search|watch|open youtube(?: and play| for)?) (.+)/))) { ensureWin("video"); void searchVideos(m[1]); return; }
    if (/open (youtube|video)/.test(t)) { ensureWin("video"); return; }
    if (/(open|show) (memory|notes|memories)/.test(t)) { ensureWin("memory"); return; }
    if (/(open|show) keyboard/.test(t)) { ensureWin("keyboard"); return; }
    if (/(close|hide) (all|everything)/.test(t)) { setWins([]); return; }
    if (/(switch|flip) camera/.test(t)) { void flip(); return; }
    if (/(split|cardboard|vr) mode/.test(t)) { setStereo((s) => !s); return; }
    if (/re-?center/.test(t)) { recenter(); return; }
    say(`Heard: “${raw.slice(0, 60)}”. Try “play lofi music” or “remember my keys are in the bag”.`);
  }, [remember, searchVideos, ensureWin, flip, recenter, say]);

  const toggleMic = useCallback(() => {
    if (listening) { recogRef.current?.stop(); setListening(false); return; }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { say("Voice isn't supported in this browser. Use Chrome."); return; }
    const r = new SR();
    r.continuous = true; r.interimResults = false; r.lang = navigator.language || "en-IN";
    r.onresult = (e: any) => { const res = e.results[e.results.length - 1]; if (res?.isFinal) runVoice(String(res[0].transcript)); };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    recogRef.current = r;
    try { r.start(); setListening(true); say("Listening — mic is on"); } catch { say("Could not start the mic"); }
  }, [listening, runVoice, say]);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    try { recogRef.current?.stop(); } catch { /* */ }
  }, []);

  const exit = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null; recogRef.current?.stop(); setListening(false);
    if (document.fullscreenElement) void document.exitFullscreen();
    setPhase("intro");
  }, []);

  const toggleLite = useCallback(() => {
    const next = !lite;
    setLite(next);
    void startCamera(facingRef.current, next).catch(() => {});
    say(next ? "Lite mode: smoother on weaker phones" : "Full mode: sharper, needs a stronger device");
  }, [lite, startCamera, say]);

  const ctx = useMemo<Ctx>(() => ({
    memory, remember, setMemory, playing, setPlaying, videoHits, videoBusy, searchVideos, playUrlOrId, typeKey, closeWin, openApp: ensureWin,
  }), [memory, remember, playing, videoHits, videoBusy, searchVideos, playUrlOrId, typeKey, closeWin, ensureWin]);

  if (phase !== "live") {
    return (
      <main className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full space-y-5">
          <h1 className="text-2xl font-semibold tracking-tight">MIRADGE VR</h1>
          <p className="text-white/70 text-sm leading-relaxed">
            Your camera becomes the room. Windows float in space around you and stay where you put them when you turn your head. Control them with hand pinches, or just look at a button for a second.
          </p>
          <ul className="text-sm text-white/60 space-y-1 list-disc pl-5">
            <li>Back or front camera. Phone gyroscope turns your head; on a PC, drag to look around.</li>
            <li>YouTube player, memory notes, floating keyboard, voice commands.</li>
            <li>Split mode for a cardboard headset. Camera and hands stay on your device.</li>
            <li>Weak phone? MIRADGE picks a light mode automatically.</li>
          </ul>
          {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
          <div className="grid grid-cols-2 gap-3">
            <button disabled={phase === "starting"} onClick={() => void enter("environment")} className="rounded-xl bg-white text-black py-3 font-medium disabled:opacity-60">Back camera</button>
            <button disabled={phase === "starting"} onClick={() => void enter("user")} className="rounded-xl border border-white/30 py-3 font-medium disabled:opacity-60">Front camera</button>
          </div>
          <Readiness />
          <p className="text-xs text-white/40">The browser will ask for camera and motion permission. <Link to="/" className="underline">Back to MIRADGE</Link></p>
        </div>
      </main>
    );
  }

  const eyes = stereo ? 2 : 1;
  const s = (P + R) / P;
  return (
    <div className="fixed left-0 top-0 w-full bg-black text-white select-none overflow-hidden" style={{ touchAction: "none", height: "100dvh" }}>
      <div className="absolute inset-0 flex">
        {Array.from({ length: eyes }).map((_, eye) => (
          <div
            key={eye}
            ref={eye === 0 ? eyeRef : undefined}
            data-eye
            onPointerDown={onBgDown} onPointerMove={onBgMove} onPointerUp={onBgUp} onPointerCancel={onBgUp}
            className="relative h-full overflow-hidden"
            style={{ width: `${100 / eyes}%`, borderRight: eye === 0 && stereo ? "2px solid #000" : undefined }}
          >
            <video
              ref={(el) => { if (el) videosRef.current[eye] = el; }}
              autoPlay playsInline muted
              className="absolute inset-0 w-full h-full object-cover pointer-events-none"
              style={{ transform: facing === "user" ? "scaleX(-1)" : undefined }}
            />
            <div className="absolute inset-0 bg-black/20 pointer-events-none" />
            {/* 3D room: the camera's own tilt and turn are applied to this layer every frame */}
            <div style={{ position: "absolute", left: 0, top: 0, width: box.w / k, height: box.h / k, transform: `scale(${k})`, transformOrigin: "0 0", perspective: P, perspectiveOrigin: "50% 50%" }}>
              <div
                ref={(el) => { if (el) sceneEls.current[eye] = el; }}
                style={{ position: "absolute", left: "50%", top: "50%", width: 0, height: 0, transformStyle: "preserve-3d" }}
              >
                {wins.map((w) => (
                  <WindowView key={w.id} w={w} s={s} ctx={ctx} mute={eye > 0} />
                ))}
              </div>
            </div>
            <canvas ref={(el) => { if (el) canvasEls.current[eye] = el; }} className="absolute inset-0 w-full h-full pointer-events-none" />
            {gaze && (
              <div
                ref={(el) => { if (el) reticleEls.current[eye] = el; }}
                className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full pointer-events-none"
                style={{ background: "conic-gradient(#7dd3fc calc(var(--p,0) * 360deg), rgba(255,255,255,0.35) 0)", WebkitMask: "radial-gradient(circle, transparent 9px, #000 10px)", mask: "radial-gradient(circle, transparent 9px, #000 10px)" }}
              />
            )}
            <button aria-label="Menu" onClick={() => setMenuOpen((m) => !m)} className="absolute right-2 top-2 z-50 h-9 w-9 rounded-full bg-black/75 border border-white/25 text-base">{menuOpen ? "✕" : "☰"}</button>
            {menuOpen && <Dock
              fx={fx} onFx={() => setFx((f) => !f)}
              handsOn={handsOn} gaze={gaze} lite={lite} listening={listening} stereo={stereo} gyro={gyro}
              onOpen={openWin} onMic={toggleMic} onFlip={() => void flip()} onStereo={() => setStereo((x) => !x)}
              onHands={() => setHandsOn((h) => !h)} onGaze={() => setGaze((g) => !g)} onLite={toggleLite}
              onCenter={recenter} onExit={exit}
            />}
            <div className="absolute left-2 top-2 z-50 rounded-full bg-black/60 px-2.5 py-1 text-[10px] pointer-events-none">{gyro ? `Gyro on (${gyroSrc})` : gyroSrc === "blocked" ? "Gyro blocked — allow Motion sensors in site settings" : "Gyro off — drag to look"} · {handStat === "off" ? "Hands off" : handStat === "loading" ? "Hands loading…" : handStat === "tracking" ? "Hand seen" : handStat === "error" ? "Hands failed" : "Show your hand"}</div>
            {toast && <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-xs pointer-events-none">{toast}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

type Ctx = {
  memory: string[]; remember: (t: string) => void; setMemory: (m: string[]) => void;
  playing: string; setPlaying: (id: string) => void; videoHits: VideoHit[]; videoBusy: boolean;
  searchVideos: (q: string) => Promise<void>; playUrlOrId: (s: string) => boolean;
  typeKey: (k: string) => void; closeWin: (id: string) => void; openApp: (k: Kind) => void;
};

function Dock(p: {
  fx: boolean; onFx: () => void; handsOn: boolean; gaze: boolean; lite: boolean; listening: boolean; stereo: boolean; gyro: boolean;
  onOpen: (k: Kind) => void; onMic: () => void; onFlip: () => void; onStereo: () => void; onHands: () => void;
  onGaze: () => void; onLite: () => void; onCenter: () => void; onExit: () => void;
}) {
  const b = "shrink-0 rounded-full bg-black/75 border border-white/25 px-2.5 py-1 text-[11px] whitespace-nowrap";
  const on = " !bg-sky-500/70";
  return (
    <div className="absolute left-1/2 -translate-x-1/2 flex flex-nowrap gap-1 w-[98%] z-50 overflow-x-auto" style={{ bottom: "max(6px, env(safe-area-inset-bottom))" }} data-win="dock">
      <button className={b} onClick={() => p.onOpen("apps")}>Apps</button>
      <button className={b} onClick={() => p.onOpen("video")}>YouTube</button>
      <button className={b} onClick={() => p.onOpen("memory")}>Memory</button>
      <button className={b} onClick={() => p.onOpen("keyboard")}>Keyboard</button>
      <button className={b + (p.listening ? on : "")} onClick={p.onMic}>{p.listening ? "Mic on" : "Mic"}</button>
      <button className={b} onClick={p.onFlip}>Flip cam</button>
      <button className={b + (p.stereo ? on : "")} onClick={p.onStereo}>Split</button>
      <button className={b + (p.handsOn ? on : "")} onClick={p.onHands}>Hands</button>
      <button className={b + (p.gaze ? on : "")} onClick={p.onGaze}>Gaze</button>
      <button className={b + (p.fx ? on : "")} onClick={p.onFx}>FX</button>
      <button className={b} onClick={p.onLite}>{p.lite ? "Lite" : "Full"}</button>
      <button className={b} onClick={p.onCenter}>Center</button>
      <button className={b} onClick={() => p.onOpen("help")}>Help</button>
      <button className={b} onClick={p.onExit}>Exit</button>
    </div>
  );
}

const WindowView = memo(function WindowView({ w, s, ctx, mute }: { w: Win; s: number; ctx: Ctx; mute: boolean }) {
  return (
    <div
      data-win={w.id}
      className="absolute rounded-2xl border border-white/20 shadow-2xl overflow-hidden"
      style={{
        left: 0, top: 0, width: w.w, background: "rgba(17,17,20,0.94)", transformOrigin: "0 0", backfaceVisibility: "hidden",
        transform: `rotateY(${-w.az}deg) rotateX(${-w.el}deg) translateZ(${-R}px) scale(${s}) translate(-50%,-50%)`,
      }}
    >
      <div data-grab className="flex items-center justify-between px-3 py-2 bg-white/10 cursor-grab touch-none">
        <span className="text-sm font-medium">{TITLES[w.kind]}</span>
        <span className="flex items-center gap-2">
          <span className="text-[11px] text-white/50">drag or pinch here</span>
          <button className="text-sm rounded-full bg-white/15 px-2.5 py-0.5" onClick={() => ctx.closeWin(w.id)} aria-label="Close window">✕</button>
        </span>
      </div>
      <div className="p-3 text-base">
        {w.kind === "video" && <VideoWin ctx={ctx} mute={mute} />}
        {w.kind === "memory" && <MemoryWin ctx={ctx} />}
        {w.kind === "keyboard" && <KeyboardWin ctx={ctx} />}
        {w.kind === "help" && <HelpWin />}
        {w.kind === "apps" && <AppsWin ctx={ctx} />}
        {w.kind === "g2048" && <Game2048 />}
        {w.kind === "ttt" && <TttGame />}
        {w.kind === "pairs" && <PairsGame />}
        {w.kind === "maps" && <MapsWin />}
      </div>
    </div>
  );
});

function VideoWin({ ctx, mute }: { ctx: Ctx; mute: boolean }) {
  const [q, setQ] = useState("");
  const go = () => { if (!ctx.playUrlOrId(q)) void ctx.searchVideos(q); };
  return (
    <div className="space-y-2">
      <form onSubmit={(e) => { e.preventDefault(); go(); }} className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search or paste a YouTube link" className="flex-1 min-w-0 rounded-lg bg-black/50 border border-white/20 px-3 py-2 text-sm" />
        <button type="submit" className="rounded-lg bg-white text-black px-4 text-sm font-medium">Go</button>
      </form>
      {ctx.playing && (
        <div className="aspect-video w-full rounded-lg overflow-hidden bg-black">
          <iframe
            title="YouTube player"
            src={`https://www.youtube-nocookie.com/embed/${ctx.playing}?autoplay=${mute ? 0 : 1}&playsinline=1&rel=0${mute ? "&mute=1" : ""}`}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            className="w-full h-full border-0"
          />
        </div>
      )}
      <div data-scroll className="max-h-44 overflow-y-auto space-y-1.5">
        {ctx.videoBusy && <p className="text-sm text-white/60">Searching…</p>}
        {ctx.videoHits.map((v) => (
          <button key={v.id} onClick={() => ctx.setPlaying(v.id)} className="block w-full text-left rounded-lg bg-white/10 px-3 py-2 text-sm">{v.title}</button>
        ))}
        {!ctx.videoBusy && !ctx.videoHits.length && !ctx.playing && <p className="text-sm text-white/50">Say “play lofi music” or type above. Some YouTube videos block embedding.</p>}
      </div>
    </div>
  );
}

function MemoryWin({ ctx }: { ctx: Ctx }) {
  const [t, setT] = useState("");
  return (
    <div className="space-y-2">
      <form onSubmit={(e) => { e.preventDefault(); ctx.remember(t); setT(""); }} className="flex gap-2">
        <input value={t} onChange={(e) => setT(e.target.value)} placeholder="Remember something…" className="flex-1 min-w-0 rounded-lg bg-black/50 border border-white/20 px-3 py-2 text-sm" />
        <button type="submit" className="rounded-lg bg-white text-black px-4 text-sm font-medium">Save</button>
      </form>
      <div data-scroll className="max-h-56 overflow-y-auto space-y-1.5">
        {ctx.memory.length === 0 && <p className="text-sm text-white/50">Nothing yet. Say “remember …”. Saved only on this device.</p>}
        {ctx.memory.map((m) => (
          <div key={m} className="flex items-start justify-between gap-2 rounded-lg bg-white/10 px-3 py-2 text-sm">
            <span>{m}</span>
            <button aria-label="Forget this" onClick={() => { const n = ctx.memory.filter((x) => x !== m); ctx.setMemory(n); saveMemory(n); }} className="text-white/60 px-1">✕</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function KeyboardWin({ ctx }: { ctx: Ctx }) {
  const k = "rounded-md bg-white/15 py-3 text-base min-w-0 flex-1 active:bg-white/30";
  return (
    <div className="space-y-1.5" onMouseDown={(e) => e.preventDefault()}>
      <div className="flex gap-1.5">{"1234567890".split("").map((c) => <button key={c} className={k} onClick={() => ctx.typeKey(c)}>{c}</button>)}</div>
      {KEY_ROWS.map((row) => (
        <div key={row} className="flex gap-1.5">{row.split("").map((c) => <button key={c} className={k} onClick={() => ctx.typeKey(c)}>{c}</button>)}</div>
      ))}
      <div className="flex gap-1.5">
        <button className={k + " !flex-[4]"} onClick={() => ctx.typeKey(" ")}>space</button>
        <button className={k} onClick={() => ctx.typeKey(".")}>.</button>
        <button className={k} onClick={() => ctx.typeKey("-")}>-</button>
        <button className={k + " !flex-[2]"} onClick={() => ctx.typeKey("⌫")}>⌫</button>
        <button className={k + " !flex-[2] !bg-sky-500/60"} onClick={() => ctx.typeKey("⏎")}>Go</button>
      </div>
    </div>
  );
}

function HelpWin() {
  return (
    <ul className="space-y-2 text-sm text-white/85 list-disc pl-5">
      <li>Turn your head (or drag the background on a PC): the windows stay where they are in the room.</li>
      <li>Weak phone? Turn on <b>Gaze</b> and look at a button for a second to press it.</li>
      <li>Hands: pinch thumb + finger to tap. Pinch a window's top bar to move it; pinch it with both hands to resize.</li>
      <li>Mic: “play lofi music”, “remember my keys are in the bag”, “open keyboard”, “center”.</li>
      <li>Split + a cardboard headset gives the two-eye 3D view.</li>
      <li>Lag? Tap <b>Lite</b>. Lost your view? Tap <b>Center</b>.</li>
    </ul>
  );
}

// ---------- App hub: built-in apps and games that work inside VR (hand pinch / gaze / tap) ----------
function AppsWin({ ctx }: { ctx: Ctx }) {
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  useEffect(() => { void supabase.auth.getSession().then(({ data }) => setEmail(data.session?.user.email ?? null)); }, []);
  const tile = "rounded-xl bg-white/10 py-3 px-2 text-sm text-center";
  const site = (label: string, url: string) => <a key={label} href={url} target="_blank" rel="noopener noreferrer" className={tile}>{label} ↗</a>;
  return (
    <div className="space-y-3">
      <div className="rounded-xl bg-white/10 p-2 text-sm flex items-center justify-between gap-2">
        <span className="truncate">{email === undefined ? "…" : email ? `Signed in: ${email}` : "Not signed in"}</span>
        {email === null && <Link to="/auth" className="rounded-lg bg-white text-black px-3 py-1.5 text-xs font-medium whitespace-nowrap">Sign in with Google</Link>}
      </div>
      <p className="text-xs text-white/50">Play inside VR</p>
      <div className="grid grid-cols-3 gap-2">
        <button className={tile} onClick={() => ctx.openApp("g2048")}>2048</button>
        <button className={tile} onClick={() => ctx.openApp("ttt")}>Tic-Tac-Toe</button>
        <button className={tile} onClick={() => ctx.openApp("pairs")}>Match pairs</button>
        <button className={tile} onClick={() => ctx.openApp("video")}>YouTube</button>
        <button className={tile} onClick={() => ctx.openApp("maps")}>Maps</button>
        <button className={tile} onClick={() => ctx.openApp("memory")}>Memory</button>
      </div>
      <p className="text-xs text-white/50">Websites (open in a new tab — most sites don't allow floating)</p>
      <div className="grid grid-cols-3 gap-2">
        {site("Google", "https://www.google.com")}{site("Wikipedia", "https://www.wikipedia.org")}{site("Spotify", "https://open.spotify.com")}
        {site("ChatGPT", "https://chatgpt.com")}{site("Gmail", "https://mail.google.com")}{site("Get MIRADGE apps", "/agent")}
      </div>
    </div>
  );
}

function MapsWin() {
  const [q, setQ] = useState("");
  const [src, setSrc] = useState("https://www.openstreetmap.org/export/embed.html?bbox=77.0%2C28.5%2C77.4%2C28.8&layer=mapnik");
  const find = async () => {
    const t = q.trim(); if (!t) return;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(t)}`);
      const j = await r.json();
      if (j[0]) { const [s0, n0, w0, e0] = j[0].boundingbox.map(Number); setSrc(`https://www.openstreetmap.org/export/embed.html?bbox=${w0}%2C${s0}%2C${e0}%2C${n0}&layer=mapnik`); }
    } catch { /* offline */ }
  };
  return (
    <div className="space-y-2">
      <form onSubmit={(e) => { e.preventDefault(); void find(); }} className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a place" className="flex-1 min-w-0 rounded-lg bg-black/50 border border-white/20 px-3 py-2 text-sm" />
        <button type="submit" className="rounded-lg bg-white text-black px-4 text-sm font-medium">Go</button>
      </form>
      <iframe title="Map" src={src} className="w-full h-64 rounded-lg border-0 bg-white" />
    </div>
  );
}

function slide(row: number[]): { row: number[]; gain: number } {
  const v = row.filter(Boolean); let gain = 0;
  for (let i = 0; i < v.length - 1; i++) if (v[i] === v[i + 1]) { v[i] *= 2; gain += v[i]; v.splice(i + 1, 1); }
  while (v.length < 4) v.push(0);
  return { row: v, gain };
}
function Game2048() {
  const fresh = () => { const g = Array(16).fill(0); for (let n = 0; n < 2; n++) { const e = g.map((x, i) => (x ? -1 : i)).filter((i) => i >= 0); g[e[Math.floor(Math.random() * e.length)]] = 2; } return g; };
  const [g, setG] = useState<number[]>(fresh);
  const [score, setScore] = useState(0);
  const move = (dir: "l" | "r" | "u" | "d") => {
    const next = [...g]; let gain = 0;
    for (let i = 0; i < 4; i++) {
      const idx = [0, 1, 2, 3].map((j) => (dir === "l" || dir === "r" ? i * 4 + j : j * 4 + i));
      const line = idx.map((x) => g[x]);
      const rev = dir === "r" || dir === "d";
      const out = slide(rev ? [...line].reverse() : line);
      gain += out.gain;
      const res = rev ? [...out.row].reverse() : out.row;
      idx.forEach((x, j) => { next[x] = res[j]; });
    }
    if (next.every((v, i) => v === g[i])) return;
    const e = next.map((x, i) => (x ? -1 : i)).filter((i) => i >= 0);
    if (e.length) next[e[Math.floor(Math.random() * e.length)]] = Math.random() < 0.9 ? 2 : 4;
    setG(next); setScore((sc) => sc + gain);
  };
  const colors: Record<number, string> = { 0: "#2a2a2f", 2: "#4b5563", 4: "#6b7280", 8: "#d97706", 16: "#ea580c", 32: "#dc2626", 64: "#b91c1c", 128: "#ca8a04", 256: "#a16207", 512: "#15803d", 1024: "#0e7490", 2048: "#7c3aed" };
  const btn = "rounded-lg bg-white/15 py-2 text-lg";
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-sm"><span>Score {score}</span><button className="rounded-lg bg-white/15 px-3 py-1" onClick={() => { setG(fresh()); setScore(0); }}>New</button></div>
      <div className="grid grid-cols-4 gap-1.5">
        {g.map((v, i) => <div key={i} className="aspect-square rounded-lg flex items-center justify-center font-bold" style={{ background: colors[v] ?? "#7c3aed", fontSize: v > 999 ? 18 : 24 }}>{v || ""}</div>)}
      </div>
      <div className="grid grid-cols-3 gap-1.5"><span /><button className={btn} onClick={() => move("u")}>▲</button><span />
        <button className={btn} onClick={() => move("l")}>◀</button><button className={btn} onClick={() => move("d")}>▼</button><button className={btn} onClick={() => move("r")}>▶</button></div>
    </div>
  );
}

const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
function tttWinner(b: string[]) { for (const [a, c, d] of LINES) if (b[a] && b[a] === b[c] && b[a] === b[d]) return b[a]; return b.every(Boolean) ? "draw" : ""; }
function TttGame() {
  const [b, setB] = useState<string[]>(Array(9).fill(""));
  const w = tttWinner(b);
  const play = (i: number) => {
    if (b[i] || w) return;
    const n = [...b]; n[i] = "X";
    if (!tttWinner(n)) {
      const free = n.map((x, k) => (x ? -1 : k)).filter((k) => k >= 0);
      const tryWin = (m: string) => { for (const k of free) { const t = [...n]; t[k] = m; if (tttWinner(t) === m) return k; } return -1; };
      let pick = tryWin("O"); if (pick < 0) pick = tryWin("X");
      if (pick < 0) pick = n[4] ? free[Math.floor(Math.random() * free.length)] : 4;
      n[pick] = "O";
    }
    setB(n);
  };
  return (
    <div className="space-y-2">
      <p className="text-sm">{w === "draw" ? "Draw" : w ? `${w === "X" ? "You win!" : "MIRADGE wins"}` : "Your move (X)"}</p>
      <div className="grid grid-cols-3 gap-1.5">{b.map((v, i) => <button key={i} onClick={() => play(i)} className="aspect-square rounded-lg bg-white/10 text-3xl font-bold">{v}</button>)}</div>
      <button className="rounded-lg bg-white/15 px-3 py-1 text-sm" onClick={() => setB(Array(9).fill(""))}>New game</button>
    </div>
  );
}

function PairsGame() {
  const make = () => [..."🍎🚀🎧🌙🔥🎮🐙🍕"].flatMap((e) => [e, e]).sort(() => Math.random() - 0.5);
  const [cards, setCards] = useState<string[]>(make);
  const [open, setOpen] = useState<number[]>([]);
  const [done, setDone] = useState<Set<number>>(new Set());
  const [moves, setMoves] = useState(0);
  const flip = (i: number) => {
    if (open.includes(i) || done.has(i) || open.length === 2) return;
    const o = [...open, i]; setOpen(o);
    if (o.length === 2) {
      setMoves((m) => m + 1);
      if (cards[o[0]] === cards[o[1]]) { setDone((d) => new Set([...d, ...o])); setOpen([]); }
      else window.setTimeout(() => setOpen([]), 700);
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-sm"><span>{done.size === 16 ? `Done in ${moves} moves!` : `Moves ${moves}`}</span><button className="rounded-lg bg-white/15 px-3 py-1" onClick={() => { setCards(make()); setOpen([]); setDone(new Set()); setMoves(0); }}>New</button></div>
      <div className="grid grid-cols-4 gap-1.5">{cards.map((c, i) => <button key={i} onClick={() => flip(i)} className="aspect-square rounded-lg bg-white/10 text-2xl">{open.includes(i) || done.has(i) ? c : "?"}</button>)}</div>
    </div>
  );
}

// ---------- "Check my phone": tells people (in plain words) what works on their device and how to fix what doesn't ----------
type Check = { name: string; ok: boolean | null; note: string };
function Readiness() {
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
