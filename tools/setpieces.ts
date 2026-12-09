/**
 * Set-piece bench: CPU penalties and free kicks from fixed spots, many times over, to tune how
 * often they go in. Run: npx tsx tools/setpieces.ts [tries]
 */
import { Match } from '../src/sim/match';
import { BAD_IDEAS_UNITED, PURPLE_HEARTS } from '../src/sim/team';
import { SIM_DT } from '../src/sim/constants';
import type { Player } from '../src/sim/player';

const n = Number(process.argv[2] ?? 200);

/** Award a foul by `by` on `victim` (who is moved to `at`) and play it out: did it go in? */
function trial(seed: number, at: { x: number; y: number }): { goal: boolean; saved: boolean; wall: number } {
  const m = new Match({ seed, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: null });
  for (let i = 0; i < 90; i++) m.step(SIM_DT, []);
  // home attacks +x in the first half
  const victim = m.teams[0].players[9];
  const by = m.teams[1].players[3];
  victim.pos = { ...at };
  by.pos = { x: at.x - 1, y: at.y };
  (m as unknown as { callFoul(a: Player, b: Player): void }).callFoul(by, victim);
  let saved = false, wall = 0, kicked = false;
  for (let i = 0; i < 60 * 12; i++) {
    const was = m.phase;
    m.step(SIM_DT, []);
    if (was === 'restart' && m.phase === 'play' && !kicked) {
      kicked = true;
      wall = m.teams[1].outfield.filter(q => Math.abs(Math.hypot(q.pos.x - at.x, q.pos.y - at.y) - 9.15) < 1).length;
    }
    for (const e of m.events) {
      if (e.type === 'save') saved = true;
      if (e.type === 'goal') return { goal: e.team === m.teams[0], saved, wall };
    }
    m.events.length = 0;
    if (kicked && (m.phase !== 'play' || m.ball.owner && !m.ball.owner.isKeeper && m.ball.owner.team === m.teams[1])) break;
    if (kicked && m.ball.owner?.isKeeper) break;
  }
  return { goal: false, saved, wall };
}

for (const [name, at] of [
  ['penalty', { x: 45, y: 0 }],
  ['free kick 22 m central', { x: 30.5, y: 2 }],
  ['free kick 25 m wide', { x: 30, y: 12 }],
] as const) {
  let goals = 0, saves = 0, wall = 0;
  for (let s = 1; s <= n; s++) {
    const r = trial(s, at);
    if (r.goal) goals++;
    if (r.saved) saves++;
    wall += r.wall;
  }
  console.log(`${name.padEnd(24)} scored ${(100 * goals / n).toFixed(0)}%  saved ${(100 * saves / n).toFixed(0)}%  wall ${(wall / n).toFixed(1)}`);
}
