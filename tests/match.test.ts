import { describe, expect, it } from 'vitest';
import { Match } from '../src/sim/match';
import { BAD_IDEAS_UNITED, PURPLE_HEARTS } from '../src/sim/team';
import { SIM_DT } from '../src/sim/constants';
import { laneBlocked } from '../src/sim/kicks';

function cpuMatch(seed: number, halfSeconds = 150) {
  const m = new Match({ seed, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: null, halfSeconds });
  const counts: Record<string, number> = {};
  let steps = 0;
  while (m.phase !== 'fulltime' && steps < 60 * 60 * 20) {
    m.step(SIM_DT, []);
    for (const e of m.events) counts[e.type] = (counts[e.type] ?? 0) + 1;
    m.events.length = 0;
    steps++;
    const b = m.ball.pos;
    if (!Number.isFinite(b.x + b.y + b.z)) throw new Error(`ball NaN at step ${steps}`);
    for (const p of m.allPlayers) if (!Number.isFinite(p.pos.x + p.pos.y)) throw new Error(`player NaN at step ${steps}`);
  }
  return { m, counts, steps };
}

describe('a CPU vs CPU match', () => {
  it('plays to full time without breaking, with kicks, restarts and the odd goal', () => {
    const { m, counts } = cpuMatch(7);
    expect(m.phase).toBe('fulltime');
    expect(m.half).toBe(2);
    expect(counts.kick).toBeGreaterThan(100);
    expect(counts.halftime).toBe(1);
  });

  it('is deterministic for a seed', () => {
    const a = cpuMatch(3, 30), b = cpuMatch(3, 30);
    expect(a.steps).toBe(b.steps);
    expect(a.m.ball.pos).toEqual(b.m.ball.pos);
    expect(a.counts).toEqual(b.counts);
  });
});

describe('restarts', () => {
  /** put the ball out of play by hand and step until play resumes */
  function forceOut(humanSide: 0 | 1 | null, where: { x: number; y: number }, lastTouchSide: 0 | 1, fire = false) {
    const m = new Match({ seed: 5, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide });
    // (a human side takes its kickoff with a tap)
    for (let i = 0; i < 200; i++) m.step(SIM_DT, [{ move: { x: 0, y: 0 }, fire: i === 150 }, null]);
    m.events.length = 0;
    m.ball.owner = null;
    m.ball.lastTouch = m.teams[lastTouchSide].players[5];
    m.ball.place(where.x, where.y);
    m.ball.vel = { x: Math.sign(where.x) * 3, y: Math.sign(where.y) * 3, z: 0 };
    let kind = '';
    let resumed = false;
    for (let i = 0; i < 60 * 8; i++) {
      // the human taps fire once they're in position
      const tap = fire && m.phase === 'restart' && m.restart.ready && i % 20 < 3;
      m.step(SIM_DT, [{ move: { x: 0, y: 0 }, fire: tap }, null]);
      for (const e of m.events) if (e.type === 'out') kind = e.kind;
      m.events.length = 0;
      if (kind && m.phase === 'play') { resumed = true; break; }
    }
    return { kind, resumed, m };
  }

  it('throw-in to the other side, taken by the CPU', () => {
    const r = forceOut(null, { x: 10, y: 33.95 }, 0);
    expect(r.kind).toBe('throwin');
    expect(r.resumed).toBe(true);
    expect(r.m.ball.lastTouch?.team).toBe(r.m.teams[1]);
  });

  it('corner when the defending side puts it behind', () => {
    // home attacks +x in the first half, so away defends the +x goal line
    const r = forceOut(null, { x: 52.45, y: 12 }, 1);
    expect(r.kind).toBe('corner');
    expect(r.resumed).toBe(true);
  });

  it('goal kick when the attacking side puts it behind', () => {
    const r = forceOut(null, { x: 52.45, y: 12 }, 0);
    expect(r.kind).toBe('goalkick');
    expect(r.resumed).toBe(true);
    expect(r.m.ball.lastTouch).toBe(r.m.teams[1].keeper);
  });

  it('a human takes their own throw-in with the fire button', () => {
    const r = forceOut(0, { x: -10, y: -33.95 }, 1, true);
    expect(r.kind).toBe('throwin');
    expect(r.resumed).toBe(true);
    expect(r.m.ball.lastTouch?.team).toBe(r.m.teams[0]);
  });
});

describe('a human on the ball', () => {
  it('can dribble forward, then shoot hard with a long press', () => {
    const m = new Match({ seed: 9, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: 0 });
    // wait for our kickoff to be ready, then pass it with a tap
    for (let i = 0; i < 200; i++) m.step(SIM_DT, [{ move: { x: 0, y: 0 }, fire: i === 150 }, null]);
    // hand the ball to our striker in space to test the controls themselves
    const me = m.teams[0].players[9];
    m.ball.owner = me;
    me.pos = { x: 25, y: 0 };
    me.facing = 0;
    for (const o of m.teams[1].outfield) o.pos = { x: -20, y: o.pos.y };
    const x0 = me.pos.x;
    for (let i = 0; i < 30; i++) m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: false }, null]);
    expect(m.ball.owner).toBe(me);
    expect(me.pos.x).toBeGreaterThan(x0 + 1.5);
    m.events.length = 0;
    for (let i = 0; i < 40; i++) m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: true }, null]);
    m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: false }, null]);
    const shot = m.events.find(e => e.type === 'kick');
    expect(shot && shot.type === 'kick' && shot.kind).toBe('shot');
    expect(shot && shot.type === 'kick' && shot.speed).toBeGreaterThan(24);
  });

  it('aftertouch curls the ball the way you push', () => {
    const run = (side: number) => {
      const m = new Match({ seed: 9, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: 0 });
      for (let i = 0; i < 200; i++) m.step(SIM_DT, [{ move: { x: 0, y: 0 }, fire: i === 150 }, null]);
      const me = m.teams[0].players[9];
      m.ball.owner = me; me.pos = { x: 10, y: 0 }; me.facing = 0;
      for (const o of m.teams[1].players) o.pos = { x: -40, y: o.pos.y };
      for (let i = 0; i < 25; i++) m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: true }, null]);
      m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: false }, null]);
      for (let i = 0; i < 60; i++) m.step(SIM_DT, [{ move: { x: 0, y: side }, fire: false }, null]);
      return m.ball.pos.y;
    };
    expect(run(1)).toBeGreaterThan(run(0) + 0.5);
    expect(run(-1)).toBeLessThan(run(0) - 0.5);
  });
});

describe('goal kicks', () => {
  it('the other side waits outside the penalty area', () => {
    const m = new Match({ seed: 5, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: null });
    for (let i = 0; i < 200; i++) m.step(SIM_DT, []);
    // home attacks +x: home puts it behind the +x line → away goal kick
    m.ball.owner = null;
    m.ball.lastTouch = m.teams[0].players[9];
    m.ball.place(52.45, 10);
    m.ball.vel = { x: 3, y: 0, z: 0 };
    for (let i = 0; i < 60 * 3 && !(m.phase === 'restart' && m.restart.ready); i++) m.step(SIM_DT, []);
    for (let i = 0; i < 60 * 3 && m.phase === 'restart'; i++) m.step(SIM_DT, []);
    expect(m.restart.kind).toBe('goalkick');
    // check where the home side was at the moment of the kick
    const inBox = m.teams[0].players.filter(p => p.pos.x > 52.5 - 16.5 && Math.abs(p.pos.y) < 20.16);
    expect(inBox.length).toBe(0);
  });
});

describe('a keeper with the ball in their hands', () => {
  it('gets room: nobody is near them when they kick it (from the hands or a goal kick)', () => {
    let kicks = 0;
    for (let seed = 1; seed <= 14; seed++) {
      const m = new Match({ seed, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: null, halfSeconds: 60 });
      while (m.phase !== 'fulltime') {
        const goalKick = m.phase === 'restart' && m.restart.kind === 'goalkick' && m.restart.ready;
        const keeper = (m.ball.held && m.phase === 'play') || goalKick ? m.ball.owner : null;
        m.step(SIM_DT, []);
        const kicked = m.events.some(e => e.type === 'kick' && e.player === keeper);
        m.events.length = 0;
        if (!keeper || !kicked) continue;
        kicks++;
        const near = m.opponent(keeper.team).players
          .filter(o => Math.hypot(o.pos.x - keeper.pos.x, o.pos.y - keeper.pos.y) < 4)
          .map(o => o.name);
        expect(near).toEqual([]);
      }
    }
    expect(kicks).toBeGreaterThan(5);
  });
});

describe('choosing who you control', () => {
  function setup() {
    const m = new Match({ seed: 9, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: 0 });
    for (let i = 0; i < 200; i++) m.step(SIM_DT, [{ move: { x: 0, y: 0 }, fire: i === 150 }, null]);
    return m;
  }
  const idle = { move: { x: 0, y: 0 }, fire: false };

  it('the switch button takes over a different teammate, who stays selected', () => {
    const m = setup();
    // a loose ball in our half, nobody on it
    m.ball.owner = null;
    m.ball.passTarget = null;
    m.ball.place(-20, 10);
    m.step(SIM_DT, [idle, null]);
    const before = m.teams[0].controlled;
    m.step(SIM_DT, [{ ...idle, switch: true }, null]);
    const after = m.teams[0].controlled;
    expect(after).not.toBe(before);
    expect(after?.isKeeper).toBe(false);
    for (let i = 0; i < 20; i++) m.step(SIM_DT, [{ ...idle, switch: true }, null]); // held: no flicker
    expect(m.teams[0].controlled).toBe(after);
  });

  it('a pass receiver runs to meet the ball when the stick is idle', () => {
    const m = setup();
    const me = m.teams[0].players[6];
    const mate = m.teams[0].players[9];
    for (const o of m.teams[1].outfield) o.pos = { x: 40, y: o.pos.y };
    me.pos = { x: -10, y: 0 }; me.vel = { x: 0, y: 0 };
    mate.pos = { x: 10, y: 0 }; mate.vel = { x: 0, y: 0 };
    m.ball.owner = me; me.facing = 0;
    m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: true }, null]);
    m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: false }, null]); // tap: pass to the striker
    expect(m.ball.passTarget).toBe(mate);
    const x0 = mate.pos.x;
    for (let i = 0; i < 30; i++) m.step(SIM_DT, [idle, null]);
    expect(m.teams[0].controlled).toBe(mate);
    expect(mate.pos.x).toBeLessThan(x0 - 1); // came towards the ball
  });

  it('the direction held for the pass does not send the receiver running away', () => {
    const m = setup();
    const me = m.teams[0].players[6];
    const mate = m.teams[0].players[9];
    for (const o of m.teams[1].outfield) o.pos = { x: 40, y: o.pos.y };
    me.pos = { x: -10, y: 0 }; me.vel = { x: 0, y: 0 };
    mate.pos = { x: 10, y: 0 }; mate.vel = { x: 0, y: 0 };
    m.ball.owner = me; me.facing = 0;
    const up = { move: { x: 1, y: 0 }, fire: false };
    m.step(SIM_DT, [{ ...up, fire: true }, null]);
    m.step(SIM_DT, [up, null]); // tap pass, still holding "up"
    expect(m.ball.passTarget).toBe(mate);
    const x0 = mate.pos.x;
    for (let i = 0; i < 30; i++) m.step(SIM_DT, [up, null]);
    expect(m.teams[0].controlled).toBe(mate);
    expect(mate.pos.x).toBeLessThan(x0 - 1); // still came towards the ball
    // turning the stick hands him back to you straight away
    const side = { move: { x: 0, y: 1 }, fire: false };
    for (let i = 0; i < 10; i++) m.step(SIM_DT, [side, null]);
    expect(mate.vel.y).toBeGreaterThan(2);
  });
});

describe('your teammates help', () => {
  function setup() {
    const m = new Match({ seed: 9, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: 0 });
    for (let i = 0; i < 200; i++) m.step(SIM_DT, [{ move: { x: 0, y: 0 }, fire: i === 150 }, null]);
    return m;
  }
  const idle = { move: { x: 0, y: 0 }, fire: false };

  it('when they have the ball and you leave the stick alone, your side still closes them down', () => {
    const m = setup();
    const carrier = m.teams[1].players[9];
    // on their own up front, so they have to take us on rather than pass
    for (const o of m.teams[1].outfield) if (o !== carrier) o.pos = { x: 35, y: o.pos.y };
    carrier.pos = { x: -12, y: 0 }; carrier.vel = { x: 0, y: 0 };
    m.ball.owner = carrier; m.ball.held = false; m.ball.passTarget = null;
    let closest = Infinity;
    for (let i = 0; i < 120; i++) {
      m.step(SIM_DT, [idle, null]);
      const o = m.ball.owner;
      if (!o || o.team !== m.teams[1]) continue;
      for (const q of m.teams[0].outfield) closest = Math.min(closest, Math.hypot(q.pos.x - o.pos.x, q.pos.y - o.pos.y));
    }
    expect(closest).toBeLessThan(3);
  });

  it('a tap pass is not bent by steering the receiver straight afterwards', () => {
    const m = setup();
    const me = m.teams[0].players[6];
    const mate = m.teams[0].players[9];
    for (const o of m.teams[1].outfield) o.pos = { x: 40, y: o.pos.y };
    me.pos = { x: -10, y: 0 }; me.vel = { x: 0, y: 0 };
    mate.pos = { x: 10, y: 0 }; mate.vel = { x: 0, y: 0 };
    m.ball.owner = me; me.facing = 0;
    m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: true }, null]);
    m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: false }, null]);
    expect(m.ball.passTarget).toBe(mate);
    // now pull back and to the side (steering the receiver towards the ball): the pass stays true
    for (let i = 0; i < 20; i++) m.step(SIM_DT, [{ move: { x: -0.7, y: 0.7 }, fire: false }, null]);
    expect(m.ball.spin).toBe(0);
    expect(Math.abs(m.ball.pos.y)).toBeLessThan(0.5);
  });

  it('when you have the ball, teammates get into space where you can pass to them', () => {
    const m = setup();
    const me = m.teams[0].players[6];
    me.pos = { x: 0, y: 0 };
    m.ball.owner = me; m.ball.held = false;
    for (let i = 0; i < 90; i++) m.step(SIM_DT, [{ move: { x: 0.3, y: 0 }, fire: false }, null]);
    expect(m.ball.owner).toBe(me);
    const opp = m.teams[1].players;
    const open = m.teams[0].outfield.filter(q => {
      const d = Math.hypot(q.pos.x - me.pos.x, q.pos.y - me.pos.y);
      return q !== me && d > 7 && d < 25 && !laneBlocked(me.pos, q.pos, opp);
    });
    expect(open.length).toBeGreaterThanOrEqual(2);
  });
});

describe('your keeper', () => {
  it('is yours at a goal kick: aim, hold fire, and he launches it upfield', () => {
    const m = new Match({ seed: 5, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: 0 });
    for (let i = 0; i < 200; i++) m.step(SIM_DT, [{ move: { x: 0, y: 0 }, fire: i === 150 }, null]);
    // away puts it behind our goal line (home defends -x in the first half) → our goal kick
    m.ball.owner = null;
    m.ball.lastTouch = m.teams[1].players[9];
    m.ball.place(-52.45, -8);
    m.ball.vel = { x: -3, y: 0, z: 0 };
    const idle = { move: { x: 0, y: 0 }, fire: false };
    for (let i = 0; i < 60 * 5 && !(m.phase === 'restart' && m.restart.ready); i++) m.step(SIM_DT, [idle, null]);
    expect(m.restart.kind).toBe('goalkick');
    expect(m.teams[0].controlled).toBe(m.teams[0].keeper);
    m.events.length = 0;
    for (let i = 0; i < 40; i++) m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: true }, null]);
    m.step(SIM_DT, [{ move: { x: 1, y: 0 }, fire: false }, null]);
    const kick = m.events.find(e => e.type === 'kick');
    expect(kick && kick.type === 'kick' && kick.player).toBe(m.teams[0].keeper);
    expect(m.phase).toBe('play');
    for (let i = 0; i < 60 * 3 && m.ball.pos.z > 0 || i < 5; i++) m.step(SIM_DT, [idle, null]);
    expect(m.ball.pos.x).toBeGreaterThan(-52.5 + 30); // well upfield
  });
});

describe('kickoff', () => {
  it('everyone stays in their own half while the kickoff is waiting, however long', () => {
    const m = new Match({ seed: 3, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: 0 });
    for (let i = 0; i < 60 * 8; i++) m.step(SIM_DT, [{ move: { x: 0, y: 0 }, fire: false }, null]);
    expect(m.phase).toBe('restart');
    const wrongSide = m.allPlayers.filter(p => p.team.toFrame(p.pos).x > 0.1).map(p => p.name);
    expect(wrongSide).toEqual([]);
  });
});

describe('defending', () => {
  it('a human who just stands on the ball gets it taken off them', () => {
    let lostAll = true;
    for (const seed of [1, 2, 3]) {
      const m = new Match({ seed, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: 0 });
      for (let i = 0; i < 200; i++) m.step(SIM_DT, [{ move: { x: 0, y: 0 }, fire: i === 150 }, null]);
      const me = m.teams[0].players[6];
      m.ball.owner = me;
      me.pos = { x: 5, y: 0 };
      me.vel = { x: 0, y: 0 };
      let lost = false;
      // 30 s into the match (well past the old bug's first second), 5 s of standing still
      m.time = 30;
      for (let i = 0; i < 60 * 5 && !lost; i++) {
        m.step(SIM_DT, [{ move: { x: 0, y: 0 }, fire: false }, null]);
        if (m.ball.owner !== me) lost = true;
      }
      lostAll &&= lost;
    }
    expect(lostAll).toBe(true);
  });
});
