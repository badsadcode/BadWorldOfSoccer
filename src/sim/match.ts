import { Ball } from './ball';
import { BALL, KEEPER, KICK, MATCH, PITCH, PLAYER, REFEREE } from './constants';
import {
  attackGoal, choosePassTarget, groundPass, kickError, laneBlocked, leadPoint, loftedPass, rotateKick,
  shotAt, throwBall,
} from './kicks';
import { Player } from './player';
import { Rng } from './rng';
import { Team, type TeamInfo } from './team';
import { runAI } from './ai';
import {
  add, angleDiff, angleOf, clamp, clampLen, cross, dist, dot, len, norm, perp, scale, sub, type V2, type V3,
} from './vec';

/** One human's controls for one step: a direction (length ≤ 1) and the single fire button. */
export interface PadInput {
  move: V2;
  fire: boolean;
  /** switch to the teammate who can get to the ball first (optional: auto-select works without it) */
  switch?: boolean;
}

export type Phase =
  | 'restart'   // waiting for a kickoff, throw-in, corner or goal kick to be taken
  | 'play'
  | 'dead'      // the ball just went out: a moment before the restart
  | 'goal'      // celebrating
  | 'halftime'
  | 'fulltime';

export type RestartKind = 'kickoff' | 'throwin' | 'corner' | 'goalkick' | 'freekick' | 'penalty';

export interface Restart {
  kind: RestartKind;
  team: Team;
  spot: V2;
  taker: Player;
  /** the taker is in place with the ball */
  ready: boolean;
  readyAt: number;
}

export type MatchEvent =
  | { type: 'goal'; team: Team; scorer: Player | null; ownGoal: boolean }
  | { type: 'kick'; player: Player; kind: Player['lastKick']; speed: number }
  | { type: 'post' }
  | { type: 'save'; keeper: Player; caught: boolean }
  | { type: 'tackle'; by: Player; victim: Player | null }
  | { type: 'out'; kind: RestartKind; team: Team }
  | { type: 'foul'; by: Player; victim: Player; penalty: boolean }
  | { type: 'whistle'; long: boolean }
  | { type: 'halftime' }
  | { type: 'fulltime' };

export interface MatchOptions {
  seed?: number;
  home: TeamInfo;
  away: TeamInfo;
  /** which side a human plays: 0 = home, 1 = away, null = CPU vs CPU */
  humanSide: 0 | 1 | null;
  halfSeconds?: number;
}

interface HumanState {
  fireWas: boolean;
  switchWas: boolean;
  charging: boolean;
  charge: number;
  /** a player picked with the switch button: kept until someone touches the ball */
  manual: { player: Player; lastTouch: Player | null; owner: Player | null } | null;
  /**
   * The stick direction held when control jumped to a new player. It was meant for the old
   * player (usually the pass aim), so the new one ignores it until it is let go or turned.
   */
  stale: V2 | null;
  /** the AI is still playing the selected player: control jumped to him and the stick hasn't taken over yet */
  auto: boolean;
}

export interface Intercept {
  /** seconds until the player can reach the ball */
  t: number;
  /** where */
  at: V2;
}

/** The whole match: state + one fixed-step update. Deterministic for a given seed and inputs. */
export class Match {
  readonly rng: Rng;
  readonly ball = new Ball();
  readonly teams: [Team, Team];
  readonly halfSeconds: number;

  phase: Phase = 'restart';
  phaseTime = 0;
  half: 1 | 2 = 1;
  /** football seconds since kickoff (0 … 5400) */
  clock = 0;
  /** real simulated seconds since the match was created (for AI timers) */
  time = 0;
  restart!: Restart;
  /** events since the renderer last drained them */
  events: MatchEvent[] = [];
  /** charge of the human's shot (0..1), for the power bar */
  shotCharge = 0;

  /** AI scratch memory, per player */
  readonly aiMemory = new Map<Player, { next: number; dir: V2 }>();

  private readonly human: [HumanState, HumanState] = [
    { fireWas: false, switchWas: false, charging: false, charge: 0, manual: null, stale: null, auto: true },
    { fireWas: false, switchWas: false, charging: false, charge: 0, manual: null, stale: null, auto: true },
  ];
  private firstKickoff: Team;
  private pending: { kind: RestartKind; team: Team; spot: V2 } | null = null;
  private trajectory: V3[] = [];
  private intercepts = new Map<Player, Intercept>();
  private downFor = new Map<Player, number>();
  private slideHitBall = new Set<Player>();
  private lastFrameHits = 0;
  /** the defensive wall at a free kick near goal: who stands where */
  private wall = new Map<Player, V2>();
  private wallHoldUntil = 0;
  /** the last penalty kick, so the human keeps the keeper until the shot is dealt with */
  private penaltyKick: { taker: Player; at: number } | null = null;
  /** the penalty just struck (for the first moments of its flight, before anyone could react), else null */
  get livePenalty(): { taker: Player; at: number } | null {
    const pk = this.penaltyKick;
    return pk && this.phase === 'play' && this.time - pk.at < 0.35 ? pk : null;
  }

  constructor(opts: MatchOptions) {
    this.rng = new Rng(opts.seed ?? 1);
    this.halfSeconds = opts.halfSeconds ?? MATCH.halfSeconds;
    this.teams = [new Team(0, opts.home, 1, this.rng), new Team(1, opts.away, -1, this.rng)];
    if (opts.humanSide !== null) this.teams[opts.humanSide].human = true;
    this.firstKickoff = this.teams[0];
    this.setupKickoff(this.firstKickoff);
  }

  get allPlayers(): Player[] { return [...this.teams[0].players, ...this.teams[1].players]; }
  opponent(t: Team): Team { return t === this.teams[0] ? this.teams[1] : this.teams[0]; }
  get minute(): number { return Math.floor(this.clock / 60); }

  // ───────────────────────────────────────────────────────────────────────────── the step

  step(dt: number, inputs: readonly (PadInput | null)[] = []): void {
    this.phaseTime += dt;
    this.time += dt;
    if (this.phase === 'play' || this.phase === 'restart' || this.phase === 'dead') {
      if (!(this.phase === 'restart' && this.restart.kind === 'kickoff')) {
        this.clock += dt * (45 * 60) / this.halfSeconds;
      }
    }

    this.trajectory = this.ball.owner ? [] : this.ball.predict(90, 1 / 30);
    this.intercepts.clear();

    if (this.phase === 'restart') this.updateRestart();

    for (const team of this.teams) {
      if (team.human && this.phase !== 'halftime' && this.phase !== 'fulltime') {
        this.humanControl(team, inputs[team.side] ?? { move: { x: 0, y: 0 }, fire: false }, dt);
      } else {
        team.controlled = null;
      }
    }

    runAI(this, dt);

    for (const p of this.allPlayers) {
      const dribbling = this.ball.owner === p && !this.ball.held;
      p.move(dt, dribbling ? PLAYER.dribbleSpeed : 1);
    }
    this.updateStates();
    this.separatePlayers();
    this.keepRestartTakerStill();

    this.updateBall(dt);
    this.applyRules();
    this.updatePhase();
  }

  // ───────────────────────────────────────────────────────────────────────────── human

  private humanControl(team: Team, input: PadInput, dt: number): void {
    const hs = this.human[team.side];
    const switchPressed = !!input.switch && !hs.switchWas;
    hs.switchWas = !!input.switch;
    if (switchPressed) this.manualSwitch(team);
    const p = this.pickControlled(team);
    const switched = p !== team.controlled;
    team.controlled = p;

    const move = clampLen(input.move, 1);
    const stick = this.freshStick(hs, move, switched, !!p && this.ball.owner === p);
    const pressed = input.fire && !hs.fireWas;
    const released = !input.fire && hs.fireWas;
    hs.fireWas = input.fire;

    // aftertouch works whoever is now selected: it belongs to the kick, not the player
    const b = this.ball;
    if (!b.owner && b.aftertouch > 0 && b.lastTouch?.team === team) this.applyAftertouch(move, dt);

    if (!p) return;
    const locked = this.isLockedTaker(p);
    if (locked) {
      p.wish = { x: 0, y: 0 };
      if (len(move) > 0.2) p.turnTowards(angleOf(move), dt);
    } else if (this.phase === 'play' || this.phase === 'dead' || this.phase === 'goal'
      || (this.phase === 'restart' && this.restart.taker !== p)) { // (a taker on the way is walked there)
      p.wish = stick;
      // receiver assist: the ball is coming loose to us and the stick is idle (or still held from
      // the pass), so go and meet it
      if (len(stick) < 0.2 && this.phase === 'play' && !b.owner && b.passTarget === p) {
        const at = this.intercept(p).at;
        const to = sub(at, p.pos);
        const d = len(to);
        p.wish = d > 0.3 ? clampLen({ x: to.x / Math.max(d, 1), y: to.y / Math.max(d, 1) }, 1) : { x: 0, y: 0 };
      }
    }

    const hasBall = b.owner === p;
    if (pressed) {
      if (hasBall && (this.phase === 'play' || locked)) {
        hs.charging = true;
        hs.charge = 0;
      } else if (!hasBall && this.phase === 'play' && p.canAct && p.isKeeper) {
        // in goal, fire dives: along the stick, or at the ball
        this.dive(p, len(move) > 0.2 ? norm(move) : norm(sub(b.pos, p.pos)));
      } else if (!hasBall && this.phase === 'play' && p.canAct && p.speed > 2.5) {
        this.startSlide(p);
      }
    }

    if (hs.charging) {
      if (!hasBall) {
        hs.charging = false;
      } else {
        hs.charge += dt;
        const aim = len(move) > 0.2 ? norm(move) : p.dir;
        if (released || hs.charge >= KICK.maxCharge) {
          hs.charging = false;
          if (hs.charge < KICK.tapTime) this.humanPass(p, aim);
          else this.humanShot(p, aim, clamp((hs.charge - KICK.tapTime) / (KICK.maxCharge - KICK.tapTime), 0, 1));
        }
      }
    }
    this.shotCharge = hs.charging && hs.charge >= KICK.tapTime
      ? clamp((hs.charge - KICK.tapTime) / (KICK.maxCharge - KICK.tapTime), 0, 1) : 0;
  }

  /**
   * The human's player is on autopilot: control has just jumped to him and the stick hasn't taken
   * him over yet, so the AI keeps him busy (pressing, chasing, meeting a pass) instead of having him
   * stand there waiting for orders.
   */
  isAutopiloted(p: Player): boolean {
    const team = p.team;
    return team.human && team.controlled === p && !p.isKeeper && this.phase === 'play' && this.ball.owner !== p
      && this.human[team.side].auto;
  }

  /**
   * The stick for steering the controlled player. After a switch the new player is the AI's until
   * the stick gives a fresh order: a direction still held for the previous player (usually the
   * pass aim) doesn't count until it is let go and pushed again, or turned by more than ~35°.
   */
  private freshStick(hs: HumanState, move: V2, switched: boolean, hasBall: boolean): V2 {
    const held = len(move) > 0.2;
    if (switched) {
      hs.stale = held ? norm(move) : null;
      hs.auto = true;
    }
    if (hasBall) {
      hs.stale = null;
      hs.auto = false;
    } else if (hs.stale) {
      if (!held) hs.stale = null;
      else if (Math.abs(angleDiff(angleOf(hs.stale), angleOf(move))) > 0.6) { hs.stale = null; hs.auto = false; }
    } else if (held) {
      hs.auto = false;
    }
    return hs.auto ? { x: 0, y: 0 } : move;
  }

  /** The switch button: take over whoever on our side reaches the ball first, other than the current player. */
  private manualSwitch(team: Team): void {
    const b = this.ball;
    if (this.phase !== 'play' || (b.owner && b.owner.team === team)) return;
    let best: Player | null = null;
    let bestT = Infinity;
    for (const q of team.outfield) {
      if (q === team.controlled || !q.canAct) continue; // nobody lying on the grass
      const t = this.intercept(q).t;
      if (t < bestT) { bestT = t; best = q; }
    }
    if (best) this.human[team.side].manual = { player: best, lastTouch: b.lastTouch, owner: b.owner };
  }

  private pickControlled(team: Team): Player | null {
    const b = this.ball;
    // restarts and the ball at our feet or in our keeper's hands: that player, keeper included
    if (this.phase === 'restart' && this.restart.team === team) return this.restart.taker;
    if (b.owner && b.owner.team === team) return b.owner;
    // facing a penalty: you're in goal until the shot has been dealt with
    if (this.phase === 'restart' && this.restart.kind === 'penalty') return team.keeper;
    const pk = this.penaltyKick;
    if (pk && pk.taker.team !== team && this.phase === 'play' && !b.owner && b.lastTouch === pk.taker
      && this.time - pk.at < 1.5) return team.keeper;
    // a manual pick holds until somebody touches the ball
    const manual = this.human[team.side].manual;
    if (manual) {
      if (this.phase === 'play' && b.lastTouch === manual.lastTouch && b.owner === manual.owner) return manual.player;
      this.human[team.side].manual = null;
    }
    if (!b.owner && b.passTarget && b.passTarget.team === team && !b.passTarget.isKeeper) return b.passTarget;

    const cur = team.controlled;
    let best: Player | null = null;
    let bestT = Infinity;
    for (const q of team.outfield) {
      const t = this.intercept(q).t;
      if (t < bestT) { bestT = t; best = q; }
    }
    if (!cur || cur.isKeeper) return best;
    // a bit of stickiness, so control doesn't flicker between two equally close players
    return best && this.intercept(cur).t > bestT + 0.35 ? best : cur;
  }

  private humanPass(p: Player, aim: V2): void {
    const kind = this.phase === 'restart' ? this.restart.kind : null;
    if (kind === 'penalty') { this.humanShot(p, aim, 0.3); return; } // a tap: side-footed, placed
    const target = choosePassTarget(p, aim);
    const opp = this.opponent(p.team).players;
    if (p.isKeeper && this.ball.held && kind === null) {
      // keeper with the ball in his hands: throw it to someone near, kick it to someone far
      const to = target ? leadPoint(p.pos, target) : { x: p.pos.x + aim.x * 20, y: p.pos.y + aim.y * 20 };
      const far = dist(p.pos, to) > 25;
      this.kick(p, far ? loftedPass(p.pos, to) : throwBall(p.pos, to), 0, far ? 'lob' : 'throw', target);
      return;
    }
    if (kind === 'throwin') {
      const to = target ? leadPoint(p.pos, target) : { x: p.pos.x + aim.x * 12, y: p.pos.y + aim.y * 12 };
      this.kick(p, throwBall(p.pos, to), 0, 'throw', target);
      return;
    }
    if (!target) {
      // into space: a through ball along the aim
      const v = 15;
      this.kick(p, { x: aim.x * v, y: aim.y * v, z: 0 }, 0, 'pass', null);
      return;
    }
    const to = leadPoint(p.pos, target);
    const d = dist(p.pos, to);
    const lofted = kind === 'corner' || kind === 'goalkick' || d > KICK.longPass || laneBlocked(p.pos, to, opp);
    const v = lofted ? loftedPass(p.pos, to) : groundPass(p.pos, to);
    this.kick(p, rotateKick(v, kickError(this.rng, p.skills.passing, 0.2)), 0, lofted ? 'lob' : 'pass', target);
  }

  private humanShot(p: Player, aim: V2, power: number): void {
    if (this.phase === 'restart' && this.restart.kind === 'throwin') {
      this.kick(p, { x: aim.x * KICK.throwMax, y: aim.y * KICK.throwMax, z: 4 }, 0, 'throw', null, true);
      return;
    }
    if (this.phase === 'restart' && this.restart.kind === 'penalty') {
      // the stick picks the spot across the goal; holding longer hits it harder, and higher
      const goal = attackGoal(p);
      const y = clamp(aim.y, -1, 1) * (PITCH.goalHalfWidth - 0.45);
      const z = 0.15 + 2.5 * power * power;
      const v = shotAt(p.pos, { x: goal.x, y, z }, 18 + 10 * power);
      this.kick(p, rotateKick(v, kickError(this.rng, p.skills.shooting, power) * 0.4), 0, 'shot', null, true);
      return;
    }
    const goalKick = this.phase === 'restart' && this.restart.kind === 'goalkick';
    if (p.isKeeper && (this.ball.held || goalKick)) {
      // a big kick upfield: the longer the hold, the further it goes (30 to 65 m)
      const d = 30 + 35 * power;
      const to = { x: p.pos.x + aim.x * d, y: p.pos.y + aim.y * d };
      this.kick(p, rotateKick(loftedPass(p.pos, to, 1.1), kickError(this.rng, p.skills.passing, power) * 0.5), 0, 'lob', null, true);
      return;
    }
    const speed = KICK.shotMin + (KICK.shotMax - KICK.shotMin) * power * (0.85 + 0.15 * p.skills.shooting);
    const v = { x: aim.x * speed, y: aim.y * speed, z: 0.8 + 3.2 * power };
    this.kick(p, rotateKick(v, kickError(this.rng, p.skills.shooting, power) * 0.6), 0, 'shot', null, true);
  }

  /**
   * Aftertouch: for a moment after a human kick, the stick bends the ball. Sideways (relative to
   * the kick) curls it, pulling back lifts it, pushing forward keeps it down.
   */
  private applyAftertouch(move: V2, dt: number): void {
    const b = this.ball;
    if (len(move) < 0.2) return;
    const k = b.kickDir;
    const lateral = cross(k, move);
    const along = dot(k, move);
    b.spin = clamp(b.spin + lateral * KICK.aftertouchCurl * dt, -BALL.maxSpin, BALL.maxSpin);
    if (along < -0.3) {
      b.vel.z += KICK.aftertouchLift * dt * -along;
      if (b.pos.z < 0.01) b.pos.z = 0.01;
    } else if (along > 0.3 && b.airborne) {
      b.vel.z -= KICK.aftertouchDip * dt * along;
    }
  }

  // ───────────────────────────────────────────────────────────────────────────── actions

  /** Every kick, header and throw goes through here. */
  /**
   * `aftertouch`: the human can bend it for a moment afterwards. Only for shots and big kicks: on a
   * pass the stick goes straight to steering the receiver, and would bend the pass away from them.
   */
  kick(p: Player, vel: V3, spin: number, kind: Player['lastKick'], target: Player | null, aftertouch = false): void {
    const b = this.ball;
    b.owner = null;
    b.held = false;
    b.vel = { ...vel };
    b.spin = spin;
    b.lastTouch = p;
    b.passTarget = target;
    const h = Math.hypot(vel.x, vel.y);
    b.kickDir = h > 0.1 ? { x: vel.x / h, y: vel.y / h } : p.dir;
    b.aftertouch = aftertouch ? KICK.aftertouchTime : 0;
    b.sinceKick = 0;
    if (vel.z > 0 && b.pos.z < 0.01) b.pos.z = 0.01;
    p.noteKick(kind);
    p.protect = 0;
    p.facing = angleOf(b.kickDir);
    if (this.phase === 'restart') {
      if (this.restart.kind === 'penalty') this.penaltyKick = { taker: p, at: this.time };
      this.wallHoldUntil = this.time + 0.5; // the wall jumps, it doesn't charge
      this.setPhase('play');
    }
    this.events.push({ type: 'kick', player: p, kind, speed: Math.hypot(vel.x, vel.y, vel.z) });
  }

  /** AI pass to a teammate (ground or lofted, whichever suits). */
  pass(p: Player, q: Player): void {
    const to = leadPoint(p.pos, q);
    const kind = this.phase === 'restart' ? this.restart.kind : null;
    if (kind === 'throwin') {
      this.kick(p, throwBall(p.pos, to), 0, 'throw', q);
      return;
    }
    const d = dist(p.pos, to);
    const lofted = kind === 'corner' || kind === 'goalkick' || p.isKeeper || d > KICK.longPass
      || laneBlocked(p.pos, to, this.opponent(p.team).players);
    const v = lofted ? loftedPass(p.pos, to) : groundPass(p.pos, to);
    this.kick(p, rotateKick(v, kickError(this.rng, p.skills.passing, 0.3)), 0, lofted ? 'lob' : 'pass', q);
  }

  /** AI pass into space at `to`, meant for runner q (through balls). */
  passToPoint(p: Player, to: V2, q: Player): void {
    const lofted = dist(p.pos, to) > KICK.longPass || laneBlocked(p.pos, to, this.opponent(p.team).players, 1.2);
    const v = lofted ? loftedPass(p.pos, to, 0.85) : groundPass(p.pos, to, 2.5);
    this.kick(p, rotateKick(v, kickError(this.rng, p.skills.passing, 0.4)), 0, lofted ? 'lob' : 'pass', q);
  }

  /** AI cross: a lofted ball to where a teammate in the box is heading. */
  cross(p: Player, q: Player): void {
    const to = leadPoint(p.pos, q);
    this.kick(p, rotateKick(loftedPass(p.pos, to, 0.9), kickError(this.rng, p.skills.passing, 0.5)), 0, 'lob', q);
  }

  /** AI clearance or long ball towards a point. */
  boot(p: Player, to: V2): void {
    this.kick(p, rotateKick(loftedPass(p.pos, to, 1.15), kickError(this.rng, p.skills.passing, 0.6)), 0, 'lob', null);
  }

  /** AI shot: at the side of the goal the keeper isn't covering. */
  shoot(p: Player): void {
    const goal = attackGoal(p);
    const keeper = this.opponent(p.team).keeper;
    const side = keeper.pos.y > goal.y ? -1 : 1;
    const y = side * (PITCH.goalHalfWidth - this.rng.range(0.4, 1.2));
    const z = this.rng.range(0.2, 1.7);
    const d = dist(p.pos, goal);
    const speed = clamp(16 + d * 0.5, 18, 29) * (0.85 + 0.15 * p.skills.shooting);
    const v = shotAt(p.pos, { x: goal.x, y, z }, speed);
    const curl = this.rng.gauss(2);
    this.kick(p, rotateKick(v, kickError(this.rng, p.skills.shooting, 0.8)), curl, 'shot', null);
  }

  /** AI penalty: pick a corner (or, now and then, down the middle) and hit it. */
  penaltyShot(p: Player): void {
    const goal = attackGoal(p);
    const y = this.rng.chance(0.12) ? this.rng.range(-1, 1)
      : (this.rng.chance(0.5) ? 1 : -1) * (PITCH.goalHalfWidth - this.rng.range(0.35, 1.4));
    const speed = this.rng.range(20, 27) * (0.85 + 0.15 * p.skills.shooting);
    const v = shotAt(p.pos, { x: goal.x, y, z: this.rng.range(0.1, 1.9) }, speed);
    this.kick(p, rotateKick(v, kickError(this.rng, p.skills.shooting, 0.5) * 0.5), 0, 'shot', null);
  }

  /**
   * AI free kick at goal: aimed at a corner, struck as hard as it can be while still rising over
   * the wall (the wall heads anything below head height).
   */
  freeKickShot(p: Player): void {
    const goal = attackGoal(p);
    const side = this.rng.chance(0.5) ? 1 : -1;
    const target = { x: goal.x, y: side * (PITCH.goalHalfWidth - this.rng.range(0.4, 1.3)), z: this.rng.range(1.0, 2.2) };
    const wallAt = REFEREE.distance;
    let best = shotAt(p.pos, target, 17);
    for (let speed = 28; speed >= 17; speed -= 0.5) {
      const v = shotAt(p.pos, target, speed);
      const t = (Math.exp(BALL.airDrag * wallAt) - 1) / (BALL.airDrag * speed);
      const zWall = v.z * t - 0.5 * BALL.gravity * t * t;
      if (zWall > PLAYER.headMax + 0.5) { best = v; break; }
    }
    this.kick(p, rotateKick(best, kickError(this.rng, p.skills.shooting, 0.6) * 0.6), this.rng.gauss(1.5), 'shot', null);
  }

  /** A keeper throws themself along `dir`. */
  dive(k: Player, dir: V2): void {
    if (!k.canAct) return;
    k.setState('dive');
    k.vel = { x: dir.x * KEEPER.diveSpeed, y: dir.y * KEEPER.diveSpeed };
    k.facing = angleOf(dir);
  }

  startSlide(p: Player): void {
    if (!p.canAct || p.isKeeper && this.ball.owner === p) return;
    p.setState('slide');
    const s = Math.max(PLAYER.slideSpeed, p.speed * 1.25);
    const d = p.dir;
    p.vel = { x: d.x * s, y: d.y * s };
    this.slideHitBall.delete(p);
  }

  // ───────────────────────────────────────────────────────────────────────────── the ball

  private updateBall(dt: number): void {
    const b = this.ball;
    b.aftertouch = Math.max(0, b.aftertouch - dt);
    b.sinceKick += dt;

    if (b.owner) this.glueBall(dt);
    else b.step(dt);

    if (b.frameHits !== this.lastFrameHits) {
      this.lastFrameHits = b.frameHits;
      this.events.push({ type: 'post' });
    }

    if (this.phase === 'play' || this.phase === 'dead' || this.phase === 'goal') {
      this.slideContacts();
      if (this.phase === 'play') {
        this.keeperSaves();
        if (!b.owner) this.headers();
        this.possession(dt);
      }
    }
  }

  /** The owner carries the ball: at their feet, or in a keeper's or thrower's hands. */
  private glueBall(dt: number): void {
    const b = this.ball;
    const o = b.owner!;
    if (this.isLockedTaker(o) && this.restart.kind !== 'throwin') {
      b.pos = { x: this.restart.spot.x, y: this.restart.spot.y, z: 0 };
      b.vel = { x: 0, y: 0, z: 0 };
      return;
    }
    if (b.held) {
      const d = o.dir;
      const throwIn = this.phase === 'restart' && this.restart.kind === 'throwin';
      b.pos = { x: o.pos.x + d.x * (throwIn ? 0.05 : 0.3), y: o.pos.y + d.y * (throwIn ? 0.05 : 0.3), z: throwIn ? 2.1 : 1.1 };
      b.vel = { x: o.vel.x, y: o.vel.y, z: 0 };
      return;
    }
    if (!o.canAct) {
      // fell over or committed to something: the ball runs loose
      b.owner = null;
      b.vel = { x: o.vel.x, y: o.vel.y, z: 0 };
      return;
    }
    const d = o.dir;
    const tx = o.pos.x + d.x * PLAYER.dribbleOffset;
    const ty = o.pos.y + d.y * PLAYER.dribbleOffset;
    const k = 1 - Math.exp(-28 * dt);
    b.pos.x += (tx - b.pos.x) * k;
    b.pos.y += (ty - b.pos.y) * k;
    b.pos.z = 0;
    b.vel = { x: o.vel.x, y: o.vel.y, z: 0 };
    b.spin = 0;
  }

  /** Free ball: the nearest player in reach takes it, unless it's coming too hard to control. */
  private possession(dt: number): void {
    const b = this.ball;
    if (b.owner) {
      if (b.held) return;
      // tackles: a close opponent may nick it
      const o = b.owner;
      if (o.protect > 0) return;
      for (const q of this.opponent(o.team).players) {
        if (!q.canAct || q.noTouch > 0) continue;
        if (dist(q.pos, b.pos) > PLAYER.controlRadius * 0.9) continue;
        // only a player facing the ball can win it: no tackling from behind by accident
        if (dot(q.dir, norm(sub(b.pos, q.pos))) < 0.2) continue;
        const rate = PLAYER.stealRate * (0.35 + q.skills.tackling) * (1.2 - 0.4 * o.skills.passing);
        if (this.rng.chance(rate * dt)) {
          b.owner = q;
          b.lastTouch = q;
          o.noTouch = 0.4;
          q.protect = PLAYER.winProtection;
          this.firstTouch(q);
          this.events.push({ type: 'tackle', by: q, victim: o });
          return;
        }
      }
      return;
    }
    if (b.pos.z > PLAYER.controlHeight) return;

    let best: Player | null = null;
    let bestD: number = PLAYER.controlRadius;
    for (const p of this.allPlayers) {
      if (!p.canAct || p.noTouch > 0) continue;
      const d = Math.hypot(p.pos.x - b.pos.x, p.pos.y - b.pos.y);
      if (d < bestD) { bestD = d; best = p; }
    }
    if (!best) return;

    const s = b.speed;
    if (b.sinceKick < PLAYER.reactionTime && s > 6 && best.team !== b.lastTouch?.team) {
      // it's only just been kicked: a lunge might block it, but nobody traps it
      if (this.rng.chance(PLAYER.blockChance * dt / PLAYER.reactionTime * 3)) {
        b.vel = { x: b.vel.x * -0.25 + this.rng.gauss(2), y: b.vel.y * -0.25 + this.rng.gauss(2), z: 0.8 };
        b.pos.z = Math.max(b.pos.z, 0.01);
        b.lastTouch = best;
        b.passTarget = null;
        best.noTouch = 0.3;
        this.events.push({ type: 'tackle', by: best, victim: null });
      }
      return;
    }
    const controlChance = clamp(1.5 - s / 24 + 0.3 * best.skills.passing, 0.15, 1);
    if (s > 13 && !this.rng.chance(controlChance)) {
      // too hot to handle: it bounces off
      const k = -0.3;
      b.vel = { x: b.vel.x * k + this.rng.gauss(2), y: b.vel.y * k + this.rng.gauss(2), z: Math.abs(b.vel.z) * 0.3 + 0.5 };
      b.lastTouch = best;
      b.passTarget = null;
      best.noTouch = 0.25;
      return;
    }
    b.owner = best;
    b.held = false;
    b.lastTouch = best;
    b.passTarget = null;
    b.aftertouch = 0;
    b.spin = 0;
    best.protect = PLAYER.winProtection * 0.5;
    this.firstTouch(best);
  }

  /** A ball at head height near a player gets headed: towards goal near it, otherwise upfield. */
  private headers(): void {
    const b = this.ball;
    if (b.pos.z < PLAYER.headMin || b.pos.z > PLAYER.headMax || b.speed < 3) return;
    for (const p of this.allPlayers) {
      if (!p.canAct || p.noTouch > 0 || p.isKeeper && this.inOwnBox(p, p.pos)) continue;
      if (Math.hypot(p.pos.x - b.pos.x, p.pos.y - b.pos.y) > PLAYER.headRadius) continue;

      const goal = attackGoal(p);
      const dGoal = dist(p.pos, goal);
      const s = clamp(6 + 0.35 * b.speed, 6, KICK.headerMax);
      let dir: V2;
      let vz: number;
      if (p.team.human && p === p.team.controlled && this.humanAimHint) {
        dir = this.humanAimHint;
        vz = 1.5;
      } else if (dGoal < 18) {
        dir = norm(sub({ x: goal.x, y: this.rng.range(-3, 3) }, p.pos));
        vz = -0.5;
      } else {
        dir = norm({ x: p.team.attackDir * 1, y: this.rng.gauss(0.5) });
        vz = 3;
      }
      this.kick(p, rotateKick({ x: dir.x * s, y: dir.y * s, z: vz }, kickError(this.rng, p.skills.shooting)), 0, 'header', null);
      return;
    }
  }

  /** set by the renderer/input each frame: where the human is pointing (for headers) */
  humanAimHint: V2 | null = null;

  /** Keepers catch, parry, and smother at feet, inside their own box. */
  private keeperSaves(): void {
    const b = this.ball;
    for (const team of this.teams) {
      const k = team.keeper;
      if (k.noTouch > 0 || !(k.state === 'run' || k.state === 'dive')) continue;
      if (b.owner === k) continue;
      if (!this.inOwnBox(k, b.pos) || !this.inOwnBox(k, k.pos)) continue;
      const reach = k.state === 'dive' ? KEEPER.diveReach : KEEPER.reach;
      const d = Math.hypot(k.pos.x - b.pos.x, k.pos.y - b.pos.y);

      if (b.owner && !b.held) {
        // at an attacker's feet: dive on it
        if (b.owner.team !== team && d < 0.9 && this.rng.chance(0.08 + 0.1 * k.skills.keeping)) {
          b.owner.noTouch = 0.5;
          this.catchBall(k);
          this.events.push({ type: 'save', keeper: k, caught: true });
        }
        continue;
      }
      if (b.owner) continue;
      // no picking up a teammate's pass
      if (b.lastTouch?.team === team && b.lastTouch !== k) continue;
      if (d > reach || b.pos.z > KEEPER.maxCatchHeight) continue;

      const s = b.speed;
      // how well can they deal with it? Harder shots and longer stretches are harder to stop.
      // Gentle balls straight at them are always gathered.
      const safe = KEEPER.safeCatchSpeed * (0.8 + 0.4 * k.skills.keeping);
      const stretch = d / reach;
      const shooting = b.lastTouch?.team !== team && s > 12;
      // a penalty from 11 m is the hardest of all: even guessing right is no guarantee
      const pk = this.penaltyKick;
      const fromSpot = !!pk && b.lastTouch === pk.taker && this.time - pk.at < 1.5 ? 0.3 : 0;
      const quality = 0.6 + 0.4 * k.skills.keeping - Math.max(0, s - 18) / 30 - stretch * 0.25 - fromSpot;
      const roll = this.rng.next();
      if (shooting && roll > quality + 0.25) {
        // beaten: a fingertip short. The ball carries on.
        k.noTouch = 0.6;
        continue;
      }
      if ((s < safe && stretch < 0.7) || roll < quality * 0.6) {
        this.catchBall(k);
        this.events.push({ type: 'save', keeper: k, caught: true });
      } else {
        // parried: pushed away from goal, out wide
        const out = -team.attackDir === Math.sign(b.vel.x) ? -0.35 : 0.35;
        b.vel = { x: b.vel.x * out, y: b.vel.y * 0.4 + (this.rng.chance(0.5) ? 5 : -5), z: Math.abs(b.vel.z) * 0.4 + 2 };
        b.lastTouch = k;
        b.passTarget = null;
        b.aftertouch = 0;
        k.noTouch = 0.5;
        this.events.push({ type: 'save', keeper: k, caught: false });
      }
    }
  }

  /** A moment to bring the ball under control before the AI decides what to do with it. */
  private firstTouch(p: Player): void {
    const dir = p.team.attackDir === 1 ? { x: 1, y: 0 } : { x: -1, y: 0 };
    this.aiMemory.set(p, { next: this.rng.range(0.25, 0.5), dir: len(p.wish) > 0.1 ? norm(p.wish) : dir });
  }

  private catchBall(k: Player): void {
    const b = this.ball;
    b.owner = k;
    b.held = true;
    b.lastTouch = k;
    b.passTarget = null;
    b.aftertouch = 0;
    b.spin = 0;
    k.protect = 99;
    this.aiMemory.set(k, { next: KEEPER.holdTime, dir: { x: 0, y: 0 } });
  }

  /** Sliding players poke the ball away and knock people over. */
  private slideContacts(): void {
    const b = this.ball;
    for (const p of this.allPlayers) {
      if (p.state !== 'slide') continue;
      const d = p.dir;
      const foot = { x: p.pos.x + d.x * 0.5, y: p.pos.y + d.y * 0.5 };
      if (!(b.owner && b.held) && b.pos.z < 0.5 && dist(foot, b.pos) < 0.85 && b.owner !== p) {
        const victim = b.owner;
        if (victim) victim.noTouch = 0.5;
        b.owner = null;
        const s = 7 + this.rng.next() * 3;
        b.vel = { x: d.x * s + this.rng.gauss(1), y: d.y * s + this.rng.gauss(1), z: 0.5 };
        b.pos.z = 0.01;
        b.lastTouch = p;
        b.passTarget = null;
        b.aftertouch = 0;
        p.noTouch = 0.3;
        this.slideHitBall.add(p);
        this.events.push({ type: 'tackle', by: p, victim });
      }
      for (const q of this.opponent(p.team).players) {
        if (!q.canAct || dist(p.pos, q.pos) > 0.75) continue;
        if (b.owner === q && b.held) continue;
        // man before ball is a foul, and so is going through the back of someone, ball or no ball
        const fromBehind = dot(q.dir, norm(sub(p.pos, q.pos))) < -0.5;
        const foul = this.phase === 'play' && (!this.slideHitBall.has(p) || fromBehind);
        if (b.owner === q) {
          b.owner = null;
          b.vel = { x: q.vel.x * 0.6, y: q.vel.y * 0.6, z: 0 };
        }
        q.setState('down');
        this.downFor.set(q, PLAYER.knockedDown);
        if (foul && !this.rng.chance(REFEREE.missChance)) {
          this.callFoul(p, q);
          return;
        }
      }
    }
  }

  // ───────────────────────────────────────────────────────────────────────────── rules

  private applyRules(): void {
    if (this.phase !== 'play') return;
    const b = this.ball;
    const L = PITCH.halfLength, W = PITCH.halfWidth, R = BALL.radius;

    if (Math.abs(b.pos.x) > L + R && Math.abs(b.pos.y) < PITCH.goalHalfWidth && b.pos.z < PITCH.goalHeight) {
      const end = Math.sign(b.pos.x) as 1 | -1;
      const scorers = this.teams.find(t => t.attackDir === end)!;
      scorers.score++;
      const toucher = b.lastTouch;
      b.owner = null;
      b.held = false;
      b.inNet = end;
      b.aftertouch = 0;
      this.events.push({ type: 'goal', team: scorers, scorer: toucher, ownGoal: !!toucher && toucher.team !== scorers });
      this.setPhase('goal');
      for (const p of scorers.players) p.setState('celebrate');
      return;
    }

    const lastTeam = b.lastTouch?.team ?? this.teams[0];
    if (Math.abs(b.pos.y) > W + R) {
      const team = this.opponent(lastTeam);
      this.ballOut('throwin', team, { x: clamp(b.pos.x, -L + 1, L - 1), y: Math.sign(b.pos.y) * W });
      return;
    }
    if (Math.abs(b.pos.x) > L + R) {
      const end = Math.sign(b.pos.x);
      const defenders = this.teams.find(t => t.attackDir === -end)!;
      if (lastTeam === defenders) {
        this.ballOut('corner', this.opponent(defenders), { x: end * (L - 0.4), y: Math.sign(b.pos.y || 1) * (W - 0.4) });
      } else {
        this.ballOut('goalkick', defenders, { x: end * (L - PITCH.goalAreaDepth), y: Math.sign(b.pos.y || 1) * 4 });
      }
    }
  }

  private ballOut(kind: RestartKind, team: Team, spot: V2): void {
    this.pending = { kind, team, spot };
    this.ball.owner = null;
    this.ball.held = false;
    this.ball.aftertouch = 0;
    this.events.push({ type: 'out', kind, team });
    this.setPhase('dead');
  }

  /** Whistle: a free kick where it happened, or a penalty if it was in the fouler's own box. */
  private callFoul(by: Player, victim: Player): void {
    const L = PITCH.halfLength, W = PITCH.halfWidth;
    const at = { x: clamp(victim.pos.x, -L + 0.5, L - 0.5), y: clamp(victim.pos.y, -W + 0.5, W - 0.5) };
    const penalty = this.inOwnBox(by, at);
    const spot = penalty ? { x: -by.team.attackDir * (L - PITCH.penaltySpot), y: 0 } : at;
    const b = this.ball;
    b.owner = null;
    b.held = false;
    b.aftertouch = 0;
    b.passTarget = null;
    this.pending = { kind: penalty ? 'penalty' : 'freekick', team: victim.team, spot };
    this.events.push({ type: 'foul', by, victim, penalty });
    this.events.push({ type: 'whistle', long: penalty });
    this.setPhase('dead');
  }

  private updatePhase(): void {
    const halfEnd = this.half === 1 ? 45 * 60 : 90 * 60;
    if (this.clock >= halfEnd && (this.phase === 'play' || this.phase === 'dead' || this.phase === 'restart')
      && !(this.phase === 'restart' && this.restart.kind === 'kickoff')) {
      this.clock = halfEnd;
      this.ball.owner = null;
      this.events.push({ type: 'whistle', long: true });
      if (this.half === 1) {
        this.events.push({ type: 'halftime' });
        this.setPhase('halftime');
      } else {
        this.events.push({ type: 'fulltime' });
        this.setPhase('fulltime');
      }
      return;
    }

    switch (this.phase) {
      case 'dead':
        if (this.phaseTime > 0.9 && this.pending) {
          const p = this.pending;
          this.pending = null;
          this.startRestart(p.kind, p.team, p.spot);
        }
        break;
      case 'goal':
        if (this.phaseTime > MATCH.goalPause) {
          const conceded = this.teams.find(t => t.attackDir === -this.ball.inNet) ?? this.teams[0];
          this.setupKickoff(conceded);
        }
        break;
      case 'halftime':
        if (this.phaseTime > MATCH.halfTimePause) {
          this.half = 2;
          for (const t of this.teams) t.attackDir = (-t.attackDir) as 1 | -1;
          this.setupKickoff(this.opponent(this.firstKickoff));
        }
        break;
      default:
        break;
    }
  }

  private setPhase(p: Phase): void {
    this.phase = p;
    this.phaseTime = 0;
  }

  // ───────────────────────────────────────────────────────────────────────────── restarts

  private startRestart(kind: RestartKind, team: Team, spot: V2): void {
    const b = this.ball;
    b.place(spot.x, spot.y);
    b.owner = null;
    b.held = false;
    b.passTarget = null;
    let taker = team.keeper;
    if (kind === 'penalty') {
      // the best finisher steps up
      taker = team.outfield.reduce((a, q) => (q.skills.shooting > a.skills.shooting ? q : a));
    } else if (kind !== 'goalkick') {
      let best = Infinity;
      for (const q of team.outfield) {
        if (!q.canAct && q.state !== 'down') continue;
        const d = dist(q.pos, spot);
        if (d < best) { best = d; taker = q; }
      }
    }
    this.restart = { kind, team, spot, taker, ready: false, readyAt: 0 };
    this.wall.clear();
    if (kind === 'freekick') this.buildWall(team, spot);
    for (const p of this.allPlayers) if (p.state === 'celebrate') p.setState('run');
    this.setPhase('restart');
    this.events.push({ type: 'whistle', long: false });
  }

  /**
   * A free kick near goal: the defenders nearest the ball line up 9.15 m away, across the line from
   * the ball to a point just inside the near post.
   */
  private buildWall(kicking: Team, spot: V2): void {
    const defenders = this.opponent(kicking);
    const L = PITCH.halfLength;
    const goal = { x: -defenders.attackDir * L, y: 0 };
    const d = dist(spot, goal);
    if (d > REFEREE.wallRange || (spot.x - goal.x) * defenders.attackDir < 0) return;
    const n = d < 20 ? 4 : d < 26 ? 3 : 2;
    const aimAt = { x: goal.x, y: Math.sign(spot.y || 1) * 1.2 };
    const dir = norm(sub(aimAt, spot));
    const across = perp(dir);
    const centre = add(spot, scale(dir, Math.min(REFEREE.distance, d - 1)));
    const picked = [...defenders.outfield]
      .sort((a, c) => dist(a.pos, centre) - dist(c.pos, centre))
      .slice(0, n)
      .sort((a, c) => dot(sub(a.pos, centre), across) - dot(sub(c.pos, centre), across));
    picked.forEach((q, i) => {
      const at = add(centre, scale(across, (i - (n - 1) / 2) * 0.65));
      at.x = clamp(at.x, -L + 0.4, L - 0.4);
      this.wall.set(q, at);
    });
  }

  /** Everyone in the wall is in place (or there's no wall). */
  get wallReady(): boolean {
    for (const [p, at] of this.wall) if (dist(p.pos, at) > 0.8) return false;
    return true;
  }

  /** Where p stands in the wall at the current free kick, if they're in it. */
  wallSpot(p: Player): V2 | null {
    return this.phase === 'restart' || this.time < this.wallHoldUntil ? this.wall.get(p) ?? null : null;
  }

  /** Everyone back to their half, the ball on the spot, `team` to kick off. */
  setupKickoff(team: Team): void {
    const b = this.ball;
    b.place(0, 0);
    b.owner = null;
    b.held = false;
    b.lastTouch = null;
    b.passTarget = null;
    for (const t of this.teams) {
      for (const p of t.players) {
        const f = kickoffSpot(p, t === team);
        p.pos = t.toWorld(f);
        p.vel = { x: 0, y: 0 };
        p.wish = { x: 0, y: 0 };
        p.facing = t.attackDir === 1 ? 0 : Math.PI;
        p.setState('run');
        p.noTouch = 0;
      }
    }
    const taker = team.players[9];
    this.restart = { kind: 'kickoff', team, spot: { x: 0, y: 0 }, taker, ready: false, readyAt: 0 };
    this.setPhase('restart');
  }

  /** Walk the taker to the ball; once there, give it to them. */
  private updateRestart(): void {
    const r = this.restart;
    const t = r.taker;
    if (r.ready) return;
    const stand = this.takerStand(r);
    const d = dist(t.pos, stand);
    const go = sub(stand, t.pos);
    t.wish = d > 0.3 ? clampLen({ x: go.x / 2, y: go.y / 2 }, 1) : { x: 0, y: 0 };
    const minWait = r.kind === 'kickoff' ? 1.0 : 0;
    if ((d < 0.5 || this.phaseTime > MATCH.restartWalkTimeout) && this.phaseTime >= minWait) {
      t.pos = { ...stand };
      t.vel = { x: 0, y: 0 };
      t.facing = angleOf(this.restartFacing(r));
      r.ready = true;
      r.readyAt = this.phaseTime;
      const b = this.ball;
      b.owner = t;
      b.held = r.kind === 'throwin';
      b.lastTouch = t;
      if (r.kind === 'kickoff') this.events.push({ type: 'whistle', long: false });
    }
  }

  private takerStand(r: Restart): V2 {
    const f = this.restartFacing(r);
    // on the line, so the ball in their hands is (just) back in play when it's released
    if (r.kind === 'throwin') return { x: r.spot.x, y: Math.sign(r.spot.y) * (PITCH.halfWidth - 0.15) };
    return { x: r.spot.x - f.x * 0.5, y: r.spot.y - f.y * 0.5 };
  }

  /** The natural way to face for a restart: into the pitch, or upfield. */
  private restartFacing(r: Restart): V2 {
    switch (r.kind) {
      case 'kickoff': return { x: r.team.attackDir, y: 0 };
      case 'throwin': return norm({ x: r.team.attackDir * 0.5, y: -Math.sign(r.spot.y) });
      case 'corner': return norm({ x: -Math.sign(r.spot.x) * 0.3, y: -Math.sign(r.spot.y) });
      case 'goalkick': return { x: r.team.attackDir, y: 0 };
      case 'penalty': return norm(sub({ x: r.team.attackDir * PITCH.halfLength, y: 0 }, r.spot));
      case 'freekick': {
        const goal = { x: r.team.attackDir * PITCH.halfLength, y: 0 };
        return dist(goal, r.spot) < 35 ? norm(sub(goal, r.spot)) : { x: r.team.attackDir, y: 0 };
      }
    }
  }

  isLockedTaker(p: Player): boolean {
    return this.phase === 'restart' && this.restart.ready && this.restart.taker === p;
  }

  /** A taker in place can turn to aim, but not walk off with the ball. */
  private keepRestartTakerStill(): void {
    if (this.phase !== 'restart') return;
    const r = this.restart;
    // the human's player on the other side has to respect the rules too (the CPU does it in its AI)
    for (const team of this.teams) {
      const c = team.controlled;
      if (!team.human || !c || team === r.team) continue;
      if (r.kind === 'penalty' && c.isKeeper) {
        // on the line until it's kicked
        c.pos.x = -team.attackDir * (PITCH.halfLength - 0.3);
        c.pos.y = clamp(c.pos.y, -PITCH.goalHalfWidth + 0.3, PITCH.goalHalfWidth - 0.3);
        continue;
      }
      const keep = r.kind === 'throwin' ? 3 : r.kind === 'kickoff' ? 0 : REFEREE.distance;
      const from = sub(c.pos, r.spot);
      const l = len(from);
      if (l < keep) c.pos = add(r.spot, scale(l > 0.1 ? scale(from, 1 / l) : { x: -team.attackDir, y: 0 }, keep));
    }
    if (!r.ready) return;
    const t = r.taker;
    t.vel = { x: 0, y: 0 };
    if (r.kind === 'throwin') t.pos = this.takerStand(r);
    else {
      const d = t.dir;
      t.pos = { x: r.spot.x - d.x * 0.5, y: r.spot.y - d.y * 0.5 };
    }
  }

  // ───────────────────────────────────────────────────────────────────────────── bodies

  private updateStates(): void {
    for (const p of this.allPlayers) {
      if (p.state === 'slide' && p.stateTime > PLAYER.slideTime) {
        p.setState('down');
        this.downFor.set(p, PLAYER.slideGetUp);
      } else if (p.state === 'dive' && p.stateTime > KEEPER.diveTime) {
        p.setState('down');
        this.downFor.set(p, KEEPER.diveRecover);
      } else if (p.state === 'down' && p.stateTime > (this.downFor.get(p) ?? 0.5)) {
        p.setState('run');
      }
      if (p.state === 'celebrate' && this.phase !== 'goal') p.setState('run');

      const L = PITCH.halfLength + 3, W = PITCH.halfWidth + 3;
      p.pos.x = clamp(p.pos.x, -L, L);
      p.pos.y = clamp(p.pos.y, -W, W);
      if (this.ball.owner === p && this.ball.held && p.isKeeper) {
        // the ball stays in the hands only inside the box
        const gx = -p.team.attackDir * PITCH.halfLength;
        const lo = Math.min(gx, gx + p.team.attackDir * (PITCH.penaltyDepth - 0.5));
        const hi = Math.max(gx, gx + p.team.attackDir * (PITCH.penaltyDepth - 0.5));
        p.pos.x = clamp(p.pos.x, lo + 0.4, hi - 0.4);
        p.pos.y = clamp(p.pos.y, -PITCH.penaltyHalfWidth + 0.5, PITCH.penaltyHalfWidth - 0.5);
      }
    }
  }

  /** Players are solid: push overlapping pairs apart. */
  private separatePlayers(): void {
    const ps = this.allPlayers;
    const min = PLAYER.radius * 2;
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i], b = ps[j];
        const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y;
        const d = Math.hypot(dx, dy);
        if (d >= min || d < 1e-6) continue;
        const push = (min - d) / 2;
        const nx = dx / d, ny = dy / d;
        a.pos.x -= nx * push; a.pos.y -= ny * push;
        b.pos.x += nx * push; b.pos.y += ny * push;
      }
    }
  }

  // ───────────────────────────────────────────────────────────────────────────── queries

  /** When and where player p can first reach the ball (cached per step). */
  intercept(p: Player): Intercept {
    const cached = this.intercepts.get(p);
    if (cached) return cached;
    const b = this.ball;
    const top = p.topSpeed;
    let res: Intercept | null = null;
    if (b.owner) {
      const o = b.owner;
      const at = { x: o.pos.x + o.vel.x * 0.25, y: o.pos.y + o.vel.y * 0.25 };
      res = { t: dist(p.pos, at) / top, at };
    } else {
      const traj = this.trajectory;
      for (let i = 0; i < traj.length; i++) {
        const pt = traj[i];
        if (pt.z > PLAYER.headMax) continue;
        const t = (i + 1) / 30;
        if (dist(p.pos, pt) <= top * Math.max(0, t - 0.1) + PLAYER.controlRadius) {
          res = { t, at: { x: pt.x, y: pt.y } };
          break;
        }
      }
      if (!res) {
        const last = traj.length ? traj[traj.length - 1] : b.pos;
        res = { t: 3 + dist(p.pos, last) / top, at: { x: last.x, y: last.y } };
      }
    }
    this.intercepts.set(p, res);
    return res;
  }

  /** The predicted free-ball path for the next 3 s (1/30 s apart), empty while someone has it. */
  get ballPath(): readonly V3[] { return this.trajectory; }

  inOwnBox(p: Player, at: V2): boolean {
    const gx = -p.team.attackDir * PITCH.halfLength;
    return Math.abs(at.x - gx) < PITCH.penaltyDepth && Math.abs(at.y) < PITCH.penaltyHalfWidth;
  }
}

/** Kickoff positions in the team frame: own half, the defending side outside the centre circle. */
function kickoffSpot(p: Player, kicking: boolean): V2 {
  if (kicking && p.index === 9) return { x: -0.5, y: 0 };
  if (kicking && p.index === 10) return { x: -1.0, y: 9.5 };
  let x = Math.min(p.base.x * 0.75 - 1, -1);
  let y = p.base.y;
  const r = Math.hypot(x, y);
  if (r < PITCH.centreRadius + 0.5) {
    const k = (PITCH.centreRadius + 0.5) / Math.max(r, 0.1);
    x *= k; y *= k;
    x = Math.min(x, -1);
  }
  return { x, y };
}

