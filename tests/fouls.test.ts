import { describe, expect, it } from 'vitest';
import { Match, type PadInput } from '../src/sim/match';
import { BAD_IDEAS_UNITED, PURPLE_HEARTS } from '../src/sim/team';
import { PITCH, SIM_DT } from '../src/sim/constants';
import type { Player } from '../src/sim/player';

const idle: PadInput = { move: { x: 0, y: 0 }, fire: false };

/** A match a couple of seconds after kickoff. Home attacks +x in the first half. */
function playing(seed: number, humanSide: 0 | 1 | null = null): Match {
  const m = new Match({ seed, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide });
  for (let i = 0; i < 200; i++) m.step(SIM_DT, humanSide === 0 ? [{ move: { x: 0, y: 0 }, fire: i === 150 }, null] : []);
  return m;
}

/** Give home's #10 the ball at `at` and have away's #4 slide in from `from`. Returns the foul, if called. */
function slideOn(m: Match, at: { x: number; y: number }, from: { x: number; y: number }) {
  const carrier = m.teams[0].players[9];
  const slider = m.teams[1].players[3];
  for (const q of m.allPlayers) if (q !== carrier && q !== slider && Math.hypot(q.pos.x - at.x, q.pos.y - at.y) < 6) q.pos = { x: q.pos.x, y: q.pos.y + 12 };
  carrier.pos = { ...at }; carrier.vel = { x: 0, y: 0 }; carrier.facing = 0;
  m.ball.owner = carrier; m.ball.held = false; m.ball.place(at.x + 0.55, at.y);
  m.ball.owner = carrier;
  slider.pos = { ...from }; slider.vel = { x: 0, y: 0 };
  slider.facing = Math.atan2(at.y - from.y, at.x - from.x);
  m.startSlide(slider);
  for (let i = 0; i < 40; i++) {
    m.step(SIM_DT, []);
    const foul = m.events.find(e => e.type === 'foul');
    m.events.length = 0;
    if (foul && foul.type === 'foul') return { foul, carrier, slider, at: { ...carrier.pos } };
  }
  return { foul: null, carrier, slider, at: carrier.pos };
}

/** Skip seeds where the referee happened to miss it (he misses 1 in 10). */
function calledFoul(at: { x: number; y: number }, from: { x: number; y: number }, humanSide: 0 | 1 | null = null) {
  for (let seed = 1; seed < 10; seed++) {
    const m = playing(seed, humanSide);
    const r = slideOn(m, at, from);
    if (r.foul) return { m, ...r, foul: r.foul };
  }
  throw new Error('no foul given in 9 tries');
}

function untilRestartReady(m: Match, input: PadInput | null = null): void {
  for (let i = 0; i < 60 * 6 && !(m.phase === 'restart' && m.restart.ready); i++) m.step(SIM_DT, [input, input]);
}

describe('fouls', () => {
  it('a slide from behind that takes the man, not the ball, is a free kick where it happened', () => {
    const { m, foul, carrier, slider, at } = calledFoul({ x: 0, y: 10 }, { x: -1.3, y: 10 });
    expect(foul.by).toBe(slider);
    expect(foul.victim).toBe(carrier);
    expect(foul.penalty).toBe(false);
    expect(m.phase).toBe('dead');
    untilRestartReady(m);
    expect(m.restart.kind).toBe('freekick');
    expect(m.restart.team).toBe(m.teams[0]);
    expect(Math.hypot(m.restart.spot.x - at.x, m.restart.spot.y - at.y)).toBeLessThan(1.5);
  });

  it('a slide that wins the ball first is fair, even if the man goes over afterwards', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const m = playing(seed);
      const r = slideOn(m, { x: 0, y: 10 }, { x: 2.2, y: 10 });
      expect(r.foul).toBeNull();
    }
  });

  it('in the box it is a penalty: on the spot, everyone else out of the box when it is taken', () => {
    const { m, foul } = calledFoul({ x: 46, y: 4 }, { x: 44.7, y: 4 });
    expect(foul.penalty).toBe(true);
    untilRestartReady(m);
    expect(m.restart.kind).toBe('penalty');
    expect(m.restart.team).toBe(m.teams[0]);
    expect(m.restart.spot.x).toBeCloseTo(PITCH.halfLength - PITCH.penaltySpot);
    expect(m.restart.spot.y).toBe(0);
    const taker = m.restart.taker;
    for (let i = 0; i < 60 * 5 && m.phase === 'restart'; i++) m.step(SIM_DT, []);
    expect(m.phase).toBe('play');
    expect(m.ball.vel.x).toBeGreaterThan(15); // struck at goal
    const inBox = m.allPlayers.filter(q => q !== taker && !q.isKeeper
      && q.pos.x > PITCH.halfLength - PITCH.penaltyDepth + 0.3 && Math.abs(q.pos.y) < PITCH.penaltyHalfWidth);
    expect(inBox.map(q => q.name)).toEqual([]);
  });
});

describe('free kicks', () => {
  it('near goal the defenders build a wall 9.15 m away, and nobody else crowds the ball', () => {
    const m = playing(3);
    const victim = m.teams[0].players[9];
    const by = m.teams[1].players[3];
    victim.pos = { x: 31, y: 3 };
    (m as unknown as { callFoul(a: Player, b: Player): void }).callFoul(by, victim);
    for (let i = 0; i < 60 * 10 && m.phase !== 'play'; i++) m.step(SIM_DT, []);
    expect(m.phase).toBe('play');
    const spot = m.restart.spot;
    const d = (q: Player) => Math.hypot(q.pos.x - spot.x, q.pos.y - spot.y);
    const wall = m.teams[1].outfield.filter(q => Math.abs(d(q) - 9.15) < 1 && q.pos.x > spot.x + 7);
    expect(wall.length).toBeGreaterThanOrEqual(3);
    expect(m.teams[1].players.filter(q => d(q) < 8.4).map(q => q.name)).toEqual([]);
  });
});

describe('your penalties', () => {
  function awardPenalty(m: Match, toHome: boolean) {
    const victim = toHome ? m.teams[0].players[9] : m.teams[1].players[9];
    const by = toHome ? m.teams[1].players[3] : m.teams[0].players[3];
    // home attacks +x in the first half
    victim.pos = toHome ? { x: 46, y: 2 } : { x: -46, y: 2 };
    (m as unknown as { callFoul(a: Player, b: Player): void }).callFoul(by, victim);
  }

  it('taking one: the stick picks the side, holding fire hits it', () => {
    const m = playing(4, 0);
    awardPenalty(m, true);
    untilRestartReady(m, idle);
    expect(m.restart.kind).toBe('penalty');
    expect(m.teams[0].controlled).toBe(m.restart.taker);
    const right: PadInput = { move: { x: 0, y: 1 }, fire: true };
    for (let i = 0; i < 25; i++) m.step(SIM_DT, [right, null]);
    m.step(SIM_DT, [{ ...right, fire: false }, null]);
    expect(m.phase).toBe('play');
    const b = m.ball;
    const crossY = b.pos.y + b.vel.y * (PITCH.halfLength - b.pos.x) / b.vel.x;
    expect(b.vel.x).toBeGreaterThan(15);
    expect(crossY).toBeGreaterThan(1.2);
    expect(crossY).toBeLessThan(PITCH.goalHalfWidth + 0.6);
  });

  it('facing one: you are in goal, stuck on the line until it is struck, and fire dives', () => {
    const m = playing(4, 1);
    awardPenalty(m, true);
    const keeper = m.teams[1].keeper;
    const step = (input: PadInput) => m.step(SIM_DT, [null, input]);
    for (let i = 0; i < 60 * 6 && m.phase !== 'restart'; i++) step(idle);
    step(idle);
    expect(m.teams[1].controlled).toBe(keeper);
    // walking out to narrow the angle isn't allowed
    for (let i = 0; i < 30; i++) step({ move: { x: -1, y: 0 }, fire: false });
    expect(keeper.pos.x).toBeGreaterThan(PITCH.halfLength - 0.5);
    for (let i = 0; i < 60 * 6 && m.phase === 'restart'; i++) step(idle);
    expect(m.phase).toBe('play');
    expect(m.teams[1].controlled).toBe(keeper);
    step({ move: { x: 0, y: -1 }, fire: true });
    expect(keeper.state).toBe('dive');
    expect(keeper.vel.y).toBeLessThan(-5);
  });
});
