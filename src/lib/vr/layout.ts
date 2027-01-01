// Window layout for MIRADGE VR (pure math, no DOM).
// Windows sit on a ring around you. A window's width on the ring is its pixel width divided by the perspective
// distance, so layout works in degrees. New windows open right in front of you and gently push neighbours aside,
// so two windows never sit on top of each other.
export const PERSPECTIVE = 1000;
const RAD2DEG = 180 / Math.PI;

export type Placed = { id: string; kind?: string; az: number; el: number; w: number };

/** Shortest signed difference in degrees, -180..180. */
export const wrap = (d: number): number => ((((d + 180) % 360) + 360) % 360) - 180;

/** Angular room a window needs on the ring, gap included (degrees). */
export const spanOf = (w: number): number => (w / PERSPECTIVE) * RAD2DEG * 1.12 + 5;

/** Windows this close in height share a row and must not overlap sideways. */
export const sameRow = (a: { el: number }, b: { el: number }): boolean => Math.abs(a.el - b.el) < 22;

/**
 * Put `nw` on the ring at its own az/el and push overlapping windows of the same row away from it, sideways,
 * keeping their order. Windows that already have enough room stay exactly where they are.
 */
export function placeNew<T extends Placed>(list: T[], nw: T): T[] {
  const others = list.filter((o) => o.id !== nw.id);
  const row = others.filter((o) => sameRow(o, nw)).map((o) => ({ o, d: wrap(o.az - nw.az) }));
  const moved = new Map<string, number>();
  const right = row.filter((r) => r.d >= 0).sort((a, b) => a.d - b.d);
  const left = row.filter((r) => r.d < 0).sort((a, b) => b.d - a.d);
  let edge = spanOf(nw.w) / 2;
  for (const r of right) {
    const half = spanOf(r.o.w) / 2;
    const d = Math.max(r.d, edge + half);
    moved.set(r.o.id, nw.az + d);
    edge = d + half;
  }
  edge = spanOf(nw.w) / 2;
  for (const r of left) {
    const half = spanOf(r.o.w) / 2;
    const d = Math.max(-r.d, edge + half);
    moved.set(r.o.id, nw.az - d);
    edge = d + half;
  }
  return [...others.map((o) => (moved.has(o.id) ? { ...o, az: moved.get(o.id)! } : o)), nw];
}

/** True if any two windows in the same row overlap on the ring. */
export function anyOverlap(list: Placed[]): boolean {
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (!sameRow(a, b)) continue;
      if (Math.abs(wrap(a.az - b.az)) < (spanOf(a.w) + spanOf(b.w)) / 2 - 0.01) return true;
    }
  }
  return false;
}

/**
 * Tidy everything: one neat row in front of you (ordered left to right as they are now); if the row would be
 * longer than a full turn it continues on a second row above. The keyboard always goes low, in front of you.
 */
export function arrangeAll<T extends Placed>(list: T[], yaw: number, pitch: number): T[] {
  const keyboard = list.filter((w) => w.kind === "keyboard");
  const rest = list.filter((w) => w.kind !== "keyboard").sort((a, b) => wrap(a.az - yaw) - wrap(b.az - yaw));
  const rows: T[][] = [[]];
  let used = 0;
  for (const w of rest) {
    if (used + spanOf(w.w) > 300 && rows[rows.length - 1].length) { rows.push([]); used = 0; }
    rows[rows.length - 1].push(w);
    used += spanOf(w.w);
  }
  const out = new Map<string, T>();
  const rowEl = (i: number) => pitch + 2 + (i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 26);
  rows.forEach((row, ri) => {
    const total = row.reduce((s, w) => s + spanOf(w.w), 0);
    let x = yaw - total / 2;
    for (const w of row) {
      out.set(w.id, { ...w, az: x + spanOf(w.w) / 2, el: Math.max(-60, Math.min(60, rowEl(ri))) });
      x += spanOf(w.w);
    }
  });
  for (const w of keyboard) out.set(w.id, { ...w, az: yaw, el: Math.max(-60, pitch - 26) });
  return list.map((w) => out.get(w.id) ?? w);
}

/** The window nearest to where you are looking (for the window bar highlight). */
export function nearest<T extends Placed>(list: T[], yaw: number, pitch: number): T | null {
  let best: T | null = null, bd = Infinity;
  for (const w of list) {
    const d = Math.hypot(wrap(w.az - yaw), w.el - pitch);
    if (d < bd) { bd = d; best = w; }
  }
  return best;
}
