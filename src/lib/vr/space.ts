import type { Mat } from "./orientation";
import type { EnvId } from "./env";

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

export type SceneId = EnvId;

/** Phones without WebGL use this flat 2D drawing, which only knows four looks; the other worlds borrow the nearest one. */
export const FALLBACK_LOOK: Record<SceneId, "space" | "sunset" | "ocean" | "city"> = {
  space: "space", moon: "space", campfire: "city", aurora: "space", sunset: "sunset", ocean: "ocean", city: "city", mountains: "ocean",
};

/** Procedural 360° scenes with a world-fixed horizon (a straight line on screen). */
export function drawScene(c: CanvasRenderingContext2D, W: number, H: number, scene: SceneId, rc: Mat, f: number, stars: { d: number[]; m: number }[]) {
  const id = FALLBACK_LOOK[scene];
  const cx = W / 2, cy = H / 2;
  const pal = {
    sunset: { top: "#1e1b4b", mid: "#c2410c", low: "#fbbf24", g1: "#2a1530", g2: "#0b0612" },
    ocean: { top: "#0369a1", mid: "#38bdf8", low: "#e0f2fe", g1: "#0e7490", g2: "#082f49" },
    city: { top: "#020617", mid: "#1e1b4b", low: "#4c1d95", g1: "#0f0f1a", g2: "#05050a" },
    space: { top: "#000", mid: "#000", low: "#000", g1: "#000", g2: "#000" },
  }[id];
  const R = Math.hypot(W, H) * 1.5;
  const k = rc[1][1];
  const skyUp = k >= 0;
  if (Math.abs(k) < 1e-3) {
    c.fillStyle = rc[1][2] * -f > 0 ? pal.mid : pal.g1; c.fillRect(0, 0, W, H);
  } else {
    const yAt = (x: number) => cy - (rc[1][2] * f - rc[1][0] * (x - cx)) / k;
    const y0 = yAt(0), y1 = yAt(W), ang = Math.atan2(y1 - y0, W);
    c.save(); c.translate(cx, (y0 + y1) / 2); c.rotate(ang); if (!skyUp) c.scale(1, -1);
    const sky = c.createLinearGradient(0, -R * 0.35, 0, 0);
    sky.addColorStop(0, pal.top); sky.addColorStop(0.6, pal.mid); sky.addColorStop(1, pal.low);
    c.fillStyle = sky; c.fillRect(-R, -R, R * 2, R);
    const gr = c.createLinearGradient(0, 0, 0, R * 0.3);
    gr.addColorStop(0, pal.g1); gr.addColorStop(1, pal.g2);
    c.fillStyle = gr; c.fillRect(-R, 0, R * 2, R);
    c.restore();
  }
  const nrm = (d: number[]) => { const l = Math.hypot(d[0], d[1], d[2]); return d.map((v) => v / l); };
  if (id === "city") {
    c.fillStyle = "#fff";
    for (const st of stars) { if (st.d[1] < 0.1) continue; const p = project(rc, st.d, f, cx, cy); if (p.visible) { c.globalAlpha = st.m * 0.8; c.fillRect(p.x, p.y, 1.5, 1.5); } }
    c.globalAlpha = 1;
    for (let i = 0; i < 90; i++) {
      const a = (i / 90) * Math.PI * 2, h = 0.05 + (((i * 7919) % 100) / 100) * 0.22, w = 0.04;
      const bl = project(rc, nrm([Math.cos(a - w), -0.02, Math.sin(a - w)]), f, cx, cy), br = project(rc, nrm([Math.cos(a + w), -0.02, Math.sin(a + w)]), f, cx, cy);
      const tl = project(rc, nrm([Math.cos(a - w), -0.02 + h, Math.sin(a - w)]), f, cx, cy), tr = project(rc, nrm([Math.cos(a + w), -0.02 + h, Math.sin(a + w)]), f, cx, cy);
      if (!bl.visible || !br.visible || !tl.visible || !tr.visible) continue;
      c.fillStyle = i % 3 ? "#0b0b16" : "#141428";
      c.beginPath(); c.moveTo(bl.x, bl.y); c.lineTo(tl.x, tl.y); c.lineTo(tr.x, tr.y); c.lineTo(br.x, br.y); c.closePath(); c.fill();
      c.fillStyle = "rgba(255,210,120,0.85)";
      for (let j = 1; j < 5; j++) if ((i * j) % 3) { const t = j / 5; c.fillRect(bl.x + (br.x - bl.x) * 0.3, bl.y + (tl.y - bl.y) * t, 3, 3); }
    }
  } else {
    const sun = project(rc, nrm(id === "sunset" ? [0.3, 0.04, -1] : [-0.3, 0.45, -1]), f, cx, cy);
    if (sun.visible) {
      const r = (f * 0.07) / -sun.z, g = c.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, r * 4);
      g.addColorStop(0, "#fff"); g.addColorStop(0.15, id === "sunset" ? "#fde68a" : "#fffbe6"); g.addColorStop(1, "rgba(255,160,60,0)");
      c.fillStyle = g; c.beginPath(); c.arc(sun.x, sun.y, r * 4, 0, 7); c.fill();
    }
  }
}
