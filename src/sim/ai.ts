import { KEEPER, MATCH, PITCH, REFEREE } from './constants';
import { attackGoal, laneBlocked, segmentDistance } from './kicks';
import type { Match } from './match';
import type { Player } from './player';
import type { Team } from './team';
import { angleDiff, angleOf, clamp, dist, dot, len, norm, sub, type V2 } from './vec';

/**
 * The computer's brains, for every player the human isn't steering. It only sets `wish`
 * (where to run) and calls the match's kick functions. It never moves anything directly.
 *
 * Deliberately simple and readable: a team shape that slides with the ball, one or two players
 * chasing it, and a carrier who shoots, passes or dribbles. Good enough to play against; the
 * place to make the opposition cleverer (or more entertainingly bad).
 */
export function runAI(m: Match, dt: number): void {
  for (const team of m.teams) {
    const chasers = pickChasers(m, team);
    const supporters = pickSupporters(m, team);
    for (const p of team.players) {
      if (team.human && p === team.controlled && !m.isAutopiloted(p)) continue;
      if (m.phase === 'restart' && m.restart.taker === p) { takerAI(m, p, dt); continue; }
      if (p.isKeeper) { keeperAI(m, p, dt); continue; }
      if (m.ball.owner === p) { carrierAI(m, p, dt); continue; }
      if (m.phase === 'goal') { celebrateAI(m, p, dt); continue; }
      if (m.phase === 'restart' && m.restart.kind === 'kickoff') {
        // before kickoff everyone holds their spot in their own half
        p.wish = { x: 0, y: 0 };
        p.turnTowards(angleOf(sub(m.ball.pos, p.pos)), dt);
        continue;
      }
      if (m.phase !== 'play') { moveTo(m, p, shapeSpot(m, p), m.wallSpot(p) ? 1 : 0.6, dt); continue; }
      const wall = m.wallSpot(p);
      if (wall) { moveTo(m, p, wall, 1, dt); continue; }
      if (chasers.has(p)) chase(m, p, dt);
      else if (supporters.has(p)) moveTo(m, p, supportSpot(m, p), 1, dt);
      else moveTo(m, p, shapeSpot(m, p), 1, dt);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────── moving

/** Run towards `target`, easing off when close; stand facing the ball once there. */
function moveTo(m: Match, p: Player, target: V2, maxFrac: number, dt: number): void {
  const d = sub(target, p.pos);
  const l = len(d);
  if (l < 0.4) {
    p.wish = { x: 0, y: 0 };
    p.turnTowards(angleOf(sub(m.ball.pos, p.pos)), dt);
    return;
  }
  const frac = Math.min(maxFrac, 0.15 + l / 3);
  p.wish = { x: (d.x / l) * frac, y: (d.y / l) * frac };
}

/**
 * Where a player stands in the team's shape: the formation spot, slid up/down and across with the
 * ball, pushed up when we have it, dropped back when we don't.
 */
function shapeSpot(m: Match, p: Player): V2 {
  const team = p.team;
  const ball = team.toFrame(m.ball.pos);
  const ours = m.ball.owner?.team === team;
  const L = PITCH.halfLength;

  // each unit holds a line that moves with the ball (team frame, ball.x from -52.5 to 52.5);
  // the formation spot only adds its small offset within the unit
  const line = ours ? UNIT_LINES.attack[p.role] : UNIT_LINES.defend[p.role];
  let x = line.at0 + ball.x * line.follow + (p.base.x - ROLE_BASE_X[p.role]);
  let y = p.base.y + (ball.y - p.base.y) * 0.25;

  if (ours) {
    // attacking: forwards play just in front of the last defender, wide midfielders push on,
    // so there is always someone further forward to pass to
    const lastDefender = Math.max(...m.opponent(team).outfield.map(o => team.toFrame(o.pos).x));
    if (p.role === 'FW') x = Math.max(ball.x + 3, Math.min(lastDefender - 2.5, ball.x + 25));
    if (p.role === 'MF' && Math.abs(p.base.y) > 15) x = Math.max(x, ball.x + 6);
  } else if (p.role === 'DF') {
    // defending: never let the line drop deeper than the ball needs, nor sit on the goal line
    x = Math.min(x, ball.x + 4);
  }
  x = clamp(x, -L + 7, L - 8);
  y = clamp(y, -PITCH.halfWidth + 2, PITCH.halfWidth - 2);

  let spot = team.toWorld({ x, y });

  // a keeper holding the ball gets room to kick it: nobody stands in the way
  const b = m.ball;
  if (b.held && b.owner && b.owner.team !== team) {
    const from = sub(spot, b.owner.pos);
    const l = len(from);
    if (l < KEEPER_ROOM) {
      const n = l > 0.1 ? { x: from.x / l, y: from.y / l } : { x: -b.owner.team.attackDir, y: 0 };
      spot = { x: b.owner.pos.x + n.x * KEEPER_ROOM, y: b.owner.pos.y + n.y * KEEPER_ROOM };
    }
  }

  // a penalty: everyone but the taker and the keepers waits outside the box and the arc
  if (m.phase === 'restart' && m.restart.kind === 'penalty') {
    const r = m.restart;
    const end = Math.sign(r.spot.x);
    const edge = end * (PITCH.halfLength - PITCH.penaltyDepth - 1.5);
    if ((spot.x - edge) * end > 0) spot = { x: edge, y: spot.y };
    const from = sub(spot, r.spot);
    if (len(from) < REFEREE.distance + 0.5) {
      const l = Math.max(len(from), 0.1);
      spot = { x: r.spot.x + (from.x / l) * (REFEREE.distance + 0.5), y: r.spot.y + (from.y / l) * (REFEREE.distance + 0.5) };
      if ((spot.x - edge) * end > 0) spot = { x: edge, y: spot.y };
    }
    return spot;
  }

  // at restarts the other side keeps its distance (and the wall lines up)
  const wall = m.wallSpot(p);
  if (wall) return wall;
  if (m.phase === 'restart' && m.restart.team !== team) {
    const keep = m.restart.kind === 'throwin' ? 3 : REFEREE.distance;
    const from = sub(spot, m.restart.spot);
    const l = len(from);
    if (l < keep) {
      const n = l > 0.1 ? { x: from.x / l, y: from.y / l } : { x: -team.attackDir, y: 0 };
      spot = { x: m.restart.spot.x + n.x * keep, y: m.restart.spot.y + n.y * keep };
    }
    // goal kick: everyone on the other side waits outside the penalty area
    if (m.restart.kind === 'goalkick') {
      const dir = m.restart.team.attackDir;
      const boxEdge = -dir * PITCH.halfLength + dir * (PITCH.penaltyDepth + 1.5);
      if ((spot.x - boxEdge) * dir < 0 && Math.abs(spot.y) < PITCH.penaltyHalfWidth + 1.5) spot = { x: boxEdge, y: spot.y };
    }
  }
  return spot;
}

/**
 * Where each unit stands, as a line in the team frame: x = at0 + ball.x × follow.
 * Defending with the ball 35 m from our goal (ball.x = -17.5 … -30) the back line sits around the
 * edge of the box, not on the goal line.
 */
const UNIT_LINES = {
  defend: {
    GK: { at0: -50, follow: 0 },
    DF: { at0: -30, follow: 0.33 },
    MF: { at0: -16, follow: 0.45 },
    FW: { at0: -3, follow: 0.4 },
  },
  attack: {
    GK: { at0: -50, follow: 0 },
    DF: { at0: -18, follow: 0.5 },
    MF: { at0: -4, follow: 0.6 },
    FW: { at0: 8, follow: 0.6 },
  },
} as const;

/** average formation x per unit (4-4-2), so each player keeps their offset within the unit */
const ROLE_BASE_X = { GK: -50, DF: -37, MF: -21, FW: -5.5 } as const;

/** how far opponents stay from a keeper holding the ball */
const KEEPER_ROOM = 6;

/** Who goes for the ball: the quickest to it, plus a second when it's near our goal. */
function pickChasers(m: Match, team: Team): Set<Player> {
  const out = new Set<Player>();
  if (m.phase !== 'play') return out;
  const b = m.ball;
  if (b.owner?.team === team) return out;
  if (!b.owner && b.passTarget?.team === team) {
    if (!(team.human && b.passTarget === team.controlled) || m.isAutopiloted(b.passTarget)) out.add(b.passTarget);
    return out;
  }
  if (team.human) {
    // the human chases, but never alone: the quickest teammate they aren't steering helps out,
    // pressing the carrier, or racing for a loose ball they could actually win
    const ctl = team.controlled && !m.isAutopiloted(team.controlled) ? team.controlled : null;
    const helper = team.outfield
      .filter(q => q !== ctl && q.canAct)
      .map(p => ({ p, t: m.intercept(p).t }))
      .sort((a, c) => a.t - c.t)[0];
    if (!helper) return out;
    const ctlT = ctl ? m.intercept(ctl).t : Infinity;
    if (b.owner || helper.t < ctlT + 0.6) out.add(helper.p);
    if (!ctl && team.controlled && team.controlled !== helper.p) out.add(team.controlled); // on autopilot: keep at it
    return out;
  }

  const ranked = team.outfield
    .map(p => ({ p, t: m.intercept(p).t }))
    .sort((a, c) => a.t - c.t);
  if (ranked[0]) out.add(ranked[0].p);
  const ballFrame = team.toFrame(b.pos);
  if (ranked[1] && b.owner && ballFrame.x < -15) out.add(ranked[1].p);
  return out;
}

/** When we have the ball, the two defenders/midfielders nearest the carrier come and offer themselves. */
function pickSupporters(m: Match, team: Team): Set<Player> {
  const out = new Set<Player>();
  const o = m.ball.owner;
  if (m.phase !== 'play' || !o || o.team !== team || m.ball.held) return out;
  team.outfield
    .filter(q => q !== o && q.canAct && q.role !== 'FW') // forwards stay up there to finish things
    .sort((a, c) => dist(a.pos, o.pos) - dist(c.pos, o.pos))
    .slice(0, 2)
    .forEach(q => out.add(q));
  return out;
}

const supportMemory = new WeakMap<Player, { at: V2; until: number }>();

/**
 * Somewhere near our place in the shape where the carrier can actually find us: a clear lane,
 * a bit of space, not on top of a teammate, and forward if possible. Re-thought every ~0.6 s.
 */
function supportSpot(m: Match, p: Player): V2 {
  const carrier = m.ball.owner;
  if (!carrier) return shapeSpot(m, p); // just passed it, this very step
  const cached = supportMemory.get(p);
  if (cached && m.time < cached.until) return cached.at;
  const team = p.team;
  const opponents = m.opponent(team).players;
  const base = team.toFrame(shapeSpot(m, p));
  const cf = team.toFrame(carrier.pos);
  let best = team.toWorld(base);
  let bestScore = -Infinity;
  for (let dx = -8; dx <= 12; dx += 4) {
    for (let dy = -8; dy <= 8; dy += 4) {
      const f = {
        x: clamp(base.x + dx, -PITCH.halfLength + 4, PITCH.halfLength - 3),
        y: clamp(base.y + dy, -PITCH.halfWidth + 2, PITCH.halfWidth - 2),
      };
      const at = team.toWorld(f);
      const d = dist(at, carrier.pos);
      let open = 8;
      for (const o of opponents) open = Math.min(open, dist(o.pos, at));
      let score = open;
      if (laneBlocked(carrier.pos, at, opponents, 1.8)) score -= 10;
      if (d < 9) score -= (9 - d) * 1.5;
      if (d > 24) score -= (d - 24) * 0.5;
      score += (f.x - cf.x) * 0.12;                 // ahead of the ball is more useful
      score -= Math.hypot(dx, dy) * 0.12;           // but don't wander far from our job
      for (const q of team.outfield) if (q !== p && q !== carrier && dist(q.pos, at) < 5) score -= 3;
      score += m.rng.range(0, 0.5);
      if (score > bestScore) { bestScore = score; best = at; }
    }
  }
  supportMemory.set(p, { at: best, until: m.time + m.rng.range(0.5, 0.8) });
  return best;
}

/** When each defender will next lunge at the carrier (match time in seconds), and until when. */
/** Each defender's lunge timer (match.time seconds), reset whenever the carrier changes. */
const lunges = new WeakMap<Player, { carrier: Player; next: number; until: number }>();

function chase(m: Match, p: Player, dt: number): void {
  const b = m.ball;
  // a keeper with the ball in their hands can't be challenged: back off and wait
  if (b.held) { moveTo(m, p, shapeSpot(m, p), 1, dt); return; }
  if (b.owner && b.owner.team !== p.team) {
    // jockey: hold a couple of metres goal-side, then pick a moment to go in for it
    const o = b.owner;
    const ownGoal = { x: -p.team.attackDir * PITCH.halfLength, y: 0 };
    const goalSide = norm(sub(ownGoal, o.pos));
    const d = dist(p.pos, b.pos);
    const now = m.time;
    const patience = 1.4 - p.skills.tackling; // better tacklers go in sooner
    let l = lunges.get(p);
    if (!l || l.carrier !== o) {
      l = { carrier: o, next: now + m.rng.range(0.4, 1.0) * patience, until: 0 };
      lunges.set(p, l);
    }
    // a carrier who just stands there gets closed down quicker
    if (o.speed < 1.5) l.next = Math.min(l.next, now + 0.35 * patience);
    if (now >= l.until && d < 3 && now >= l.next) {
      l.until = now + 0.5;
      l.next = l.until + m.rng.range(0.6, 1.4) * patience;
    }
    const lunging = now < l.until;
    const facingBall = Math.abs(angleDiff(p.facing, angleOf(sub(b.pos, p.pos)))) < 0.5;
    const behind = dot(o.dir, norm(sub(p.pos, o.pos))) < -0.3; // that would be a foul
    if (!b.held && !behind && d > 1 && d < 2.4 && facingBall && p.speed > 3
      && m.rng.chance(dt * 0.35 * (0.3 + p.skills.tackling))) {
      m.startSlide(p);
      return;
    }
    const stand = lunging ? 0 : 1.8;
    const target = { x: o.pos.x + goalSide.x * stand + o.vel.x * 0.25, y: o.pos.y + goalSide.y * stand + o.vel.y * 0.25 };
    if (lunging) moveTo(m, p, b.pos, 1, dt);
    else moveTo(m, p, target, 1, dt);
    return;
  }
  const at = m.intercept(p).at;
  const d = sub(at, p.pos);
  const l = len(d);
  p.wish = l > 0.05 ? { x: d.x / l, y: d.y / l } : { x: 0, y: 0 };
}

function celebrateAI(m: Match, p: Player, dt: number): void {
  const ev = [...m.events].reverse().find(e => e.type === 'goal');
  const scorer = ev && ev.type === 'goal' ? ev.scorer : null;
  if (p.state === 'celebrate' && scorer && scorer.team === p.team) {
    if (p === scorer) {
      // off to the corner flag
      const corner = { x: Math.sign(p.pos.x || 1) * (PITCH.halfLength - 2), y: Math.sign(p.pos.y || 1) * (PITCH.halfWidth - 2) };
      moveTo(m, p, corner, 1, dt);
    } else {
      moveTo(m, p, scorer.pos, 0.9, dt);
    }
    return;
  }
  moveTo(m, p, shapeSpot(m, p), 0.4, dt);
}

// ─────────────────────────────────────────────────────────────────────────────── on the ball

function memory(m: Match, p: Player): { next: number; dir: V2 } {
  let mem = m.aiMemory.get(p);
  if (!mem) { mem = { next: 0, dir: { x: p.team.attackDir, y: 0 } }; m.aiMemory.set(p, mem); }
  return mem;
}

/** The carrier: shoot when it's on, pass when pressed or someone's free ahead, else dribble. */
function carrierAI(m: Match, p: Player, dt: number): void {
  const mem = memory(m, p);
  mem.next -= dt;
  const team = p.team;
  const f = team.toFrame(p.pos);
  const goal = attackGoal(p);
  const dGoal = dist(p.pos, goal);
  const opponents = m.opponent(team).players;

  let nearest = Infinity;
  for (const o of opponents) nearest = Math.min(nearest, dist(o.pos, p.pos));

  if (mem.next <= 0) {
    mem.next = m.rng.range(0.15, 0.3);

    // shoot when it's on
    if (dGoal < 31 && Math.abs(f.y) < 20) {
      const chance = dGoal < 14 ? 0.8 : dGoal < 21 ? 0.45 : 0.14;
      if (m.rng.chance(chance)) { m.shoot(p); return; }
    }

    // out wide near the byline: cross it in
    if (f.x > PITCH.halfLength - 20 && Math.abs(f.y) > 13) {
      const spot = team.toWorld({ x: PITCH.halfLength - PITCH.penaltySpot, y: 0 });
      const target = team.outfield
        .filter(q => q !== p && team.toFrame(q.pos).x > PITCH.halfLength - 22)
        .sort((a, c) => dist(a.pos, spot) - dist(c.pos, spot))[0];
      if (target && m.rng.chance(0.5)) { m.cross(p, target); return; }
    }

    // who is in our way, and how close?
    const ahead = { x: team.attackDir, y: 0 };
    let blocker = Infinity;
    for (const o of opponents) {
      const to = sub(o.pos, p.pos);
      const d = len(to);
      if (d < 8 && (to.x * ahead.x) / Math.max(d, 0.01) > 0.3) blocker = Math.min(blocker, d);
    }
    // one defender in the way: usually take them on. Two close by: get rid of it.
    let close = 0;
    for (const o of opponents) if (dist(o.pos, p.pos) < 4) close++;
    const pressed = nearest < 1.1 || (blocker < 1.6 && (close >= 2 || m.rng.chance(0.3)));

    // closed down within range: have a go rather than recycle it
    if (pressed && dGoal < 30 && Math.abs(f.y) < 22 && m.rng.chance(0.6)) { m.shoot(p); return; }

    // a forward ahead of us with space behind the defence: slide it through for them to run onto
    if (m.rng.chance(pressed ? 0.6 : 0.35)) {
      const through = throughBall(m, p);
      if (through) { m.passToPoint(p, through.to, through.runner); return; }
    }

    const option = bestPass(m, p);
    if (option && ((pressed && option.score > -0.3) || (option.forward > 5 && option.score > 0.6 && m.rng.chance(0.12)))) {
      m.pass(p, option.player);
      return;
    }
    if (pressed && f.x < -30) {
      // in trouble near our own goal: get rid of it
      m.boot(p, team.toWorld({ x: 5, y: f.y > 0 ? 25 : -25 }));
      return;
    }

    // dribble: into the most open space in a fan of directions towards goal
    const toGoal = angleOf(sub(team.toWorld({ x: PITCH.halfLength, y: clamp(f.y * 0.5, -8, 8) }), p.pos));
    let bestDir = mem.dir;
    let bestScore = -Infinity;
    for (let a = -75; a <= 75; a += 15) {
      const ang = toGoal + (a * Math.PI) / 180;
      const d = { x: Math.cos(ang), y: Math.sin(ang) };
      const probe = { x: p.pos.x + d.x * 5, y: p.pos.y + d.y * 5 };
      let open = 6;
      for (const o of opponents) open = Math.min(open, dist(o.pos, probe));
      let score = open + Math.cos((a * Math.PI) / 180) * 6;
      if (Math.abs(probe.y) > PITCH.halfWidth - 3) score -= 6; // don't run it out of play
      score += (d.x * mem.dir.x + d.y * mem.dir.y) * 0.8;       // keep going the same way: no dithering
      if (score > bestScore) { bestScore = score; bestDir = d; }
    }
    const dir = bestDir;
    mem.dir = norm(dir);
  }
  p.wish = mem.dir;
}

/** The most promising teammate to pass to, with a score (higher = better), or null. */
function bestPass(m: Match, p: Player): { player: Player; score: number; forward: number } | null {
  const team = p.team;
  const opponents = m.opponent(team).players;
  const from = team.toFrame(p.pos);
  let best: { player: Player; score: number; forward: number } | null = null;
  for (const q of team.players) {
    if (q === p || q.isKeeper) continue;
    const d = dist(p.pos, q.pos);
    if (d < 5 || d > 45) continue;
    const forward = team.toFrame(q.pos).x - from.x;
    const progress = forward / 30;
    const marked = forward > 8 ? 1.6 : 2.5; // into a forward's feet with a defender behind is fine
    let open = 8;
    for (const o of opponents) open = Math.min(open, dist(o.pos, q.pos));
    const blocked = laneBlocked(p.pos, q.pos, opponents);
    if (open < marked) continue; // marked: not an option
    const score = progress + (open / 8) * 0.8 - d / 60 - (blocked ? (d > 20 ? 0.3 : 1.0) : 0);
    if (!best || score > best.score) best = { player: q, score, forward };
  }
  return best;
}

/**
 * A through ball: a point a few metres beyond a forward who is ahead of the carrier, in space no
 * defender is near. The forward runs onto it. null when there's no such ball on.
 */
function throughBall(m: Match, p: Player): { to: V2; runner: Player } | null {
  const team = p.team;
  const from = team.toFrame(p.pos);
  const opponents = m.opponent(team).players;
  let best: { to: V2; runner: Player; score: number } | null = null;
  for (const q of team.outfield) {
    if (q === p || q.role === 'DF') continue;
    const f = team.toFrame(q.pos);
    if (f.x < from.x + 6) continue;
    for (const ahead of [6, 10]) {
      const tf = { x: Math.min(f.x + ahead, PITCH.halfLength - 7), y: clamp(f.y * 0.85, -PITCH.halfWidth + 4, PITCH.halfWidth - 4) };
      const to = team.toWorld(tf);
      let space = 99;
      for (const o of opponents) if (!o.isKeeper) space = Math.min(space, dist(o.pos, to));
      const keeper = m.opponent(team).keeper;
      if (dist(keeper.pos, to) < 6) continue; // the keeper would just pick it up
      // the runner must get there before any defender
      const runnerT = dist(q.pos, to) / q.topSpeed;
      const defT = Math.min(...opponents.filter(o => !o.isKeeper).map(o => dist(o.pos, to) / o.topSpeed));
      if (space < 3 || runnerT > defT + 0.3) continue;
      const score = tf.x + space;
      if (!best || score > best.score) best = { to, runner: q, score };
    }
  }
  return best;
}

/** Restart takers: wait a beat, then play it to the best option. */
function takerAI(m: Match, p: Player, dt: number): void {
  const r = m.restart;
  if (!r.ready) return; // the match walks the taker to the ball
  if (r.team.human && !p.isKeeper) return; // the human takes it
  if (m.phaseTime - r.readyAt < MATCH.aiRestartDelay) return;
  const team = p.team;

  if (r.kind === 'kickoff') {
    const mids = team.players.filter(q => q.role === 'MF');
    const q = mids.sort((a, c) => dist(a.pos, p.pos) - dist(c.pos, p.pos))[0];
    m.pass(p, q);
    return;
  }
  if (r.kind === 'corner') {
    // a cross: to whoever is nearest the penalty spot
    const spot = team.toWorld({ x: PITCH.halfLength - PITCH.penaltySpot, y: 0 });
    const q = team.outfield.filter(o => o !== p).sort((a, c) => dist(a.pos, spot) - dist(c.pos, spot))[0];
    m.pass(p, q);
    return;
  }
  if (r.kind === 'penalty') {
    // a moment to compose themselves, and for everyone to leave the box (a few seconds at most)
    if (m.phaseTime - r.readyAt < 1.2) return;
    const end = Math.sign(r.spot.x);
    const crowded = m.allPlayers.some(o => o !== p && !o.isKeeper
      && (o.pos.x - end * (PITCH.halfLength - PITCH.penaltyDepth)) * end > 0 && Math.abs(o.pos.y) < PITCH.penaltyHalfWidth);
    if (crowded && m.phaseTime - r.readyAt < 4) return;
    m.penaltyShot(p);
    return;
  }
  const option = bestPass(m, p);
  if (r.kind === 'freekick') {
    // wait for the other side to back off (not forever)
    const close = m.opponent(team).players.some(o => dist(o.pos, r.spot) < REFEREE.distance - 0.7);
    if ((close || !m.wallReady) && m.phaseTime - r.readyAt < REFEREE.freeKickWait) return;
    const goal = attackGoal(p);
    const dGoal = dist(p.pos, goal);
    const angle = Math.abs(goal.y - p.pos.y) / Math.max(1, Math.abs(goal.x - p.pos.x));
    if (dGoal < 30 && angle < 1.2 && m.rng.chance(0.6)) { m.freeKickShot(p); return; }
    if (option) { m.pass(p, option.player); return; }
    m.boot(p, team.toWorld({ x: team.toFrame(p.pos).x + 30, y: m.rng.range(-20, 20) }));
    return;
  }
  if (r.kind === 'goalkick') {
    // wait (up to 3 s) until the other side has left the penalty area
    const boxEdge = -team.attackDir * PITCH.halfLength + team.attackDir * PITCH.penaltyDepth;
    const crowded = m.opponent(team).players.some(o =>
      (o.pos.x - boxEdge) * team.attackDir < 0 && Math.abs(o.pos.y) < PITCH.penaltyHalfWidth);
    if (crowded && m.phaseTime - r.readyAt < 3) return;
    keeperDistribute(m, p);
    return;
  }
  // throw-in: the nearest teammate who isn't marked
  const near = team.outfield
    .filter(o => o !== p && dist(o.pos, p.pos) < 22)
    .sort((a, c) => dist(a.pos, p.pos) - dist(c.pos, p.pos));
  const q = near.find(o => !laneBlocked(p.pos, o.pos, m.opponent(team).players)) ?? near[0] ?? option?.player;
  if (q) m.pass(p, q);
  void dt;
}

// ─────────────────────────────────────────────────────────────────────────────── keepers

/**
 * The keeper gets rid of it (goal kick, or after a catch): a long ball to whoever upfield has the
 * most space around them, because the opposition waits at the edge of the box for anything short.
 */
function keeperDistribute(m: Match, k: Player): void {
  const team = k.team;
  const opponents = m.opponent(team).players;
  const openness = (q: Player) => Math.min(12, ...opponents.map(o => dist(o.pos, q.pos)));

  let best: Player | null = null;
  let bestScore = -Infinity;
  for (const q of team.outfield) {
    const d = dist(q.pos, k.pos);
    if (d < 25 || d > 65) continue;
    const score = openness(q) - Math.abs(d - 45) / 8 + m.rng.range(0, 1.5);
    if (score > bestScore) { bestScore = score; best = q; }
  }
  if (best) { m.pass(k, best); return; }
  // nobody upfield: a short one to a defender who is properly free, else just launch it
  const free = team.outfield.find(q => dist(q.pos, k.pos) < 25 && openness(q) > 10 && !laneBlocked(k.pos, q.pos, opponents, 4));
  if (free) m.pass(k, free);
  else m.boot(k, team.toWorld({ x: 0, y: m.rng.range(-22, 22) }));
}

function keeperAI(m: Match, k: Player, dt: number): void {
  const team = k.team;
  const b = m.ball;
  const gx = -team.attackDir * PITCH.halfLength;
  const goal = { x: gx, y: 0 };

  if (b.owner === k) {
    const mem = memory(m, k);
    k.wish = { x: 0, y: 0 };
    k.turnTowards(team.attackDir === 1 ? 0 : Math.PI, dt);
    if (b.held) {
      mem.next -= dt;
      if (mem.next > 0 || m.phase !== 'play') return;
    }
    keeperDistribute(m, k);
    return;
  }
  if (k.state !== 'run') return;
  if (m.phase !== 'play') {
    const facingPenalty = m.phase === 'restart' && m.restart.kind === 'penalty' && m.restart.team !== team;
    moveTo(m, k, { x: gx + team.attackDir * (facingPenalty ? 0.3 : 1.0), y: 0 }, 0.6, dt);
    return;
  }

  // facing a penalty: no time to react, so pick a side as it's struck (and sometimes read it)
  const pk = m.livePenalty;
  if (pk && pk.taker.team !== team) {
    if (m.time - pk.at > 0.1) return; // committed: standing (or diving) where they guessed
    let y: number;
    if (m.rng.chance(0.1 + 0.15 * k.skills.keeping) && Math.abs(b.vel.x) > 1) {
      y = b.pos.y + b.vel.y * (gx - b.pos.x) / b.vel.x;
    } else {
      const r = m.rng.next();
      y = r < 0.4 ? -2.6 : r < 0.8 ? 2.6 : 0;
    }
    if (Math.abs(y) > 1) m.dive(k, norm({ x: team.attackDir * 0.15, y: Math.sign(y) }));
    return;
  }

  // a shot coming? find where the ball crosses our goal line
  if (!b.owner && Math.sign(b.vel.x) === -team.attackDir && Math.abs(b.vel.x) > 4) {
    const path = m.ballPath;
    for (let i = 0; i < path.length; i++) {
      const pt = path[i];
      if (Math.abs(pt.x) < PITCH.halfLength - 0.6) continue;
      if (Math.sign(pt.x) !== Math.sign(gx)) break;
      const t = (i + 1) / 30;
      if (Math.abs(pt.y) < PITCH.goalHalfWidth + 0.8 && pt.z < KEEPER.maxCatchHeight) {
        const target = { x: gx + team.attackDir * 0.6, y: clamp(pt.y, -PITCH.goalHalfWidth, PITCH.goalHalfWidth) };
        const need = dist(k.pos, target);
        if (need > k.topSpeed * 0.8 * t + KEEPER.reach && need < 4.5 && t < 0.9) {
          m.dive(k, norm(sub(target, k.pos)));
          return;
        }
        moveTo(m, k, target, 1, dt);
        return;
      }
      break;
    }
  }

  // a loose ball in the box we'll clearly get to first: come and claim it
  if (!b.owner && m.inOwnBox(k, b.pos)) {
    const mine = m.intercept(k).t;
    const theirs = Math.min(...m.opponent(team).outfield.map(o => m.intercept(o).t));
    const friend = Math.min(...team.outfield.map(o => m.intercept(o).t));
    if (mine + 0.25 < theirs && mine < friend + 0.5) {
      moveTo(m, k, m.intercept(k).at, 1, dt);
      return;
    }
  }

  // one on one: rush the attacker
  if (b.owner && b.owner.team !== team && m.inOwnBox(k, b.pos) && dist(b.pos, goal) < 14) {
    const s = segmentDistance(goal, b.owner.pos, k.pos);
    moveTo(m, k, s.d < 2 ? b.pos : { x: (goal.x + b.pos.x) / 2, y: (goal.y + b.pos.y) / 2 }, 1, dt);
    return;
  }

  // otherwise: on the line between the ball and the middle of the goal, a few metres out
  const toBall = sub(b.pos, goal);
  const d = len(toBall);
  const off = clamp(d * 0.1, 0.8, 4);
  const n = d > 0.1 ? { x: toBall.x / d, y: toBall.y / d } : { x: team.attackDir, y: 0 };
  const spot = { x: goal.x + n.x * off, y: clamp(goal.y + n.y * off, -PITCH.goalHalfWidth, PITCH.goalHalfWidth) };
  moveTo(m, k, spot, 0.9, dt);
}
