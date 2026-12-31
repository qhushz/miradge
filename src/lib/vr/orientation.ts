// Pure orientation math for MIRADGE VR (no React, no DOM). World: x right, y up, camera looks down -z.
// Follows the same conventions as three.js DeviceOrientationControls.
export type Mat = number[][];
export type Q = [number, number, number, number];
export const DEG = Math.PI / 180;

export const matMul = (a: Mat, b: Mat): Mat => a.map((_, r) => b[0].map((__, c) => a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c]));
export const rotY = (t: number): Mat => [[Math.cos(t), 0, Math.sin(t)], [0, 1, 0], [-Math.sin(t), 0, Math.cos(t)]];
export const rotX = (t: number): Mat => [[1, 0, 0], [0, Math.cos(t), -Math.sin(t)], [0, Math.sin(t), Math.cos(t)]];
export const IDENT: Mat = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export function qMul(a: Q, b: Q): Q {
  return [
    a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
    a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
    a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
export function qFromDevice(alpha: number, beta: number, gamma: number, orient: number): Q {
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
export function qToMat([x, y, z, w]: Q): Mat {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}


/** Forward direction -> where you are looking, in degrees (yaw: right is positive, pitch: up is positive). */
export function lookFromMatrix(rc: Mat) {
  const f = [-rc[0][2], -rc[1][2], -rc[2][2]];
  return { yaw: Math.atan2(f[0], -f[2]) / DEG, pitch: Math.asin(Math.max(-1, Math.min(1, f[1]))) / DEG };
}

/** Sensor quaternion (device->earth) to W3C alpha/beta/gamma in degrees. */
export function anglesFromQuaternion(q: number[]) {
  const m = qToMat([q[0], q[1], q[2], q[3]]);
  let alpha: number, beta: number, gamma: number;
  if (m[2][2] > 0) { alpha = Math.atan2(-m[0][1], m[1][1]); beta = Math.asin(m[2][1]); gamma = Math.atan2(-m[2][0], m[2][2]); }
  else { alpha = Math.atan2(m[0][1], -m[1][1]); beta = -Math.asin(m[2][1]); beta += beta >= 0 ? -Math.PI : Math.PI; gamma = Math.atan2(m[2][0], -m[2][2]); }
  return { alpha: alpha / DEG, beta: beta / DEG, gamma: gamma / DEG };
}

/** Where a point of the screen points to in the room. fx/fy are 0..1 across the view. */
export function rayFromScreen(rc: Mat, fx: number, fy: number, w: number, h: number, k: number, perspective: number) {
  const v = [((fx - 0.5) * w) / k, -((fy - 0.5) * h) / k, -perspective];
  const d = [0, 1, 2].map((r) => rc[r][0] * v[0] + rc[r][1] * v[1] + rc[r][2] * v[2]);
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  return { az: Math.atan2(d[0], -d[2]) / DEG, el: Math.asin(d[1] / len) / DEG };
}

/** CSS matrix3d() that turns the whole room opposite to the camera's turn. */
export function cssViewMatrix(rc: Mat) {
  const s = [1, -1, 1];
  const col = (c: number) => [0, 1, 2].map((r) => rc[c][r] * s[r] * s[c]);
  const c0 = col(0), c1 = col(1), c2 = col(2);
  return `matrix3d(${c0[0]},${c0[1]},${c0[2]},0,${c1[0]},${c1[1]},${c1[2]},0,${c2[0]},${c2[1]},${c2[2]},0,0,0,0,1)`;
}
