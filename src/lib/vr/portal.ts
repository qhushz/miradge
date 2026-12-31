// Geometry for the "portal window": turn a finger-drawn loop into four clean corners.
export type Pt = { x: number; y: number };

/** Corners in order top-left, top-right, bottom-right, bottom-left, or null if the drawing is too small/odd. */
export function fitQuad(path: Pt[]): Pt[] | null {
  if (path.length < 10) return null;
  const by = (f: (p: Pt) => number, max: boolean) => path.reduce((a, p) => ((max ? f(p) > f(a) : f(p) < f(a)) ? p : a), path[0]);
  const tl = by((p) => p.x + p.y, false), br = by((p) => p.x + p.y, true);
  const tr = by((p) => p.x - p.y, true), bl = by((p) => p.x - p.y, false);
  const q = [tl, tr, br, bl];
  let area = 0;
  for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; area += a.x * b.y - b.x * a.y; }
  return Math.abs(area) / 2 > 0.02 ? q.map((p) => ({ x: p.x, y: p.y })) : null;
}

/** Ignore sudden jumps of a tracked fingertip (a lost or swapped hand). */
export function acceptTip(prev: Pt | null, next: Pt, maxJump = 0.15): boolean {
  return !prev || Math.hypot(next.x - prev.x, next.y - prev.y) <= maxJump;
}
