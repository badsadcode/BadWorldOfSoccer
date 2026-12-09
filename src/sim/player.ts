import { PLAYER } from './constants';
import { angleDiff, clamp, fromAngle, type V2 } from './vec';
import type { Team } from './team';

export type Role = 'GK' | 'DF' | 'MF' | 'FW';

/**
 * What a player is doing with their body. The renderer picks animations from this; the future
 * BadCharacters football clips map onto these states (see docs/ANIMATIONS.md).
 */
export type PlayerState =
  | 'run'        // normal: idle, jog, run (speed tells which)
  | 'slide'      // slide tackle
  | 'down'       // on the ground: after a slide, or knocked over
  | 'dive'       // keeper dive
  | 'celebrate'; // after a goal

/** 0..1 abilities. 0.5 is an average professional, 1 a legend, 0 a pub team's left back. */
export interface Skills {
  pace: number;
  shooting: number;
  passing: number;
  tackling: number;
  keeping: number;
}

export class Player {
  pos: V2;
  vel: V2 = { x: 0, y: 0 };
  /** facing angle (radians, 0 = +x) */
  facing = 0;
  /** desired velocity as a fraction of top speed (length ≤ 1), set by the human or the AI each step */
  wish: V2 = { x: 0, y: 0 };

  state: PlayerState = 'run';
  stateTime = 0;
  /** can't touch the ball until this runs out */
  noTouch = 0;
  /** can't be tackled until this runs out */
  protect = 0;
  /** last kick kind, for the renderer's kick animations ('' when none recently) */
  lastKick: '' | 'pass' | 'shot' | 'lob' | 'header' | 'throw' = '';
  lastKickTime = 99;

  constructor(
    readonly team: Team,
    readonly index: number,
    readonly role: Role,
    readonly number: number,
    readonly name: string,
    readonly skills: Skills,
    /** formation spot, in the team's attacking frame: own goal at x = -52.5, attacking towards +x */
    readonly base: V2,
  ) {
    this.pos = { ...base };
  }

  get dir(): V2 { return fromAngle(this.facing); }
  get speed(): number { return Math.hypot(this.vel.x, this.vel.y); }
  get topSpeed(): number { return PLAYER.maxSpeed * (0.88 + 0.24 * this.skills.pace); }
  get isKeeper(): boolean { return this.role === 'GK'; }
  get canAct(): boolean { return this.state === 'run' || this.state === 'celebrate'; }

  setState(s: PlayerState): void {
    this.state = s;
    this.stateTime = 0;
  }

  /** Move towards the wished velocity, turn to face where we go. */
  move(dt: number, speedFactor: number): void {
    this.stateTime += dt;
    this.noTouch = Math.max(0, this.noTouch - dt);
    this.protect = Math.max(0, this.protect - dt);
    this.lastKickTime += dt;

    if (this.state === 'slide' || this.state === 'dive') {
      // committed: momentum only, slowing down
      const k = Math.exp(-2.2 * dt);
      this.vel.x *= k; this.vel.y *= k;
    } else if (this.state === 'down') {
      const k = Math.exp(-8 * dt);
      this.vel.x *= k; this.vel.y *= k;
    } else {
      const top = this.topSpeed * speedFactor;
      const tx = this.wish.x * top, ty = this.wish.y * top;
      const dx = tx - this.vel.x, dy = ty - this.vel.y;
      const d = Math.hypot(dx, dy);
      const maxDv = PLAYER.accel * dt;
      if (d <= maxDv) { this.vel.x = tx; this.vel.y = ty; }
      else { this.vel.x += (dx / d) * maxDv; this.vel.y += (dy / d) * maxDv; }

      if (Math.hypot(this.wish.x, this.wish.y) > 0.05) {
        this.turnTowards(Math.atan2(this.wish.y, this.wish.x), dt);
      }
    }

    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
  }

  turnTowards(angle: number, dt: number): void {
    const d = angleDiff(this.facing, angle);
    this.facing += clamp(d, -PLAYER.turnRate * dt, PLAYER.turnRate * dt);
  }

  noteKick(kind: Player['lastKick']): void {
    this.lastKick = kind;
    this.lastKickTime = 0;
    this.noTouch = PLAYER.kickLockout;
  }
}
