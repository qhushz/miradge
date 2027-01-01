// Gyro smoothing for MIRADGE VR (pure math, no DOM).
// Phone sensors report the turn of your head in small jumpy steps (0.1 degree steps, uneven timing).
// Applied raw, windows pinned in the room buzz against the camera picture. This filter is firm while you hold
// still (noise is swallowed) and nearly instant while you turn (no floaty lag).
import type { Q } from "./orientation";

export type SmoothParams = {
  restRate: number; // how fast to follow the sensor when it is almost still (per second, low = firm)
  moveRate: number; // how fast to follow when you are clearly turning (per second, high = snappy)
  restDeg: number; // gaps smaller than this are treated as sensor noise
  moveDeg: number; // gaps bigger than this are treated as a real turn
};
export const DEFAULT_SMOOTH: SmoothParams = { restRate: 6, moveRate: 35, restDeg: 0.25, moveDeg: 1.5 };

const dot = (a: Q, b: Q) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** q and -q are the same rotation; pick the one on the same side as ref so blending never goes the long way round. */
export function sameHemisphere(ref: Q, q: Q): Q {
  return dot(ref, q) < 0 ? [-q[0], -q[1], -q[2], -q[3]] : q;
}

/** Angle in degrees between two unit quaternions. */
export function angleBetween(a: Q, b: Q): number {
  return (2 * Math.acos(Math.min(1, Math.abs(dot(a, b)))) * 180) / Math.PI;
}

export function slerpQ(a: Q, b: Q, t: number): Q {
  const bb = sameHemisphere(a, b);
  const d = Math.min(1, dot(a, bb));
  let wa: number, wb: number;
  if (d > 0.9995) { wa = 1 - t; wb = t; } // nearly equal: plain blend is exact enough
  else {
    const th = Math.acos(d), s = Math.sin(th);
    wa = Math.sin((1 - t) * th) / s; wb = Math.sin(t * th) / s;
  }
  const n: Q = [wa * a[0] + wb * bb[0], wa * a[1] + wb * bb[1], wa * a[2] + wb * bb[2], wa * a[3] + wb * bb[3]];
  const l = Math.hypot(n[0], n[1], n[2], n[3]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l, n[3] / l];
}

/** One frame of smoothing: move `cur` toward the latest sensor reading `target`. dtSec is the time since the last frame. */
export function stepOrientation(cur: Q, target: Q, dtSec: number, p: SmoothParams = DEFAULT_SMOOTH): Q {
  const gap = angleBetween(cur, target);
  const x = clamp01((gap - p.restDeg) / (p.moveDeg - p.restDeg));
  const blend = x * x * (3 - 2 * x); // smooth ramp between "noise" and "real turn"
  const rate = p.restRate + (p.moveRate - p.restRate) * blend;
  const alpha = 1 - Math.exp(-rate * Math.min(Math.max(dtSec, 0), 0.1));
  return slerpQ(cur, target, alpha);
}
