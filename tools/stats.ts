/**
 * Plays CPU vs CPU matches headless and prints what happened: the quickest way to see whether a
 * tuning change made the football better or worse. Run: npx tsx tools/stats.ts [matches]
 */
import { Match } from '../src/sim/match';
import { BAD_IDEAS_UNITED, PURPLE_HEARTS } from '../src/sim/team';
import { SIM_DT } from '../src/sim/constants';

const n = Number(process.argv[2] ?? 6);
const total: Record<string, number> = {};
const phaseTime: Record<string, number> = {};
let owned = 0, steps = 0, ownerChanges = 0;
const scores: string[] = [];

for (let seed = 1; seed <= n; seed++) {
  const m = new Match({ seed, home: BAD_IDEAS_UNITED, away: PURPLE_HEARTS, humanSide: null });
  let lastOwnerTeam = -1;
  let setPiece: { kind: string; at: number } | null = null;
  while (m.phase !== 'fulltime') {
    const before = m.phase;
    m.step(SIM_DT, []);
    steps++;
    phaseTime[m.phase] = (phaseTime[m.phase] ?? 0) + SIM_DT;
    if (m.ball.owner) {
      owned++;
      if (m.ball.owner.team.side !== lastOwnerTeam) { ownerChanges++; lastOwnerTeam = m.ball.owner.team.side; }
    }
    for (const e of m.events) {
      let key: string = e.type;
      if (e.type === 'kick') key = `kick:${e.kind}`;
      if (e.type === 'out') key = `out:${e.kind}`;
      if (e.type === 'save') key = e.caught ? 'save:caught' : 'save:parried';
      if (e.type === 'foul') key = e.penalty ? 'foul:penalty' : 'foul:freekick';
      if (e.type === 'kick' && before === 'restart') setPiece = { kind: m.restart.kind, at: m.time };
      if (e.type === 'goal' && setPiece && m.time - setPiece.at < 3) {
        const k = `goal-from:${setPiece.kind}`;
        total[k] = (total[k] ?? 0) + 1;
      }
      total[key] = (total[key] ?? 0) + 1;
    }
    m.events.length = 0;
  }
  scores.push(`${m.teams[0].score}-${m.teams[1].score}`);
}

console.log(`${n} matches, scores: ${scores.join('  ')}`);
console.log('per match:');
for (const k of Object.keys(total).sort()) console.log(`  ${k.padEnd(16)} ${(total[k] / n).toFixed(1)}`);
console.log(`ball owned ${(100 * owned / steps).toFixed(0)}% of the time, possession changed ${(ownerChanges / n).toFixed(0)}× per match`);
console.log('seconds per phase per match:', Object.fromEntries(Object.entries(phaseTime).map(([k, v]) => [k, Math.round(v / n)])));
