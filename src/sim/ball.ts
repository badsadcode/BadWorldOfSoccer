import { BALL, PITCH } from './constants';
import type { V3 } from './vec';
import type { Player } from './player';

/**
 * The ball. Free flight, bounces, rolling and curl are pure physics (step). Who owns it is decided
 * by the match: while `owner` is set the ball is glued to that player's feet (or hands) and the
 * physics is skipped.
 */
export class Ball {
  pos: V3 = { x: 0, y: 0, z: 0 };
  vel: V3 = { x: 0, y: 0, z: 0 };
  /** sideways acceleration in m/s², + bends the flight to the left (counter-clockwise) */
  spin = 0;

  owner: Player | null = null;
  /** the owner is a keeper holding it in their hands: nobody can tackle it away */
  held = false;
  /** the last player to touch it: decides throw-ins, corners and goal kicks */
  lastTouch: Player | null = null;
  /** who the last pass was meant for (the human team's control switches to them) */
  passTarget: Player | null = null;
  /** seconds of aftertouch left for the last kick (human kicks only) */
  aftertouch = 0;
  /** horizontal direction the ball was kicked in, the reference for aftertouch */
  kickDir = { x: 1, y: 0 };
  /** end of the pitch whose net the ball is in (0 = not in a net) */
  inNet: -1 | 0 | 1 = 0;
  /** seconds since the last kick (reaction time: nobody traps a ball that just left a boot) */
  sinceKick = 99;
  /** counts post/crossbar hits; the match turns changes into "post!" events */
  frameHits = 0;

  get airborne(): boolean { return this.pos.z > 1e-3 || this.vel.z > 0; }
  get speed(): number { return Math.hypot(this.vel.x, this.vel.y, this.vel.z); }
  get groundSpeed(): number { return Math.hypot(this.vel.x, this.vel.y); }

  place(x: number, y: number, z = 0): void {
    this.pos = { x, y, z };
    this.vel = { x: 0, y: 0, z: 0 };
    this.spin = 0;
    this.aftertouch = 0;
    this.inNet = 0;
  }

  /** One physics step of a free ball (no owner). */
  step(dt: number): void {
    stepBallPhysics(this.pos, this.vel, this, dt);
    collideGoalFrames(this, dt);
  }

  /**
   * Where the free ball will be over the next `steps` steps of `dt`, ignoring players and the goal
   * frame. Used by the AI to work out where to run to meet it.
   */
  predict(steps: number, dt: number): V3[] {
    const pos = { ...this.pos };
    const vel = { ...this.vel };
    const s = { spin: this.spin };
    const out: V3[] = [];
    for (let i = 0; i < steps; i++) {
      stepBallPhysics(pos, vel, s, dt);
      out.push({ ...pos });
    }
    return out;
  }
}

function stepBallPhysics(p: V3, v: V3, s: { spin: number }, dt: number): void {
  const hs = Math.hypot(v.x, v.y);
  const flying = p.z > 1e-3 || v.z > 0;

  if (flying) {
    v.z -= BALL.gravity * dt;
    const sp = Math.hypot(v.x, v.y, v.z);
    const k = Math.max(0, 1 - BALL.airDrag * sp * dt);
    v.x *= k; v.y *= k; v.z *= k;
    s.spin *= Math.exp(-BALL.spinDecayAir * dt);
  } else {
    if (hs > 0) {
      const ns = Math.max(0, hs - (BALL.rollDecel + BALL.rollDrag * hs) * dt);
      v.x *= ns / hs; v.y *= ns / hs;
    }
    s.spin *= Math.exp(-BALL.spinDecayGround * dt);
  }

  // curl: push sideways, perpendicular to the direction of travel
  if (hs > 1 && s.spin !== 0) {
    const ax = (-v.y / hs) * s.spin * dt;
    const ay = (v.x / hs) * s.spin * dt;
    v.x += ax; v.y += ay;
    // keep the speed: curl turns the ball, it doesn't push it faster
    const nh = Math.hypot(v.x, v.y);
    v.x *= hs / nh; v.y *= hs / nh;
  }

  p.x += v.x * dt;
  p.y += v.y * dt;
  p.z += v.z * dt;

  if (p.z < 0) {
    p.z = 0;
    if (v.z < -BALL.settleSpeed) {
      v.z = -v.z * BALL.bounce;
      v.x *= BALL.bounceFriction;
      v.y *= BALL.bounceFriction;
      s.spin *= 0.5;
    } else {
      v.z = 0;
    }
  }
}

/** Posts, crossbars and the inside of the nets, at both ends. */
function collideGoalFrames(b: Ball, dt: number): void {
  const L = PITCH.halfLength;
  const gw = PITCH.goalHalfWidth;
  const H = PITCH.goalHeight;
  const R = BALL.radius;
  const hit = R + PITCH.postRadius;
  const p = b.pos;
  const v = b.vel;

  for (const end of [-1, 1] as const) {
    const gx = end * L;
    if (Math.abs(p.x - gx) > 1.0 && b.inNet !== end) continue;

    // posts: vertical cylinders
    if (p.z < H + hit) {
      for (const py of [-gw, gw]) {
        const dx = p.x - gx, dy = p.y - py;
        const d = Math.hypot(dx, dy);
        if (d < hit && d > 1e-6) {
          const nx = dx / d, ny = dy / d;
          const vn = v.x * nx + v.y * ny;
          if (vn < 0) {
            v.x -= (1 + BALL.postRestitution) * vn * nx;
            v.y -= (1 + BALL.postRestitution) * vn * ny;
            b.frameHits++;
          }
          p.x = gx + nx * hit; p.y = py + ny * hit;
        }
      }
    }

    // crossbar: horizontal cylinder along y
    if (Math.abs(p.y) < gw) {
      const dx = p.x - gx, dz = p.z - H;
      const d = Math.hypot(dx, dz);
      if (d < hit && d > 1e-6) {
        const nx = dx / d, nz = dz / d;
        const vn = v.x * nx + v.z * nz;
        if (vn < 0) {
          v.x -= (1 + BALL.postRestitution) * vn * nx;
          v.z -= (1 + BALL.postRestitution) * vn * nz;
          b.frameHits++;
        }
        p.x = gx + nx * hit; p.z = H + nz * hit;
      }
    }

    // inside the net: soft walls that soak up the ball's speed
    if (b.inNet === end) {
      const back = gx + end * (PITCH.goalDepth - R);
      const damp = Math.exp(-6 * dt);
      if (end * (p.x - back) > 0) { p.x = back; v.x *= -0.2; v.y *= damp; v.z *= damp; }
      if (Math.abs(p.y) > gw - R) { p.y = Math.sign(p.y) * (gw - R); v.y *= -0.2; v.x *= damp; }
      if (p.z > H - R) { p.z = H - R; v.z *= -0.2; }
    }
  }
}

/**
 * How far a ball rolling at v0 travels before it slows to vEnd, from dv/dt = -(a + b·v).
 * Closed form, so passes can be weighted exactly.
 */
export function rollDistance(v0: number, vEnd: number): number {
  const a = BALL.rollDecel, b = BALL.rollDrag;
  if (v0 <= vEnd) return 0;
  const c = a / b;
  const t = Math.log((v0 + c) / (vEnd + c)) / b;
  return (v0 - vEnd) / b - c * t;
}

/** The rolling speed needed for a ball to arrive `distance` metres away still moving at vEnd. */
export function rollSpeedFor(distance: number, vEnd: number): number {
  let lo = vEnd, hi = 60;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (rollDistance(mid, vEnd) < distance) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** How far (horizontally) a ball launched from the ground at (vh, vz) flies before its first bounce. */
export function flightDistance(vh: number, vz: number, dt = 1 / 60): number {
  const pos = { x: 0, y: 0, z: 0.01 };
  const vel = { x: vh, y: 0, z: vz };
  const s = { spin: 0 };
  for (let i = 0; i < 1200; i++) {
    stepBallPhysics(pos, vel, s, dt);
    if (pos.z <= 0) break;
  }
  return pos.x;
}
