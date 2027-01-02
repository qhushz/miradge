import { createFileRoute, Link } from "@tanstack/react-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AppsWin, ControlsWin, StoreWin, WorldsWin, Game2048, HomeWin, MapsWin, PairsGame, TttGame } from "@/components/vr/apps";
import { acceptTip, fitQuad, type Pt } from "@/lib/vr/portal";
import { makeStars, project, drawScene, FALLBACK_LOOK } from "@/lib/vr/space";
import { createEnv, type EnvRenderer } from "@/lib/vr/env";
import { arrangeAll, nearest, placeNew, wrap } from "@/lib/vr/layout";
import { sameHemisphere, stepOrientation } from "@/lib/vr/smooth";
import type { SceneId } from "@/lib/vr/space";
import { Readiness } from "@/components/vr/readiness";
import { DEG, IDENT, anglesFromQuaternion, cssViewMatrix, lookFromMatrix, matMul, qFromDevice, qToMat, rayFromScreen, rotX, rotY, type Mat, type Q } from "@/lib/vr/orientation";
import type { Ctx, HandView, Kind, Lm, VideoHit, Win } from "@/lib/vr/types";

// MIRADGE VR: your camera is the passthrough. Windows float in the room around you (pinned in 3D, they stay
// put when you turn your head — gyroscope on phones, drag-to-look on PC). You control them with hand pinches
// or, on weak phones, by just looking at a button for a second (gaze). Everything runs in your browser.
// The camera picture and hand positions never leave your device; only YouTube search text is sent to MIRADGE.
// Hand tracking: Google MediaPipe Hands (Apache-2.0), self-hosted under /vr/hands.

export const Route = createFileRoute("/vr")({
  ssr: false,
  head: () => ({ meta: [{ title: "MIRADGE VR — your camera, floating windows, hand control" }, { name: "description", content: "MIRADGE VR turns your phone into a 360° workspace: floating glass windows pinned in the room, hand control, 3D worlds like Space, Campfire and Aurora. Runs in your browser." }] }),
  component: VrPage,
});

const P = 1000; // CSS perspective (logical px)
const MEM_KEY = "miradge.vr.memory.v1";
const TITLES: Record<Kind, string> = { video: "YouTube", memory: "Memory", keyboard: "Keyboard", help: "How to use", apps: "Apps", g2048: "2048", ttt: "Tic-Tac-Toe", pairs: "Match pairs", maps: "Maps", home: "Home", controls: "Controls", store: "App Store", worlds: "Worlds" };
const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
// where (height in degrees, relative to where you look) and how wide each window opens
const SPEC: Record<Kind, { de: number; w: number }> = {
  video: { de: 2, w: 480 }, memory: { de: 2, w: 300 }, keyboard: { de: -26, w: 560 }, help: { de: 2, w: 320 },
  apps: { de: 2, w: 440 }, g2048: { de: 2, w: 340 }, ttt: { de: 2, w: 320 }, pairs: { de: 2, w: 360 }, maps: { de: 2, w: 520 },
  home: { de: 0, w: 460 }, controls: { de: 0, w: 340 }, store: { de: 0, w: 420 }, worlds: { de: 0, w: 440 },
};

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
  type FxStyle = "orbs" | "reactor" | "aura" | "strings" | "off";
  const [fx, setFx] = useState<FxStyle>("orbs");
  const fxRef = useRef<FxStyle>("orbs"); fxRef.current = fx;
  const [vh, setVh] = useState(0);
  const [dim, setDim] = useState(0.2);
  const [glass, setGlass] = useState(0.84);
  const [size, setSize] = useState(1);
  const [frost, setFrost] = useState(false); // real blur behind windows: prettier, but heavy for weaker phones
  const [anim, setAnim] = useState(false);
  const animTimer = useRef<number | undefined>(undefined);
  const [inView, setInView] = useState("");
  const devTarget = useRef<Q | null>(null);
  const focusRef = useRef<{ az: number; el: number } | null>(null);
  const [spaceOn, setSpaceOn] = useState(false);
  const spaceRef = useRef(false); spaceRef.current = spaceOn;
  const [scene, setScene] = useState<SceneId>("space");
  const sceneRef = useRef<SceneId>("space"); sceneRef.current = scene;
  const [portal, setPortal] = useState<"off" | "capture" | "draw" | "on">("off");
  const portalRef = useRef<"off" | "capture" | "draw" | "on">("off"); portalRef.current = portal;
  const [count, setCount] = useState(0);
  const bgRef = useRef<HTMLCanvasElement | null>(null);
  const quadRef = useRef<Pt[] | null>(null);
  const pathRef = useRef<Pt[]>([]);
  const tipRef = useRef<Pt | null>(null);
  const underEls = useRef<HTMLCanvasElement[]>([]);
  const underDirty = useRef(false);
  // GPU worlds: one WebGL canvas per eye under everything else; the 2D drawing above stays as a fallback
  const envEls = useRef<HTMLCanvasElement[]>([]);
  const envRend = useRef<({ cv: HTMLCanvasElement; r: EnvRenderer | null } | undefined)[]>([]);
  const envScale = useRef(0.5); // drawing size relative to the screen; adapts to how fast this phone is
  const envDrawn = useRef(false);
  const envAdapt = useRef({ acc: 0, n: 0 });
  const envYaw0 = useRef(0); // the direction you faced when you entered the world = its "front"
  const stars = useMemo(() => makeStars(700), []);
  const [beat, setBeat] = useState(false);
  const levelRef = useRef(0);
  const beatStop = useRef<(() => void) | null>(null);
  const frameN = useRef(0);
  const liteRef = useRef(true); liteRef.current = lite;
  const [frames, setFrames] = useState(0);
  const framesRef = useRef(0);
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

  const k = Math.min(1.8, Math.max(0.45, Math.min(box.h / 540, box.w / 540) * size));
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

  // ---- windows live on a ring around you (az = left/right degrees, el = up/down degrees) ----
  // A new window opens right where you are looking and gently pushes its neighbours aside, so windows never pile up.
  const makeWin = useCallback((kind: Kind): Win => {
    const { yaw, pitch } = look.current;
    return { id: `w-${kind}-${Date.now()}`, kind, az: yaw, el: Math.max(-60, Math.min(60, pitch + SPEC[kind].de)), w: SPEC[kind].w };
  }, []);
  const flashAnim = useCallback(() => {
    setAnim(true);
    window.clearTimeout(animTimer.current);
    animTimer.current = window.setTimeout(() => setAnim(false), 520);
  }, []);
  const focusOn = useCallback((w: Win) => { focusRef.current = { az: w.az, el: w.el }; }, []);
  // tap an app: if it is already open you are taken to it; if it is right in front of you, tapping again closes it
  const openWin = useCallback((kind: Kind) => {
    const ex = winsRef.current.find((w) => w.kind === kind);
    if (ex) {
      if (Math.abs(wrap(ex.az - look.current.yaw)) < 14 && Math.abs(ex.el - look.current.pitch) < 30) { flashAnim(); setWins((p) => p.filter((w) => w.id !== ex.id)); }
      else focusOn(ex);
      return;
    }
    flashAnim();
    setWins((p) => placeNew(p, makeWin(kind)));
  }, [makeWin, flashAnim, focusOn]);
  const ensureWin = useCallback((kind: Kind) => {
    const ex = winsRef.current.find((w) => w.kind === kind);
    if (ex) { focusOn(ex); return; }
    flashAnim();
    setWins((p) => placeNew(p, makeWin(kind)));
  }, [makeWin, flashAnim, focusOn]);
  // opening an app from the Home launcher or the Store: the launcher steps aside, like on a headset
  const launchApp = useCallback((kind: Kind) => {
    const ex = winsRef.current.find((w) => w.kind === kind);
    flashAnim();
    if (ex) { focusOn(ex); setWins((p) => p.filter((w) => w.kind !== "home")); return; }
    setWins((p) => placeNew(p.filter((w) => w.kind !== "home"), makeWin(kind)));
  }, [makeWin, flashAnim, focusOn]);
  const arrange = useCallback(() => {
    flashAnim();
    setWins((p) => arrangeAll(p, look.current.yaw, look.current.pitch));
    say("Windows lined up in front of you");
  }, [flashAnim, say]);
  const closeWin = useCallback((id: string) => setWins((p) => p.filter((w) => w.id !== id)), []);
  const bringFront = useCallback((id: string) => setWins((p) => { const w = p.find((x) => x.id === id); return w && p[p.length - 1] !== w ? [...p.filter((x) => x.id !== id), w] : p; }), []);

  // screen point (fractions of an eye) -> direction in the room
  const rayAt = useCallback((fx: number, fy: number) => {
    const el = eyeRef.current;
    return rayFromScreen(look.current.rc, fx, fy, el?.clientWidth ?? 800, el?.clientHeight ?? 400, kRef.current, P);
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

  // Motion sensors. IMPORTANT: use ONE source only. Chrome sends both a relative and a compass-based
  // orientation; their headings differ, so mixing them makes the whole room jump back and forth (the "shaking").
  // We take the relative one (pure gyroscope, smooth), the compass one only if nothing else arrives.
  // The newest reading is only stored here; the render loop smooths it every frame.
  useEffect(() => {
    if (phase !== "live") return;
    let src = "";
    const feed = (alpha: number, beta: number, gamma: number, orient: number, name: string) => {
      if (src && src !== name) return;
      src = name; setGyro(true); setGyroSrc(name);
      const q = qFromDevice(alpha, beta, gamma, orient);
      devTarget.current = devTarget.current ? sameHemisphere(devTarget.current, q) : q;
    };
    const orientNow = () => (screen.orientation?.angle ?? (window as any).orientation ?? 0) as number;
    const on = (e: DeviceOrientationEvent) => { if (e.beta == null && e.gamma == null) return; feed(e.alpha ?? 0, e.beta ?? 0, e.gamma ?? 0, orientNow(), "motion"); };
    const onAbs = (e: DeviceOrientationEvent) => { if (e.beta == null && e.gamma == null) return; feed(e.alpha ?? 0, e.beta ?? 0, e.gamma ?? 0, orientNow(), "compass"); };
    window.addEventListener("deviceorientation", on, true);
    let sensor: any = null;
    const t1 = window.setTimeout(() => { if (!src) window.addEventListener("deviceorientationabsolute", onAbs as EventListener, true); }, 1000);
    const t2 = window.setTimeout(() => {
      if (src) return;
      try {
        const S = (window as any).RelativeOrientationSensor;
        if (!S) throw new Error("none");
        sensor = new S({ frequency: 60, referenceFrame: "screen" });
        sensor.addEventListener("reading", () => {
          if (!sensor.quaternion) return;
          const a = anglesFromQuaternion(sensor.quaternion as number[]);
          feed(a.alpha, a.beta, a.gamma, 0, "sensor");
        });
        sensor.addEventListener("error", () => { setGyro(false); setGyroSrc(/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? "blocked" : "none"); });
        sensor.start();
      } catch { setGyro(false); setGyroSrc("none"); }
    }, 2200);
    return () => {
      try { sensor?.stop?.(); } catch { /* */ }
      window.removeEventListener("deviceorientation", on, true);
      window.removeEventListener("deviceorientationabsolute", onAbs as EventListener, true);
      window.clearTimeout(t1); window.clearTimeout(t2);
    };
  }, [phase]);

  // ---- render loop: only touches the DOM directly, never React state ----
  useEffect(() => {
    if (phase !== "live") return;
    let raf = 0, last = 0;
    const loop = (now: number) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
      last = now;
      // smooth the phone's turn once per screen frame (firm when still, instant when you turn)
      const tgt = devTarget.current;
      if (tgt) devQ.current = devQ.current ? stepOrientation(devQ.current, tgt, dt) : tgt;
      const m = man.current;
      // "go to this window": glide the view there
      const f = focusRef.current;
      if (f) {
        const ey = wrap(f.az - look.current.yaw), ep = f.el - look.current.pitch, g = 1 - Math.exp(-dt * 10);
        m.yaw += ey * g; m.pitch = Math.max(-80, Math.min(80, m.pitch + ep * g));
        if (Math.abs(ey) < 0.3 && Math.abs(ep) < 0.3) focusRef.current = null;
      }
      const yawOff = rotY(-(m.yaw - m.yaw0) * DEG);
      const pitchOff = rotX(m.pitch * DEG);
      const dev = devQ.current ? qToMat(devQ.current) : IDENT;
      const rc = matMul(matMul(yawOff, dev), pitchOff);
      look.current = { ...lookFromMatrix(rc), rc };
      const mtx = cssViewMatrix(rc);
      const ipd = stereoRef.current ? 14 : 0;
      sceneEls.current.forEach((el, i) => {
        if (!el) return;
        const dx = stereoRef.current ? (i === 0 ? ipd : -ipd) : 0;
        el.style.transform = `translate3d(${dx}px,0,0) ${mtx}`;
      });
      frameN.current++;
      drawEnv(now, dt);
      drawUnder();
      if (!liteRef.current || frameN.current % 2 === 0) drawHands();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  // entering (or changing) a world: its "front" is where you are facing right now
  useEffect(() => { if (spaceOn) envYaw0.current = look.current.yaw; }, [spaceOn, scene]);

  // which window you are looking at (for the window bar); a few times a second is plenty
  useEffect(() => {
    if (phase !== "live") return;
    const t = window.setInterval(() => {
      const n = nearest(winsRef.current, look.current.yaw, look.current.pitch);
      setInView((prev) => (prev === (n?.id ?? "") ? prev : n?.id ?? ""));
    }, 300);
    return () => window.clearInterval(t);
  }, [phase]);

  // the visible height changes when the phone rotates or browser bars hide; follow it exactly
  useEffect(() => {
    const upd = () => setVh(Math.round(window.visualViewport?.height ?? window.innerHeight));
    upd();
    window.addEventListener("resize", upd); window.addEventListener("orientationchange", upd);
    window.visualViewport?.addEventListener("resize", upd);
    return () => { window.removeEventListener("resize", upd); window.removeEventListener("orientationchange", upd); window.visualViewport?.removeEventListener("resize", upd); };
  }, []);
  useEffect(() => { const t = window.setInterval(() => setFrames(framesRef.current), 1000); return () => window.clearInterval(t); }, []);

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
      setLite(low); setHandsOn(true); setGaze(false); setFx(face === "user" ? "reactor" : "orbs"); setGlass(0.82); setSize(1); setFrost(false);
      await startGyro();
      await startCamera(face, low);
      man.current = { yaw: 0, pitch: 0, yaw0: 0 }; devQ.current = null; devTarget.current = null; focusRef.current = null;
      setWins([]);
      setPhase("live");
      setTimeout(() => setWins([makeWin(face === "user" ? "help" : "home")]), 600);
      try { await document.documentElement.requestFullscreen?.(); } catch { /* optional */ }
      try { await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.("landscape"); } catch { /* optional */ }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Camera permission was blocked. Allow the camera and try again.");
      setPhase("intro");
    }
  }, [startCamera, startGyro, makeWin]);

  const flip = useCallback(async () => {
    const next = facingRef.current === "user" ? "environment" : "user";
    try { await startCamera(next, lite); setFx(next === "user" ? "reactor" : "orbs"); setStereo(false); say(next === "user" ? "Mirror mode: you and your effects" : "Room mode: windows around you"); } catch { say("Could not switch camera"); }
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
        h.setOptions({ maxNumHands: lite ? 1 : 2, modelComplexity: lite ? 0 : 1, minDetectionConfidence: 0.4, minTrackingConfidence: 0.4 });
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
      if (fxRef.current === "strings" && handViews.current.length === 2) drawStrings(c);
      for (const hd of handViews.current) {
        c.beginPath(); c.arc(hd.fx * w, hd.fy * h, hd.pinch ? 9 : 13, 0, Math.PI * 2);
        c.fillStyle = hd.pinch ? "rgba(74,222,128,0.9)" : "rgba(255,255,255,0.25)"; c.fill();
        c.strokeStyle = hd.pinch ? "#16a34a" : "#fff"; c.lineWidth = 2; c.stroke();
      }
      for (const hd of handViews.current) {
        c.strokeStyle = "rgba(255,255,255,0.85)"; c.lineWidth = 2; c.lineJoin = "round";
        for (const chain of [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [0, 9, 10, 11, 12], [0, 13, 14, 15, 16], [0, 17, 18, 19, 20]]) {
          c.beginPath();
          chain.forEach((i, n) => { const p = hd.lm[i]; if (!p) return; if (n) c.lineTo(p.x * w, p.y * h); else c.moveTo(p.x * w, p.y * h); });
          c.stroke();
        }
        const style = fxRef.current;
        if (style !== "off") {
          const orb = (x: number, y: number, r: number, c1: string, c2: string) => {
            const g = c.createRadialGradient(x, y, 0, x, y, r);
            g.addColorStop(0, "#fff"); g.addColorStop(0.25, c1); g.addColorStop(1, c2);
            c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
          };
          const t = performance.now();
          const pulse = 1 + 0.12 * Math.sin(t / 120);
          const up = (tip: number, pip: number) => hd.lm[tip] && hd.lm[pip] && hd.lm[tip].y < hd.lm[pip].y - 0.02;
          if (style === "orbs") {
            if (hd.pinch) orb(hd.fx * w, hd.fy * h, 34 * pulse, "rgba(200,120,255,0.95)", "rgba(120,0,200,0)");
            else {
              if (up(8, 6)) orb(hd.lm[8].x * w, hd.lm[8].y * h - 16, 20 * pulse, "rgba(90,170,255,0.95)", "rgba(0,60,255,0)");
              if (up(12, 10)) orb(hd.lm[12].x * w, hd.lm[12].y * h - 16, 20 * pulse, "rgba(255,90,90,0.95)", "rgba(255,0,0,0)");
            }
          } else if (style === "reactor") {
            // arc-reactor style rings floating over the palm
            const px = ((hd.lm[0].x + hd.lm[5].x + hd.lm[17].x) / 3) * w, py = ((hd.lm[0].y + hd.lm[5].y + hd.lm[17].y) / 3) * h;
            const size = Math.hypot((hd.lm[0].x - hd.lm[9].x) * w, (hd.lm[0].y - hd.lm[9].y) * h) * (hd.pinch ? 0.7 : 0.9);
            orb(px, py, size * 0.55 * pulse, "rgba(110,220,255,0.9)", "rgba(0,120,255,0)");
            c.lineWidth = 3;
            for (let i = 0; i < 3; i++) {
              c.strokeStyle = `rgba(120,220,255,${0.9 - i * 0.2})`;
              c.beginPath(); c.arc(px, py, size * (0.7 + i * 0.22), t / (500 + i * 250) * (i % 2 ? -1 : 1), t / (500 + i * 250) * (i % 2 ? -1 : 1) + Math.PI * 1.4); c.stroke();
            }
          } else if (style === "aura") {
            for (const [width, alpha] of [[16, 0.12], [9, 0.2], [4, 0.5]] as const) {
              c.strokeStyle = `rgba(150,110,255,${alpha})`; c.lineWidth = width; c.lineCap = "round";
              for (const chain of [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [0, 9, 10, 11, 12], [0, 13, 14, 15, 16], [0, 17, 18, 19, 20]]) {
                c.beginPath();
                chain.forEach((i, n) => { const q = hd.lm[i]; if (!q) return; if (n) c.lineTo(q.x * w, q.y * h); else c.moveTo(q.x * w, q.y * h); });
                c.stroke();
              }
            }
            for (const tip of [4, 8, 12, 16, 20]) orb(hd.lm[tip].x * w, hd.lm[tip].y * h, 9 * pulse, "rgba(220,190,255,0.95)", "rgba(150,90,255,0)");
          }
        }
        c.beginPath(); c.arc(hd.fx * w, hd.fy * h, hd.pinch ? 7 : 12, 0, Math.PI * 2);
        c.strokeStyle = "#7dd3fc"; c.lineWidth = 3; c.stroke();
        if (hd.pinch) { c.fillStyle = "#7dd3fc"; c.fill(); }
      }
    }
  }

  function drawStrings(c: CanvasRenderingContext2D) {
    const w = c.canvas.width, h = c.canvas.height;
    const [a, b] = [...handViews.current].sort((p, q) => p.lm[0].x - q.lm[0].x);
    const t = performance.now(), lvl = levelRef.current;
    const notes = ["C", "D", "E", "F", "G"];
    [4, 8, 12, 16, 20].forEach((tip, i) => {
      const p = a.lm[tip], q = b.lm[tip];
      if (!p || !q) return;
      const x1 = p.x * w, y1 = p.y * h, x2 = q.x * w, y2 = q.y * h;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2 + Math.hypot(x2 - x1, y2 - y1) * 0.12;
      const wob = Math.sin(t / (70 + i * 13)) * (4 + lvl * 90);
      for (const [lw, al] of [[9, 0.12], [4, 0.3], [1.5, 0.95]] as const) {
        c.strokeStyle = `rgba(190,170,255,${al})`; c.lineWidth = lw; c.lineCap = "round";
        c.beginPath(); c.moveTo(x1, y1); c.quadraticCurveTo(mx, my + wob, x2, y2); c.stroke();
      }
      c.fillStyle = "#fff"; c.font = "10px monospace";
      c.fillText(notes[i], x1 - 12, y1 - 6); c.fillText(notes[(i + 2) % 5], x2 + 6, y2 - 6);
      c.beginPath(); c.arc(x1, y1, 3, 0, 7); c.arc(x2, y2, 3, 0, 7); c.fill();
    });
  }

  function finishPortalPath() {
    const q = fitQuad(pathRef.current);
    pathRef.current = []; tipRef.current = null;
    if (q) { quadRef.current = q; setPortal("on"); say("Portal ready — step inside the window"); }
    else say("Too small — pinch and draw a bigger window");
  }

  function startPortal() {
    if (portalRef.current === "on" || portalRef.current === "draw") { setPortal("off"); quadRef.current = null; pathRef.current = []; say("Portal cleared"); return; }
    if (portalRef.current === "capture") return;
    setPortal("capture"); let n = 3; setCount(n);
    say("Step out of view — capturing your empty room");
    const timer = window.setInterval(() => {
      n--; setCount(n);
      if (n > 0) return;
      window.clearInterval(timer);
      const v = videosRef.current[0];
      if (v && v.videoWidth) {
        const cv = (bgRef.current ??= document.createElement("canvas"));
        cv.width = v.videoWidth; cv.height = v.videoHeight;
        cv.getContext("2d")?.drawImage(v, 0, 0);
      }
      setPortal("draw"); say("Pinch and draw a window outline in the air, then release");
    }, 1000);
  }

  async function toggleBeat() {
    if (beatStop.current) { beatStop.current(); beatStop.current = null; setBeat(false); levelRef.current = 0; return; }
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      const ac = new AC(); const an = ac.createAnalyser(); an.fftSize = 256;
      ac.createMediaStreamSource(st).connect(an);
      const buf = new Uint8Array(an.frequencyBinCount);
      const id = window.setInterval(() => { an.getByteFrequencyData(buf); let sum = 0; for (const v of buf) sum += v; levelRef.current = levelRef.current * 0.6 + (sum / buf.length / 255) * 0.4; }, 50);
      beatStop.current = () => { window.clearInterval(id); st.getTracks().forEach((t) => t.stop()); void ac.close(); };
      setBeat(true); say("Strings now move with the sound around you");
    } catch { say("Mic blocked — allow the microphone for Beat"); }
  }

  // the GPU-drawn 360° world behind everything; returns quietly (and the 2D fallback takes over) if WebGL is missing
  function drawEnv(now: number, dt: number) {
    envDrawn.current = false;
    if (!spaceRef.current) return;
    const maxS = liteRef.current ? 0.55 : 0.85;
    if (envScale.current > maxS) envScale.current = maxS;
    let drew = 0, want = 0;
    envEls.current.forEach((cv, i) => {
      if (!cv || !cv.isConnected) return;
      want++;
      let slot = envRend.current[i];
      if (!slot || slot.cv !== cv) { slot = { cv, r: createEnv(cv) }; envRend.current[i] = slot; }
      if (!slot.r) return;
      const W = cv.clientWidth, H = cv.clientHeight;
      if (W < 2 || H < 2) return;
      const s = envScale.current, w = Math.max(16, Math.round(W * s)), h = Math.max(16, Math.round(H * s));
      if (cv.width !== w) cv.width = w;
      if (cv.height !== h) cv.height = h;
      // the world stays put while you turn: its rotation is the camera's, turned so that its "front" is where you faced at the start
      const rot = matMul(rotY(envYaw0.current * DEG), look.current.rc);
      if (slot.r.draw(sceneRef.current, rot, P * kRef.current * (w / W), (now / 1000) % 7200, 0)) drew++;
    });
    envDrawn.current = want > 0 && drew === want;
    // adapt the drawing size to the phone: slower than ~24 fps -> draw smaller, comfortably fast -> sharper
    const ad = envAdapt.current; ad.acc += dt; ad.n++;
    if (ad.acc >= 1.5) {
      const avg = ad.acc / ad.n; ad.acc = 0; ad.n = 0;
      if (avg > 1 / 24) envScale.current = Math.max(0.28, envScale.current * 0.82);
      else if (avg < 1 / 50) envScale.current = Math.min(maxS, envScale.current * 1.1);
    }
  }

  function drawUnder() {
    const space = spaceRef.current, portalOn = portalRef.current === "draw" || portalRef.current === "on";
    const active = space ? !envDrawn.current : portalOn; // when the GPU world is showing, the flat layer stays empty
    if (!active && !underDirty.current) return;
    underDirty.current = active;
    underEls.current.forEach((cv, i) => {
      if (!cv) return;
      const W = cv.clientWidth, H = cv.clientHeight;
      if (cv.width !== W) cv.width = W;
      if (cv.height !== H) cv.height = H;
      const c = cv.getContext("2d");
      if (!c) return;
      c.clearRect(0, 0, W, H);
      if (!active) return;
      if (space) { if (FALLBACK_LOOK[sceneRef.current] === "space") drawSpace(c, W, H, i); else drawScene(c, W, H, sceneRef.current, look.current.rc, P * kRef.current, stars); } else drawPortal(c, W, H);
    });
  }

  function drawSpace(c: CanvasRenderingContext2D, W: number, H: number, eye: number) {
    c.fillStyle = "#02030a"; c.fillRect(0, 0, W, H);
    const f = P * kRef.current, rc = look.current.rc;
    for (const st of stars) {
      const p = project(rc, st.d, f, W / 2, H / 2);
      if (!p.visible || p.x < 0 || p.y < 0 || p.x > W || p.y > H) continue;
      c.globalAlpha = st.m; c.fillStyle = "#fff"; const sz = st.m > 0.8 ? 2 : 1; c.fillRect(p.x, p.y, sz, sz);
    }
    c.globalAlpha = 1;
    const par = stereoRef.current ? (eye === 0 ? 8 : -8) : 0;
    const norm = (d: number[]) => { const l = Math.hypot(d[0], d[1], d[2]); return d.map((v) => v / l); };
    const earth = project(rc, norm([0.15, -0.5, -0.85]), f, W / 2 + par, H / 2);
    if (earth.visible) {
      const r = (f * Math.tan(0.4)) / -earth.z, x = earth.x, y = earth.y;
      const g = c.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
      g.addColorStop(0, "#8fd0ff"); g.addColorStop(0.5, "#1d5fd1"); g.addColorStop(1, "#06173f");
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      c.save(); c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.clip();
      c.fillStyle = "rgba(47,125,74,0.75)";
      for (let i = 0; i < 12; i++) { const a = i * 2.4, d = ((i * 37) % 70) / 100; c.beginPath(); c.ellipse(x + Math.cos(a) * r * d, y + Math.sin(a) * r * d, r * 0.16, r * 0.09, a, 0, 7); c.fill(); }
      c.fillStyle = "rgba(255,214,120,0.9)";
      for (let i = 0; i < 70; i++) { const a = i * 1.9, d = 0.35 + ((i * 53) % 55) / 100; c.fillRect(x + Math.cos(a) * r * d * 0.9 + r * 0.25, y + Math.sin(a) * r * d * 0.9 + r * 0.25, 1.5, 1.5); }
      c.restore();
      c.strokeStyle = "rgba(120,190,255,0.5)"; c.lineWidth = 3; c.beginPath(); c.arc(x, y, r + 2, 0, Math.PI * 2); c.stroke();
    }
    const moon = project(rc, norm([0.6, 0.3, -0.75]), f, W / 2 + par, H / 2);
    if (moon.visible) {
      const r = (f * Math.tan(0.1)) / -moon.z, x = moon.x, y = moon.y;
      const g = c.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
      g.addColorStop(0, "#e5e7eb"); g.addColorStop(1, "#4b5563");
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      c.fillStyle = "rgba(0,0,0,0.18)";
      for (let i = 0; i < 9; i++) { const a = i * 2.1, d = ((i * 29) % 70) / 100; c.beginPath(); c.arc(x + Math.cos(a) * r * d, y + Math.sin(a) * r * d, r * (0.08 + (i % 3) * 0.04), 0, 7); c.fill(); }
    }
  }

  function drawPortal(c: CanvasRenderingContext2D, W: number, H: number) {
    const stage = portalRef.current;
    if (stage === "draw" && pathRef.current.length > 1) {
      c.strokeStyle = "#4ade80"; c.lineWidth = 3; c.lineJoin = "round"; c.beginPath();
      pathRef.current.forEach((p, i) => (i ? c.lineTo(p.x * W, p.y * H) : c.moveTo(p.x * W, p.y * H))); c.stroke();
    }
    const q = quadRef.current, bg = bgRef.current;
    if (stage !== "on" || !q || !bg) return;
    c.save(); c.beginPath(); q.forEach((p, i) => (i ? c.lineTo(p.x * W, p.y * H) : c.moveTo(p.x * W, p.y * H))); c.closePath(); c.clip();
    const sc = Math.max(W / bg.width, H / bg.height), dx = (W - bg.width * sc) / 2, dy = (H - bg.height * sc) / 2;
    if (facingRef.current === "user") { c.translate(W, 0); c.scale(-1, 1); }
    c.drawImage(bg, dx, dy, bg.width * sc, bg.height * sc);
    c.restore();
    c.strokeStyle = "#4ade80"; c.lineWidth = 3; c.beginPath(); q.forEach((p, i) => (i ? c.lineTo(p.x * W, p.y * H) : c.moveTo(p.x * W, p.y * H))); c.closePath(); c.stroke();
    c.fillStyle = "#fff"; q.forEach((p) => c.fillRect(p.x * W - 4, p.y * H - 4, 8, 8));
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
    if (portalRef.current === "draw") {
      const h0 = next[0];
      if (h0 && h0.pinch) { const tip = { x: h0.fx, y: h0.fy }; if (acceptTip(tipRef.current, tip)) { pathRef.current.push(tip); tipRef.current = tip; } }
      else if (pathRef.current.length) finishPortalPath();
    }
    for (const hnd of next) {
      const was = pinchPrev.current.get(hnd.id) ?? false;
      if (portalRef.current === "draw") { /* drawing a window: pinches draw, they don't click */ }
      else if (hnd.pinch && !was) pinchStart(hnd.id, hnd.fx, hnd.fy, rect);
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
    framesRef.current++;
    setStat(next.length ? "tracking" : "none");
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
    envRend.current.forEach((sl) => sl?.r?.dispose()); envRend.current = []; envEls.current = [];
  }, []);

  const exit = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null; recogRef.current?.stop(); setListening(false);
    beatStop.current?.(); beatStop.current = null; setBeat(false); setSpaceOn(false); setPortal("off");
    envRend.current.forEach((sl) => sl?.r?.dispose()); envRend.current = []; envEls.current = [];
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
    memory, remember, setMemory, playing, setPlaying, videoHits, videoBusy, searchVideos, playUrlOrId, typeKey, closeWin, openApp: launchApp,
    dim, setDim, glass, setGlass, size, setSize, frost, setFrost, spaceOn, toggleSpace: () => setSpaceOn((v) => !v), scene, setScene: (s: SceneId) => { setScene(s); setSpaceOn(true); },
  }), [memory, remember, playing, videoHits, videoBusy, searchVideos, playUrlOrId, typeKey, closeWin, launchApp, dim, glass, size, frost, spaceOn, scene]);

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
  return (
    <div className="fixed left-0 top-0 w-full bg-black text-white select-none overflow-hidden" style={{ touchAction: "none", height: vh || "100dvh" }}>
      <style>{"@keyframes vrPop{from{opacity:0}to{opacity:1}}"}</style>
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
              style={{ transform: facing === "user" ? "scaleX(-1)" : undefined, opacity: spaceOn ? 0 : 1 }}
            />
            <canvas ref={(el) => { if (el) envEls.current[eye] = el; }} className="absolute inset-0 w-full h-full pointer-events-none" style={{ visibility: spaceOn ? "visible" : "hidden" }} />
            <canvas ref={(el) => { if (el) underEls.current[eye] = el; }} className="absolute inset-0 w-full h-full pointer-events-none" />
            {!spaceOn && <div className="absolute inset-0 pointer-events-none" style={{ background: `rgba(0,0,0,${dim})` }} />}
            {/* 3D room: the camera's own tilt and turn are applied to this layer every frame */}
            <div style={{ position: "absolute", left: 0, top: 0, width: box.w / k, height: box.h / k, transform: `scale(${k})`, transformOrigin: "0 0", perspective: P, perspectiveOrigin: "50% 50%" }}>
              <div
                ref={(el) => { if (el) sceneEls.current[eye] = el; }}
                // the whole room turns around YOUR eye (the perspective point, P px in front of the screen plane),
                // so a window pinned at some direction stays exactly there when you turn your head
                style={{ position: "absolute", left: "50%", top: "50%", width: 0, height: 0, transformStyle: "preserve-3d", transformOrigin: `0px 0px ${P}px` }}
              >
                {wins.map((w) => (
                  <WindowView key={w.id} w={w} ctx={ctx} mute={eye > 0} anim={anim} blur={frost} />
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
              mode={facing === "user" ? "mirror" : "room"} landscape={box.w > box.h * 1.15}
              fx={fx} onFx={() => setFx((f) => ({ orbs: "reactor", reactor: "aura", aura: "strings", strings: "off", off: "orbs" } as const)[f])}
              spaceOn={spaceOn} portal={portal} onPortal={startPortal} beat={beat} onBeat={() => void toggleBeat()}
              handsOn={handsOn} gaze={gaze} lite={lite} listening={listening} stereo={stereo}
              onOpen={openWin} onMic={toggleMic} onFlip={() => void flip()} onStereo={() => setStereo((x) => !x)}
              onHands={() => setHandsOn((h) => !h)} onGaze={() => setGaze((g) => !g)} onLite={toggleLite}
              onCenter={recenter} onArrange={arrange} onExit={exit}
            />}
            <div onClick={() => { if (!gyro) say("Gyro: Chrome menu ⋮ → Settings → Site settings → Motion sensors → Allow, then reload"); }} className="absolute left-2 top-2 z-50 max-w-[70%] rounded-2xl bg-black/60 px-2.5 py-1 text-[10px]">
              {gyro ? `Gyro on (${gyroSrc})` : gyroSrc === "blocked" ? "Gyro blocked — allow Motion sensors" : "Gyro off — drag to look"}
              {" · "}{handStat === "off" ? "Hands off" : handStat === "loading" ? "Hands loading…" : handStat === "error" ? "Hands failed" : handStat === "tracking" ? "Hand seen" : "Show your hand"}
              {handStat !== "off" && handStat !== "error" ? ` · ${frames} frames` : ""}
            </div>
            <Pager wins={wins} current={inView} landscape={box.w > box.h * 1.15} onGo={focusOn} />
            {portal === "capture" && <div className="absolute inset-0 z-40 flex items-center justify-center pointer-events-none text-7xl font-bold text-white/90">{count}</div>}
            {toast && <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-xs pointer-events-none">{toast}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}


function Dock(p: {
  mode: "room" | "mirror"; landscape: boolean; fx: string; spaceOn: boolean; portal: string; onPortal: () => void; beat: boolean; onBeat: () => void; onFx: () => void; handsOn: boolean; gaze: boolean; lite: boolean;
  listening: boolean; stereo: boolean;
  onOpen: (k: Kind) => void; onMic: () => void; onFlip: () => void; onStereo: () => void; onHands: () => void;
  onGaze: () => void; onLite: () => void; onCenter: () => void; onArrange: () => void; onExit: () => void;
}) {
  const b = "shrink-0 rounded-full bg-black/80 border border-white/25 px-3 py-1.5 text-xs whitespace-nowrap";
  const on = " !bg-sky-500/70";
  // Landscape phones have little height: the menu becomes a scrollable column down the right edge.
  const cls = p.landscape
    ? "absolute right-2 top-14 bottom-2 flex flex-col items-end gap-1.5 z-50 overflow-y-auto"
    : "absolute left-1/2 -translate-x-1/2 flex flex-nowrap gap-1.5 w-[98%] z-50 overflow-x-auto";
  const style = p.landscape ? undefined : { bottom: "max(6px, env(safe-area-inset-bottom))" };
  return (
    <div className={cls} style={style} data-win="dock">
      {p.mode === "room" ? (
        <>
          <button className={b} onClick={() => p.onOpen("home")}>Home</button>
          <button className={b} onClick={() => p.onOpen("apps")}>Apps</button>
          <button className={b} onClick={() => p.onOpen("video")}>YouTube</button>
          <button className={b} onClick={() => p.onOpen("maps")}>Maps</button>
          <button className={b + (p.spaceOn ? on : "")} onClick={() => p.onOpen("worlds")}>Worlds</button>
          <button className={b} onClick={() => p.onOpen("store")}>Store</button>
          <button className={b} onClick={p.onArrange}>Arrange</button>
          <button className={b} onClick={() => p.onOpen("controls")}>Controls</button>
          <button className={b} onClick={() => p.onOpen("memory")}>Memory</button>
          <button className={b} onClick={() => p.onOpen("keyboard")}>Keyboard</button>
        </>
      ) : (
        <>
          <button className={b + (p.fx !== "off" ? on : "")} onClick={p.onFx}>Effect: {p.fx}</button>
          <button className={b + (p.portal !== "off" ? on : "")} onClick={p.onPortal}>{p.portal === "off" ? "Portal" : p.portal === "capture" ? "Capturing…" : p.portal === "draw" ? "Draw window" : "Clear portal"}</button>
          <button className={b + (p.beat ? on : "")} onClick={p.onBeat}>Beat</button>
          <button className={b + (p.spaceOn ? on : "")} onClick={() => p.onOpen("worlds")}>Worlds</button>
          <button className={b} onClick={() => p.onOpen("apps")}>Games</button>
          <button className={b} onClick={() => p.onOpen("video")}>YouTube</button>
          <button className={b} onClick={() => p.onOpen("memory")}>Memory</button>
        </>
      )}
      <button className={b + (p.listening ? on : "")} onClick={p.onMic}>{p.listening ? "Mic on" : "Mic"}</button>
      <button className={b} onClick={p.onFlip}>{p.mode === "room" ? "Front camera" : "Back camera"}</button>
      {p.mode === "room" && <button className={b + (p.stereo ? on : "")} onClick={p.onStereo}>Split</button>}
      <button className={b + (p.handsOn ? on : "")} onClick={p.onHands}>Hands</button>
      {p.mode === "room" && <button className={b + (p.fx !== "off" ? on : "")} onClick={p.onFx}>FX: {p.fx}</button>}
      {p.mode === "room" && <button className={b + (p.gaze ? on : "")} onClick={p.onGaze}>Gaze</button>}
      <button className={b} onClick={p.onLite}>{p.lite ? "Lite" : "Full"}</button>
      {p.mode === "room" && <button className={b} onClick={p.onCenter}>Center</button>}
      <button className={b} onClick={() => p.onOpen("help")}>Help</button>
      <button className={b} onClick={p.onExit}>Exit</button>
    </div>
  );
}

function Pager(p: { wins: Win[]; current: string; landscape: boolean; onGo: (w: Win) => void }) {
  if (p.wins.length < 2) return null;
  const sorted = [...p.wins].sort((a, b) => a.az - b.az);
  const at = Math.max(0, sorted.findIndex((w) => w.id === p.current));
  const step = (d: number) => p.onGo(sorted[(at + d + sorted.length) % sorted.length]);
  const chip = "shrink-0 rounded-full bg-black/75 border border-white/25 px-3 py-1.5 text-xs whitespace-nowrap";
  return (
    <div data-win="dock" className={"absolute z-50 flex items-center gap-1 " + (p.landscape ? "left-2 bottom-2 max-w-[calc(100%-150px)]" : "left-2 bottom-[54px] max-w-[calc(100%-16px)]")}>
      <button className={chip} onClick={() => step(-1)} aria-label="Previous window">‹</button>
      <div className="flex gap-1 overflow-x-auto">
        {sorted.map((w) => <button key={w.id} onClick={() => p.onGo(w)} className={chip + (w.id === p.current ? " !bg-sky-500/70" : "")}>{TITLES[w.kind]}</button>)}
      </div>
      <button className={chip} onClick={() => step(1)} aria-label="Next window">›</button>
    </div>
  );
}

const WindowView = memo(function WindowView({ w, ctx, mute, anim, blur }: { w: Win; ctx: Ctx; mute: boolean; anim: boolean; blur: boolean }) {
  const g = ctx.glass;
  const frost = blur ? "blur(22px) saturate(1.5)" : undefined;
  return (
    <div
      data-win={w.id}
      className="absolute rounded-[26px] overflow-hidden"
      style={{
        left: 0, top: 0, width: w.w, transformOrigin: "0 0", backfaceVisibility: "hidden", willChange: "transform",
        // frosted glass: light edge on top, see-through body (blur only on stronger phones)
        background: `linear-gradient(155deg, rgba(64,68,86,${g * 0.92}) 0%, rgba(24,26,34,${g}) 55%, rgba(14,15,22,${g}) 100%)`,
        backdropFilter: frost, WebkitBackdropFilter: frost,
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.30), inset 0 0 0 1px rgba(255,255,255,0.09), 0 24px 60px rgba(0,0,0,0.5)",
        transition: anim ? "transform 420ms cubic-bezier(.2,.8,.2,1)" : undefined,
        animation: "vrPop 320ms ease-out",
        // windows sit on a ring of radius P around your eye, facing you
        // the first translateZ puts the turning point at your eye. It is NOT a separate parent layer on purpose: a layer
        // sitting exactly at the eye has no hit area, and then taps, pinches and gaze presses never reach the buttons inside windows.
        transform: `translateZ(${P}px) rotateY(${-w.az}deg) rotateX(${-w.el}deg) translateZ(${-P}px) translate(-50%,-50%)`,
      }}
    >
      <div data-grab className="relative flex items-center justify-between gap-2 px-4 pt-4 pb-2 cursor-grab touch-none">
        <span className="absolute left-1/2 top-1.5 h-1 w-12 -translate-x-1/2 rounded-full bg-white/45" />
        <span className="text-[15px] font-medium tracking-wide">{TITLES[w.kind]}</span>
        <button className="h-8 w-8 rounded-full bg-white/15 text-sm leading-none" onClick={() => ctx.closeWin(w.id)} aria-label="Close window">✕</button>
      </div>
      <div className="px-3.5 pb-3.5 pt-1 text-base">
        {w.kind === "video" && <VideoWin ctx={ctx} mute={mute} />}
        {w.kind === "memory" && <MemoryWin ctx={ctx} />}
        {w.kind === "keyboard" && <KeyboardWin ctx={ctx} />}
        {w.kind === "help" && <HelpWin />}
        {w.kind === "apps" && <AppsWin ctx={ctx} />}
        {w.kind === "home" && <HomeWin ctx={ctx} />}
        {w.kind === "controls" && <ControlsWin ctx={ctx} />}
        {w.kind === "store" && <StoreWin ctx={ctx} />}
        {w.kind === "worlds" && <WorldsWin ctx={ctx} />}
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
      <div data-scroll className="max-h-28 overflow-y-auto space-y-1.5">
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
      <li>Turn your head (or drag the background on a PC): the windows stay where they are in the room. New windows open right in front of you.</li>
      <li>The bar at the bottom lists your windows. Tap one to turn to it; ‹ › go to the next one. <b>Arrange</b> lines them all up.</li>
      <li><b>Worlds</b> takes you to another place: Space, Moon, Campfire, Aurora, Sunset, Ocean, City or Mountains. Look all around; your windows come with you. <b>Back to camera</b> returns.</li>
      <li>Weak phone? Turn on <b>Gaze</b> and look at a button for a second to press it.</li>
      <li>Hands: pinch thumb + finger to tap. Pinch a window's top bar to move it; pinch it with both hands to resize.</li>
      <li>Mic: “play lofi music”, “remember my keys are in the bag”, “open keyboard”, “center”.</li>
      <li>Split + a cardboard headset gives the two-eye 3D view.</li>
      <li>Lag? Tap <b>Lite</b>. Lost your view? Tap <b>Center</b>.</li>
    </ul>
  );
}

