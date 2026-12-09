/**
 * Tiny 2D/3D vector helpers on plain objects.
 *
 * Coordinate system of the whole simulation (metres, seconds):
 *   x: along the pitch, from one goal to the other (centre spot = 0, goals at ±PITCH.halfLength)
 *   y: across the pitch (touchlines at ±PITCH.halfWidth)
 *   z: up
 * The renderer maps these onto its own axes; nothing in src/sim knows about three.js.
 */
export interface V2 { x: number; y: number }
export interface V3 { x: number; y: number; z: number }

export const v2 = (x = 0, y = 0): V2 => ({ x, y });
export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });

export const add = (a: V2, b: V2): V2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: V2, s: number): V2 => ({ x: a.x * s, y: a.y * s });
export const dot = (a: V2, b: V2): number => a.x * b.x + a.y * b.y;
/** z of the 3D cross product: > 0 when b is to the left of a (counter-clockwise) */
export const cross = (a: V2, b: V2): number => a.x * b.y - a.y * b.x;
export const len = (a: V2): number => Math.hypot(a.x, a.y);
export const dist = (a: V2, b: V2): number => Math.hypot(a.x - b.x, a.y - b.y);
/** a turned 90° counter-clockwise */
export const perp = (a: V2): V2 => ({ x: -a.y, y: a.x });
export const lerp2 = (a: V2, b: V2, t: number): V2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const fromAngle = (a: number): V2 => ({ x: Math.cos(a), y: Math.sin(a) });
export const angleOf = (a: V2): number => Math.atan2(a.y, a.x);

export function norm(a: V2): V2 {
  const l = Math.hypot(a.x, a.y);
  return l > 1e-9 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
}

export function clampLen(a: V2, max: number): V2 {
  const l = Math.hypot(a.x, a.y);
  return l > max ? { x: (a.x / l) * max, y: (a.y / l) * max } : a;
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** shortest signed difference b - a between two angles, in (-π, π] */
export function angleDiff(a: number, b: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}
