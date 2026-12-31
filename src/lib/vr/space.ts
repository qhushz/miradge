import type { Mat } from "./orientation";

/** Project a world direction onto the screen for a camera with rotation rc and focal length f (px). */
export function project(rc: Mat, dir: number[], f: number, cx: number, cy: number) {
  const v = [0, 1, 2].map((i) => rc[0][i] * dir[0] + rc[1][i] * dir[1] + rc[2][i] * dir[2]);
  if (v[2] >= -1e-4) return { visible: false, x: 0, y: 0, z: v[2] };
  return { visible: true, x: cx + (f * v[0]) / -v[2], y: cy - (f * v[1]) / -v[2], z: v[2] };
}

/** Deterministic star field of unit vectors. */
export function makeStars(n: number, seed = 7): { d: number[]; m: number }[] {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  return Array.from({ length: n }, () => {
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
    return { d: [r * Math.cos(a), u, r * Math.sin(a)], m: 0.3 + rnd() * 0.7 };
  });
}
