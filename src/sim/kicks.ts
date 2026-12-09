import { BALL, KICK, PITCH } from './constants';
import { flightDistance, rollSpeedFor } from './ball';
import type { Player } from './player';
import type { Rng } from './rng';
import { clamp, dist, dot, len, norm, sub, type V2, type V3 } from './vec';

/**
 * Pure kick maths: given where the ball should go, the launch velocity. Nothing here changes the
 * match; the match calls these and then kicks the ball with the result.
 */

/** A ground pass that reaches `to` still rolling at `arrive` m/s. */
export function groundPass(from: V2, to: V2, arrive: number = KICK.passArrive, max: number = KICK.passMax): V3 {
  const d = dist(from, to);
  const speed = Math.min(max, rollSpeedFor(d, arrive));
  const dir = norm(sub(to, from));
  return { x: dir.x * speed, y: dir.y * speed, z: 0 };
}

/**
 * A ball through the air that lands at `to`. Longer balls fly longer and higher. The launch speed
 * is solved against the real ball physics (drag included), so it lands where it's meant to.
 */
export function loftedPass(from: V2, to: V2, hang = 1): V3 {
  const d = Math.max(1, dist(from, to));
  const T = (0.7 + d / 30) * hang;
  const vz = 0.5 * BALL.gravity * T;
  let lo = 0, hi = 60;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (flightDistance(mid, vz) < d) lo = mid; else hi = mid;
  }
  const vh = (lo + hi) / 2;
  const dir = norm(sub(to, from));
  return { x: dir.x * vh, y: dir.y * vh, z: vz };
}

/** A throw-in: hands, so slower and loopier than a kick. */
export function throwBall(from: V2, to: V2): V3 {
  const d = Math.max(1, dist(from, to));
  const T = 0.5 + d / 18;
  const vh = Math.min(KICK.throwMax, d / T * 1.1);
  const dir = norm(sub(to, from));
  return { x: dir.x * vh, y: dir.y * vh, z: 2.2 + d * 0.06 };
}

/** A shot at a point on the goal line (y) at height z, at roughly `speed` m/s. */
export function shotAt(from: V2, target: V3, speed: number): V3 {
  const d = Math.max(1, dist(from, target));
  const k = BALL.airDrag;
  const T = (Math.exp(k * d) - 1) / (k * speed);
  const vz = (target.z + 0.5 * BALL.gravity * T * T) / T;
  const dir = norm(sub(target, from));
  return { x: dir.x * speed, y: dir.y * speed, z: vz };
}

/** Turn a velocity's horizontal direction by `angle` radians (kicking error). */
export function rotateKick(v: V3, angle: number): V3 {
  const c = Math.cos(angle), s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c, z: v.z };
}

/**
 * The teammate a human pass in direction `aim` goes to: the best one inside a cone around the
 * aim, nearer ones preferred. null when nobody is there (the pass goes into space).
 */
export function choosePassTarget(p: Player, aim: V2, minCos = 0.72): Player | null {
  let best: Player | null = null;
  let bestScore = -Infinity;
  for (const q of p.team.players) {
    if (q === p) continue;
    const to = sub(q.pos, p.pos);
    const d = len(to);
    if (d < 2.5 || d > 50) continue;
    const c = dot(to, aim) / d;
    if (c < minCos) continue;
    const score = c * 3 - d / 25;
    if (score > bestScore) { bestScore = score; best = q; }
  }
  return best;
}

/** Where to aim a pass to a running teammate: a little ahead of them. */
export function leadPoint(from: V2, q: Player): V2 {
  const d = dist(from, q.pos);
  const t = clamp(d / 17, 0, 1.3);
  return { x: q.pos.x + q.vel.x * t, y: q.pos.y + q.vel.y * t };
}

/** Distance from point c to the segment a–b, and how far along it (0..1) the nearest point is. */
export function segmentDistance(a: V2, b: V2, c: V2): { d: number; t: number } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? clamp(dot(sub(c, a), ab) / l2, 0, 1) : 0;
  return { d: dist(c, { x: a.x + ab.x * t, y: a.y + ab.y * t }), t };
}

/** Is a ground pass from a to b likely to be cut out by one of `opponents`? */
export function laneBlocked(a: V2, b: V2, opponents: readonly Player[], margin = 1.6): boolean {
  for (const o of opponents) {
    const s = segmentDistance(a, b, o.pos);
    if (s.t > 0.08 && s.t < 0.95 && s.d < margin) return true;
  }
  return false;
}

/** The goal a player's team attacks, as a point on its goal line. */
export function attackGoal(p: Player): V2 {
  return { x: p.team.attackDir * PITCH.halfLength, y: 0 };
}

/** Random kicking error in radians: worse players and harder kicks miss more. */
export function kickError(rng: Rng, skill: number, power = 0.5): number {
  return rng.gauss(0.012 + 0.05 * (1 - skill) * (0.6 + power));
}
