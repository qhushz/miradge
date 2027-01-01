import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Ctx, Kind } from "@/lib/vr/types";

// ---------- App hub: built-in apps and games that work inside VR (hand pinch / gaze / tap) ----------
export function AppsWin({ ctx }: { ctx: Ctx }) {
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

export function MapsWin() {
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
export function Game2048() {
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
export function TttGame() {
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

export function PairsGame() {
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


// ---------- Home: round app icons floating in the room (our own glyphs; outside sites open in a new tab) ----------
// ---------- App Store: catalog of in-VR apps and website shortcuts; "Add" pins an icon to Home ----------
type StoreApp = { id: string; name: string; glyph: string; color: string; about: string; cat: "Games" | "Tools" | "Sites"; kind?: Kind; url?: string };
export const CATALOG: StoreApp[] = [
  { id: "g2048", name: "2048", glyph: "2", color: "#ca8a04", about: "Slide and merge tiles.", cat: "Games", kind: "g2048" },
  { id: "ttt", name: "Tic-Tac-Toe", glyph: "X", color: "#7c3aed", about: "Beat the computer.", cat: "Games", kind: "ttt" },
  { id: "pairs", name: "Match pairs", glyph: "?", color: "#db2777", about: "Memory card game.", cat: "Games", kind: "pairs" },
  { id: "maps", name: "Maps", glyph: "⌖", color: "#16a34a", about: "Search and explore places.", cat: "Tools", kind: "maps" },
  { id: "memory", name: "Memory", glyph: "✎", color: "#ca8a04", about: "Notes MIRADGE remembers.", cat: "Tools", kind: "memory" },
  { id: "keyboard", name: "Keyboard", glyph: "⌨", color: "#475569", about: "Floating on-screen keyboard.", cat: "Tools", kind: "keyboard" },
  { id: "spotify", name: "Spotify", glyph: "S", color: "#15803d", about: "Opens in a new tab.", cat: "Sites", url: "https://open.spotify.com" },
  { id: "wiki", name: "Wikipedia", glyph: "W", color: "#334155", about: "Opens in a new tab.", cat: "Sites", url: "https://www.wikipedia.org" },
  { id: "news", name: "Google News", glyph: "N", color: "#2563eb", about: "Opens in a new tab.", cat: "Sites", url: "https://news.google.com" },
  { id: "drive", name: "Drive", glyph: "D", color: "#0891b2", about: "Opens in a new tab.", cat: "Sites", url: "https://drive.google.com" },
];
const KEY = "miradge.vr.apps.v1";
function readIds(): string[] { try { const v = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } }
function installed(): StoreApp[] { const ids = readIds(); return CATALOG.filter((c) => ids.includes(c.id)); }

export function StoreWin({ ctx }: { ctx: Ctx }) {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => setIds(readIds()), []);
  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    setIds(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
  };
  return (
    <div className="space-y-3">
      {(["Games", "Tools", "Sites"] as const).map((cat) => (
        <div key={cat} className="space-y-1.5">
          <p className="text-xs text-white/50">{cat}</p>
          {CATALOG.filter((c) => c.cat === cat).map((c) => (
            <div key={c.id} className="flex items-center gap-3 rounded-xl bg-white/10 p-2">
              <span className="h-10 w-10 shrink-0 rounded-full flex items-center justify-center font-semibold" style={{ background: c.color }}>{c.glyph}</span>
              <span className="flex-1 min-w-0"><span className="block text-sm">{c.name}</span><span className="block text-[11px] text-white/50">{c.about}</span></span>
              {c.kind && <button className="rounded-lg bg-white/15 px-2.5 py-1.5 text-xs" onClick={() => ctx.openApp(c.kind!)}>Open</button>}
              <button className={"rounded-lg px-2.5 py-1.5 text-xs " + (ids.includes(c.id) ? "bg-white/15" : "bg-blue-600")} onClick={() => toggle(c.id)}>{ids.includes(c.id) ? "Remove" : "Add"}</button>
            </div>
          ))}
        </div>
      ))}
      <p className="text-[11px] text-white/45">Added apps appear on Home. Saved only on this device.</p>
    </div>
  );
}

export function HomeWin({ ctx }: { ctx: Ctx }) {
  const [, bump] = useState(0);
  useEffect(() => { const t = setInterval(() => bump((n) => n + 1), 1500); return () => clearInterval(t); }, []);
  const ico = "h-14 w-14 rounded-full flex items-center justify-center text-xl font-semibold shadow-lg";
  const inner = (label: string, glyph: string, color: string, run: () => void) => (
    <button key={label} onClick={run} className="flex flex-col items-center gap-1 text-xs">
      <span className={ico} style={{ background: color }}>{glyph}</span>{label}
    </button>
  );
  const outer = (label: string, glyph: string, color: string, url: string) => (
    <a key={label} href={url} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-1 text-xs">
      <span className={ico} style={{ background: color }}>{glyph}</span>{label} ↗
    </a>
  );
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-5 gap-3">
        {inner("YouTube", "▶", "#dc2626", () => ctx.openApp("video"))}
        {inner("Maps", "⌖", "#16a34a", () => ctx.openApp("maps"))}
        {inner("Games", "◆", "#7c3aed", () => ctx.openApp("apps"))}
        {inner("Memory", "✎", "#ca8a04", () => ctx.openApp("memory"))}
        {inner("Space", "✦", "#1d4ed8", () => ctx.toggleSpace())}
      </div>
      <div className="grid grid-cols-5 gap-3">
        {outer("ChatGPT", "C", "#0f766e", "https://chatgpt.com")}
        {outer("WhatsApp", "W", "#15803d", "https://web.whatsapp.com")}
        {outer("Instagram", "I", "#be185d", "https://www.instagram.com")}
        {outer("Gmail", "M", "#b91c1c", "https://mail.google.com")}
        {outer("Google", "G", "#2563eb", "https://www.google.com")}
      </div>
      {installed().length > 0 && (
        <div className="grid grid-cols-5 gap-3">
          {installed().map((x) => x.kind ? inner(x.name, x.glyph, x.color, () => ctx.openApp(x.kind!)) : outer(x.name, x.glyph, x.color, x.url!))}
        </div>
      )}
      <p className="text-[11px] text-white/45">Inner icons run inside VR. Icons with ↗ open the site in a new tab.</p>
    </div>
  );
}

export function ControlsWin({ ctx }: { ctx: Ctx }) {
  const row = "flex items-center gap-3 text-sm";
  return (
    <div className="space-y-3">
      <label className={row}><span className="w-24">Camera dim</span>
        <input type="range" min={0} max={80} value={Math.round(ctx.dim * 100)} onChange={(e) => ctx.setDim(Number(e.target.value) / 100)} className="flex-1" /></label>
      <label className={row}><span className="w-24">Size</span>
        <input type="range" min={70} max={160} value={Math.round(ctx.size * 100)} onChange={(e) => ctx.setSize(Number(e.target.value) / 100)} className="flex-1" /></label>
      <label className={row}><span className="w-24">Glass</span>
        <input type="range" min={40} max={100} value={Math.round(ctx.glass * 100)} onChange={(e) => ctx.setGlass(Number(e.target.value) / 100)} className="flex-1" /></label>
      <label className={row}><span className="w-24">Frosted blur</span>
        <input type="checkbox" checked={ctx.frost} onChange={(e) => ctx.setFrost(e.target.checked)} className="h-5 w-5" />
        <span className="text-[11px] text-white/50">prettier; may lag on weaker phones</span></label>
      <div className="grid grid-cols-4 gap-2">
        {(["space", "sunset", "ocean", "city"] as const).map((id) => (
          <button key={id} onClick={() => ctx.setScene(id)} className={"rounded-lg px-2 py-2 text-xs capitalize " + (ctx.spaceOn && ctx.scene === id ? "bg-blue-600" : "bg-white/15")}>{id}</button>
        ))}
      </div>
      {ctx.spaceOn && <button onClick={ctx.toggleSpace} className="rounded-lg bg-white/15 px-3 py-2 text-sm w-full">Back to camera</button>}
    </div>
  );
}
