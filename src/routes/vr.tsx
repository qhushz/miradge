import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

// MIRADGE VR: your camera becomes a passthrough "headset" with floating windows you control by pinching.
// Everything runs in your browser. The camera picture and your hand positions never leave your device;
// only the video search text you type is sent to MIRADGE (to find YouTube videos).
// Hand tracking: Google MediaPipe Hands (Apache-2.0), self-hosted under /vr/hands.

export const Route = createFileRoute("/vr")({
  ssr: false,
  head: () => ({ meta: [{ title: "MIRADGE VR — your camera, floating windows, hand control" }] }),
  component: VrPage,
});

type Kind = "video" | "memory" | "keyboard" | "help";
type Win = { id: string; kind: Kind; x: number; y: number; w: number };
type Lm = { x: number; y: number }[];
type Hand = { id: number; fx: number; fy: number; pinch: boolean; lm: Lm };
type VideoHit = { id: string; title: string };

const MEM_KEY = "miradge.vr.memory.v1";
const TITLES: Record<Kind, string> = { video: "YouTube", memory: "Memory", keyboard: "Keyboard", help: "How to use" };
const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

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

function VrPage() {
  const [phase, setPhase] = useState<"intro" | "starting" | "live">("intro");
  const [facing, setFacing] = useState<"user" | "environment">("environment");
  const [stereo, setStereo] = useState(false);
  const [error, setError] = useState("");
  const [handsOn, setHandsOn] = useState(true);
  const [wins, setWins] = useState<Win[]>([
    { id: "w-help", kind: "help", x: 0.06, y: 0.12, w: 0.34 },
  ]);
  const [hands, setHands] = useState<Hand[]>([]);
  const [memory, setMemory] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const [toast, setToast] = useState("");
  const [videoHits, setVideoHits] = useState<VideoHit[]>([]);
  const [playing, setPlaying] = useState<string>("");
  const [videoBusy, setVideoBusy] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const videosRef = useRef<HTMLVideoElement[]>([]);
  const sceneRef = useRef<HTMLDivElement | null>(null);
  const handsRef = useRef<{ send: (i: { image: HTMLVideoElement }) => Promise<void>; close?: () => void } | null>(null);
  const runningRef = useRef(false);
  const winsRef = useRef(wins); winsRef.current = wins;
  const facingRef = useRef(facing); facingRef.current = facing;
  const recogRef = useRef<{ stop: () => void } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const grabs = useRef<Map<number, { kind: "drag" | "scroll"; id?: string; ox: number; oy: number; el?: HTMLElement; lastY: number }>>(new Map());
  const pinchPrev = useRef<Map<number, boolean>>(new Map());
  const scaleRef = useRef<{ id: string; dist: number; w: number } | null>(null);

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

  const openWin = useCallback((kind: Kind) => {
    setWins((prev) => {
      const existing = prev.find((w) => w.kind === kind);
      if (existing) return prev.filter((w) => w.id !== existing.id);
      const n = prev.length;
      const base: Record<Kind, { x: number; y: number; w: number }> = {
        video: { x: 0.28, y: 0.1, w: 0.44 }, memory: { x: 0.66, y: 0.14, w: 0.28 },
        keyboard: { x: 0.2, y: 0.58, w: 0.52 }, help: { x: 0.06, y: 0.12, w: 0.34 },
      };
      const b = base[kind];
      return [...prev, { id: `w-${kind}-${Date.now()}`, kind, x: b.x + (n % 3) * 0.01, y: b.y, w: b.w }];
    });
  }, []);

  const closeWin = useCallback((id: string) => setWins((p) => p.filter((w) => w.id !== id)), []);
  const bringFront = useCallback((id: string) => setWins((p) => { const w = p.find((x) => x.id === id); return w ? [...p.filter((x) => x.id !== id), w] : p; }), []);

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
      if (!hits.length) say("No videos found");
    } catch { say("Video search failed"); } finally { setVideoBusy(false); }
  }, [say]);

  const playUrlOrId = useCallback((input: string): boolean => {
    const m = input.match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([A-Za-z0-9_-]{11})/) || input.match(/^([A-Za-z0-9_-]{11})$/);
    if (!m) return false;
    setPlaying(m[1]);
    setWins((p) => (p.some((w) => w.kind === "video") ? p : [...p, { id: `w-video-${Date.now()}`, kind: "video", x: 0.28, y: 0.1, w: 0.44 }]));
    return true;
  }, []);

  // ---- camera ----
  const attachStream = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    for (const v of videosRef.current) {
      if (v && v.srcObject !== stream) { v.srcObject = stream; void v.play().catch(() => {}); }
    }
  }, []);

  const startCamera = useCallback(async (face: "user" | "environment") => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: face }, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    streamRef.current = stream;
    setFacing(face);
    attachStream();
  }, [attachStream]);

  const enter = useCallback(async (face: "user" | "environment") => {
    setError(""); setPhase("starting");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't open the camera. Use Chrome or Safari over https.");
      await startCamera(face);
      setPhase("live");
      try { await document.documentElement.requestFullscreen?.(); } catch { /* optional */ }
      try { await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.("landscape"); } catch { /* optional */ }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Camera permission was blocked. Allow the camera and try again.");
      setPhase("intro");
    }
  }, [startCamera]);

  const flip = useCallback(async () => {
    try { await startCamera(facingRef.current === "user" ? "environment" : "user"); } catch { say("Could not switch camera"); }
  }, [startCamera, say]);

  useEffect(() => { if (phase === "live") attachStream(); });

  // ---- hand tracking ----
  useEffect(() => {
    if (phase !== "live" || !handsOn) return;
    let cancelled = false;
    runningRef.current = true;
    (async () => {
      try {
        await loadScript("/vr/hands/hands.js");
        const Ctor = (window as unknown as { Hands?: new (c: { locateFile: (f: string) => string }) => any }).Hands;
        if (!Ctor) throw new Error("no hands");
        const h = new Ctor({ locateFile: (f: string) => `/vr/hands/${f}` });
        h.setOptions({ maxNumHands: 2, modelComplexity: 1, minDetectionConfidence: 0.6, minTrackingConfidence: 0.5 });
        h.onResults((r: { multiHandLandmarks?: Lm[] }) => handleResults(r.multiHandLandmarks ?? []));
        handsRef.current = h;
        const loop = async () => {
          if (cancelled || !runningRef.current) return;
          const v = videosRef.current[0];
          if (v && v.readyState >= 2 && v.videoWidth) { try { await h.send({ image: v }); } catch { /* skip frame */ } }
          if (!cancelled) requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      } catch {
        if (!cancelled) { say("Hand tracking could not start. You can still tap the screen."); setHandsOn(false); }
      }
    })();
    return () => { cancelled = true; runningRef.current = false; try { handsRef.current?.close?.(); } catch { /* */ } handsRef.current = null; setHands([]); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, handsOn]);

  function mapPoint(lm: { x: number; y: number }, rect: DOMRect, vw: number, vh: number) {
    const scale = Math.max(rect.width / vw, rect.height / vh);
    const dx = (rect.width - vw * scale) / 2, dy = (rect.height - vh * scale) / 2;
    let sx = lm.x * vw * scale + dx;
    const sy = lm.y * vh * scale + dy;
    if (facingRef.current === "user") sx = rect.width - sx;
    return { fx: Math.min(1, Math.max(0, sx / rect.width)), fy: Math.min(1, Math.max(0, sy / rect.height)) };
  }

  function handleResults(all: Lm[]) {
    const scene = sceneRef.current;
    const v = videosRef.current[0];
    if (!scene || !v || !v.videoWidth) return;
    const rect = scene.getBoundingClientRect();
    const vw = v.videoWidth, vh = v.videoHeight;
    const next: Hand[] = all.slice(0, 2).map((lm, i) => {
      const tip = mapPoint(lm[8], rect, vw, vh);
      const size = Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y) || 0.1;
      const ratio = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y) / size;
      const was = pinchPrev.current.get(i) ?? false;
      const pinch = was ? ratio < 0.55 : ratio < 0.35;
      return { id: i, fx: tip.fx, fy: tip.fy, pinch, lm: lm.map((p) => { const q = mapPoint(p, rect, vw, vh); return { x: q.fx, y: q.fy }; }) };
    });
    // act on pinch edges
    for (const hnd of next) {
      const was = pinchPrev.current.get(hnd.id) ?? false;
      const px = rect.left + hnd.fx * rect.width, py = rect.top + hnd.fy * rect.height;
      if (hnd.pinch && !was) pinchStart(hnd.id, px, py);
      else if (hnd.pinch && was) pinchMove(hnd.id, px, py, rect);
      else if (!hnd.pinch && was) { grabs.current.delete(hnd.id); scaleRef.current = null; }
      pinchPrev.current.set(hnd.id, hnd.pinch);
    }
    for (const id of [...pinchPrev.current.keys()]) {
      if (!next.some((h) => h.id === id)) { pinchPrev.current.delete(id); grabs.current.delete(id); scaleRef.current = null; }
    }
    // two-hand pinch on a window = resize
    const both = next.length === 2 && next[0].pinch && next[1].pinch;
    if (both) {
      const d = Math.hypot(next[0].fx - next[1].fx, next[0].fy - next[1].fy);
      const grabbed = [...grabs.current.values()].find((g) => g.kind === "drag");
      if (grabbed?.id) {
        const cur = winsRef.current.find((w) => w.id === grabbed.id);
        if (cur && !scaleRef.current) scaleRef.current = { id: cur.id, dist: d || 0.01, w: cur.w };
        const s = scaleRef.current;
        if (s) setWins((p) => p.map((w) => (w.id === s.id ? { ...w, w: Math.min(0.9, Math.max(0.2, s.w * (d / s.dist))) } : w)));
      }
    }
    setHands(next);
  }

  function hitEl(px: number, py: number): HTMLElement | null {
    // In split (cardboard) mode the camera view maps onto the left eye only.
    return document.elementFromPoint(px, py) as HTMLElement | null;
  }

  function pinchStart(id: number, px: number, py: number) {
    const el = hitEl(px, py);
    if (!el) return;
    const winEl = el.closest("[data-win]") as HTMLElement | null;
    if (winEl) bringFront(winEl.dataset.win!);
    const grab = el.closest("[data-grab]") as HTMLElement | null;
    if (grab && winEl) {
      const r = winEl.getBoundingClientRect();
      grabs.current.set(id, { kind: "drag", id: winEl.dataset.win, ox: px - r.left, oy: py - r.top, lastY: py });
      return;
    }
    const tap = el.closest("button, a, input, textarea, [data-tap]") as HTMLElement | null;
    if (tap) {
      if (tap instanceof HTMLInputElement || tap instanceof HTMLTextAreaElement) tap.focus(); else tap.click();
      return;
    }
    const scroller = el.closest("[data-scroll]") as HTMLElement | null;
    if (scroller) grabs.current.set(id, { kind: "scroll", el: scroller, ox: 0, oy: 0, lastY: py });
  }

  function pinchMove(id: number, px: number, py: number, rect: DOMRect) {
    const g = grabs.current.get(id);
    if (!g) return;
    if (g.kind === "drag" && g.id && !scaleRef.current) {
      const fx = (px - g.ox - rect.left) / rect.width, fy = (py - g.oy - rect.top) / rect.height;
      setWins((p) => p.map((w) => (w.id === g.id ? { ...w, x: Math.min(0.9, Math.max(-0.1, fx)), y: Math.min(0.9, Math.max(0, fy)) } : w)));
    } else if (g.kind === "scroll" && g.el) {
      g.el.scrollTop -= py - g.lastY;
      g.lastY = py;
    }
  }

  // ---- keyboard & voice ----
  const typeKey = useCallback((key: string) => {
    const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
    if (!el || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) { say("Pinch a text box first"); return; }
    if (key === "⌫") setNativeValue(el, el.value.slice(0, -1));
    else if (key === "⏎") el.form?.requestSubmit?.() ?? el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    else setNativeValue(el, el.value + key);
  }, [say]);

  const runVoice = useCallback((raw: string) => {
    const t = raw.toLowerCase().trim();
    let m: RegExpMatchArray | null;
    if ((m = t.match(/^(?:remember|memorize|note|save)(?: that)? (.+)/))) { remember(m[1]); return; }
    if ((m = t.match(/^(?:play|search|watch|open youtube(?: and play| for)?) (.+)/))) {
      setWins((p) => (p.some((w) => w.kind === "video") ? p : [...p, { id: `w-video-${Date.now()}`, kind: "video", x: 0.28, y: 0.1, w: 0.44 }]));
      void searchVideos(m[1]); return;
    }
    if (/open (youtube|video)/.test(t)) { if (!winsRef.current.some((w) => w.kind === "video")) openWin("video"); return; }
    if (/(open|show) (memory|notes|memories)/.test(t)) { if (!winsRef.current.some((w) => w.kind === "memory")) openWin("memory"); return; }
    if (/(open|show) keyboard/.test(t)) { if (!winsRef.current.some((w) => w.kind === "keyboard")) openWin("keyboard"); return; }
    if (/(close|hide) (all|everything)/.test(t)) { setWins([]); return; }
    if (/(switch|flip) camera/.test(t)) { void flip(); return; }
    if (/(split|cardboard|vr) mode/.test(t)) { setStereo((s) => !s); return; }
    say(`Heard: “${raw.slice(0, 60)}”. Try “play lofi music” or “remember my locker code is on the desk”.`);
  }, [remember, searchVideos, openWin, flip, say]);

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

  const ctx = useMemo(() => ({
    memory, remember, setMemory, playing, setPlaying, videoHits, videoBusy, searchVideos, playUrlOrId, typeKey, closeWin, bringFront,
  }), [memory, remember, playing, videoHits, videoBusy, searchVideos, playUrlOrId, typeKey, closeWin, bringFront]);

  if (phase !== "live") {
    return (
      <main className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full space-y-5">
          <h1 className="text-2xl font-semibold tracking-tight">MIRADGE VR</h1>
          <p className="text-white/70 text-sm leading-relaxed">
            Your camera becomes the screen. Floating windows hover in front of you, and you control them with your hands — pinch your thumb and finger to tap, drag and scroll.
          </p>
          <ul className="text-sm text-white/60 space-y-1 list-disc pl-5">
            <li>Back or front camera, full screen, landscape.</li>
            <li>YouTube player, memory notes, floating keyboard, voice commands.</li>
            <li>Works with a cardboard headset in split mode. Camera and hands stay on your device.</li>
          </ul>
          {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
          <div className="grid grid-cols-2 gap-3">
            <button disabled={phase === "starting"} onClick={() => void enter("environment")} className="rounded-xl bg-white text-black py-3 font-medium disabled:opacity-60">Back camera</button>
            <button disabled={phase === "starting"} onClick={() => void enter("user")} className="rounded-xl border border-white/30 py-3 font-medium disabled:opacity-60">Front camera</button>
          </div>
          <p className="text-xs text-white/40">The browser will ask for camera permission. <Link to="/" className="underline">Back to MIRADGE</Link></p>
        </div>
      </main>
    );
  }

  const eyes = stereo ? 2 : 1;
  return (
    <div className="fixed inset-0 bg-black text-white select-none overflow-hidden" style={{ touchAction: "none" }}>
      <div className="absolute inset-0 flex">
        {Array.from({ length: eyes }).map((_, eye) => (
          <div key={eye} ref={eye === 0 ? sceneRef : undefined} className="relative h-full overflow-hidden" style={{ width: `${100 / eyes}%`, borderRight: eye === 0 && stereo ? "2px solid #000" : undefined }}>
            <video
              ref={(el) => { if (el) videosRef.current[eye] = el; }}
              autoPlay playsInline muted
              className="absolute inset-0 w-full h-full object-cover"
              style={{ transform: facing === "user" ? "scaleX(-1)" : undefined }}
            />
            <div className="absolute inset-0 bg-black/10" />
            {wins.map((w) => <WindowView key={w.id} w={w} ctx={ctx} mute={eye > 0} />)}
            <HandLayer hands={hands} />
            <Dock
              handsOn={handsOn} listening={listening} stereo={stereo}
              onOpen={openWin} onMic={toggleMic} onFlip={() => void flip()} onStereo={() => setStereo((s) => !s)}
              onHands={() => setHandsOn((h) => !h)} onExit={exit}
            />
            {toast && <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-4 py-1.5 text-xs">{toast}</div>}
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
  typeKey: (k: string) => void; closeWin: (id: string) => void; bringFront: (id: string) => void;
};

function HandLayer({ hands }: { hands: Hand[] }) {
  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 1 1" preserveAspectRatio="none">
      {hands.map((h) => (
        <g key={h.id} stroke="white" strokeOpacity="0.8" strokeWidth="0.003" fill="none" vectorEffect="non-scaling-stroke">
          {[[0,1,2,3,4],[0,5,6,7,8],[0,9,10,11,12],[0,13,14,15,16],[0,17,18,19,20]].map((chain, i) => (
            <polyline key={i} points={chain.map((k) => `${h.lm[k]?.x ?? 0},${h.lm[k]?.y ?? 0}`).join(" ")} />
          ))}
        </g>
      ))}
      {hands.map((h) => (
        <circle key={`c${h.id}`} cx={h.fx} cy={h.fy} r={h.pinch ? 0.008 : 0.014} fill={h.pinch ? "#7dd3fc" : "none"} stroke="#7dd3fc" strokeWidth="0.004" vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

function Dock(p: {
  handsOn: boolean; listening: boolean; stereo: boolean;
  onOpen: (k: Kind) => void; onMic: () => void; onFlip: () => void; onStereo: () => void; onHands: () => void; onExit: () => void;
}) {
  const b = "rounded-full bg-black/60 border border-white/20 px-3 py-1.5 text-xs backdrop-blur whitespace-nowrap";
  return (
    <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex flex-wrap justify-center gap-1.5 w-[96%]" data-win="dock">
      <button className={b} onClick={() => p.onOpen("video")}>YouTube</button>
      <button className={b} onClick={() => p.onOpen("memory")}>Memory</button>
      <button className={b} onClick={() => p.onOpen("keyboard")}>Keyboard</button>
      <button className={b + (p.listening ? " !bg-sky-500/70" : "")} onClick={p.onMic}>{p.listening ? "Mic on" : "Mic"}</button>
      <button className={b} onClick={p.onFlip}>Flip cam</button>
      <button className={b + (p.stereo ? " !bg-sky-500/70" : "")} onClick={p.onStereo}>Split</button>
      <button className={b + (p.handsOn ? "" : " opacity-60")} onClick={p.onHands}>Hands {p.handsOn ? "on" : "off"}</button>
      <button className={b} onClick={() => p.onOpen("help")}>Help</button>
      <button className={b} onClick={p.onExit}>Exit</button>
    </div>
  );
}

function WindowView({ w, ctx, mute }: { w: Win; ctx: Ctx; mute: boolean }) {
  return (
    <div
      data-win={w.id}
      className="absolute rounded-2xl bg-neutral-900/85 border border-white/15 shadow-2xl backdrop-blur-md overflow-hidden"
      style={{ left: `${w.x * 100}%`, top: `${w.y * 100}%`, width: `${w.w * 100}%`, transform: "perspective(900px) rotateX(2deg)" }}
    >
      <div data-grab className="flex items-center justify-between px-3 py-2 bg-white/10 cursor-grab">
        <span className="text-xs font-medium">{TITLES[w.kind]}</span>
        <span className="flex items-center gap-2">
          <span className="text-[10px] text-white/50">pinch here to move</span>
          <button className="text-xs rounded-full bg-white/15 px-2 py-0.5" onClick={() => ctx.closeWin(w.id)} aria-label="Close window">✕</button>
        </span>
      </div>
      <div className="p-2 text-sm">
        {w.kind === "video" && <VideoWin ctx={ctx} mute={mute} />}
        {w.kind === "memory" && <MemoryWin ctx={ctx} />}
        {w.kind === "keyboard" && <KeyboardWin ctx={ctx} />}
        {w.kind === "help" && <HelpWin />}
      </div>
    </div>
  );
}

function VideoWin({ ctx, mute }: { ctx: Ctx; mute: boolean }) {
  const [q, setQ] = useState("");
  const go = () => { if (!ctx.playUrlOrId(q)) void ctx.searchVideos(q); };
  return (
    <div className="space-y-2">
      <form onSubmit={(e) => { e.preventDefault(); go(); }} className="flex gap-1">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search or paste a YouTube link" className="flex-1 min-w-0 rounded-lg bg-black/50 border border-white/20 px-2 py-1.5 text-xs" />
        <button type="submit" className="rounded-lg bg-white text-black px-3 text-xs font-medium">Go</button>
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
      <div data-scroll className="max-h-40 overflow-y-auto space-y-1">
        {ctx.videoBusy && <p className="text-xs text-white/60">Searching…</p>}
        {ctx.videoHits.map((v) => (
          <button key={v.id} onClick={() => ctx.setPlaying(v.id)} className="block w-full text-left rounded-lg bg-white/10 px-2 py-1.5 text-xs">{v.title}</button>
        ))}
        {!ctx.videoBusy && !ctx.videoHits.length && !ctx.playing && <p className="text-xs text-white/50">Say “play lofi music” or type above. Some YouTube videos block embedding.</p>}
      </div>
    </div>
  );
}

function MemoryWin({ ctx }: { ctx: Ctx }) {
  const [t, setT] = useState("");
  return (
    <div className="space-y-2">
      <form onSubmit={(e) => { e.preventDefault(); ctx.remember(t); setT(""); }} className="flex gap-1">
        <input value={t} onChange={(e) => setT(e.target.value)} placeholder="Remember something…" className="flex-1 min-w-0 rounded-lg bg-black/50 border border-white/20 px-2 py-1.5 text-xs" />
        <button type="submit" className="rounded-lg bg-white text-black px-3 text-xs font-medium">Save</button>
      </form>
      <div data-scroll className="max-h-48 overflow-y-auto space-y-1">
        {ctx.memory.length === 0 && <p className="text-xs text-white/50">Nothing yet. Say “remember …”. Saved only on this device.</p>}
        {ctx.memory.map((m) => (
          <div key={m} className="flex items-start justify-between gap-2 rounded-lg bg-white/10 px-2 py-1.5 text-xs">
            <span>{m}</span>
            <button aria-label="Forget this" onClick={() => { const n = ctx.memory.filter((x) => x !== m); ctx.setMemory(n); saveMemory(n); }} className="text-white/60">✕</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function KeyboardWin({ ctx }: { ctx: Ctx }) {
  const k = "rounded-md bg-white/15 py-2 text-sm min-w-0 flex-1 active:bg-white/30";
  return (
    <div className="space-y-1" onMouseDown={(e) => e.preventDefault()}>
      {KEY_ROWS.map((row) => (
        <div key={row} className="flex gap-1">{row.split("").map((c) => <button key={c} className={k} onClick={() => ctx.typeKey(c)}>{c}</button>)}</div>
      ))}
      <div className="flex gap-1">
        {["1","2","3","4","5","6","7","8","9","0"].map((c) => <button key={c} className={k} onClick={() => ctx.typeKey(c)}>{c}</button>)}
      </div>
      <div className="flex gap-1">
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
    <ul className="space-y-1.5 text-xs text-white/80 list-disc pl-4">
      <li>Point with your index finger. Pinch thumb + finger to tap a button or text box.</li>
      <li>Pinch the window's top bar and move your hand to drag it. Pinch both hands on it to resize.</li>
      <li>Pinch inside a list and move up or down to scroll.</li>
      <li>Tap the Mic, then say: “play lofi music”, “remember my keys are in the bag”, “open memory”, “open keyboard”, “flip camera”.</li>
      <li>Turn on Split and put your phone in a cardboard headset.</li>
      <li>Not working? You can always tap the screen with your finger instead.</li>
    </ul>
  );
}
