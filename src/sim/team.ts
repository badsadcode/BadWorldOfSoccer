import { Player, type Role, type Skills } from './player';
import type { Rng } from './rng';
import type { V2 } from './vec';

export interface Kit {
  shirt: string;
  shorts: string;
  socks: string;
  keeper: string;
}

export interface TeamInfo {
  name: string;
  short: string;
  kit: Kit;
  /** overall quality 0..1; individual skills are rolled around it */
  quality: number;
  players: string[];
}

/** 4-4-2 in the attacking frame: own goal at x = -52.5. Index order = shirt numbers 1..11. */
const FORMATION_442: { role: Role; at: V2 }[] = [
  { role: 'GK', at: { x: -50, y: 0 } },
  { role: 'DF', at: { x: -36, y: -22 } },
  { role: 'DF', at: { x: -38, y: -8 } },
  { role: 'DF', at: { x: -38, y: 8 } },
  { role: 'DF', at: { x: -36, y: 22 } },
  { role: 'MF', at: { x: -20, y: -24 } },
  { role: 'MF', at: { x: -22, y: -8 } },
  { role: 'MF', at: { x: -22, y: 8 } },
  { role: 'MF', at: { x: -20, y: 24 } },
  { role: 'FW', at: { x: -6, y: -8 } },
  { role: 'FW', at: { x: -5, y: 8 } },
];

export class Team {
  readonly players: Player[];
  /** +1: attacks the goal at x = +52.5; -1: the other one. Swaps at half time. */
  attackDir: 1 | -1;
  score = 0;
  /** a human plays this side (otherwise the AI does everything) */
  human = false;
  /** the player the human currently controls */
  controlled: Player | null = null;

  constructor(readonly side: 0 | 1, readonly info: TeamInfo, attackDir: 1 | -1, rng: Rng) {
    this.attackDir = attackDir;
    this.players = FORMATION_442.map((f, i) =>
      new Player(this, i, f.role, i + 1, info.players[i] ?? `Player ${i + 1}`, rollSkills(rng, info.quality, f.role), f.at));
  }

  get outfield(): Player[] { return this.players.filter(p => !p.isKeeper); }
  get keeper(): Player { return this.players[0]; }

  /** team frame (own goal at -x) → world */
  toWorld(p: V2): V2 { return { x: p.x * this.attackDir, y: p.y * this.attackDir }; }
  /** world → team frame */
  toFrame(p: V2): V2 { return { x: p.x * this.attackDir, y: p.y * this.attackDir }; }
}

function rollSkills(rng: Rng, q: number, role: Role): Skills {
  const r = () => Math.min(1, Math.max(0, q + rng.gauss(0.12)));
  const s: Skills = { pace: r(), shooting: r(), passing: r(), tackling: r(), keeping: 0.2 };
  if (role === 'GK') s.keeping = Math.min(1, q + 0.1 + rng.gauss(0.08));
  if (role === 'FW') s.shooting = Math.min(1, s.shooting + 0.15);
  if (role === 'DF') s.tackling = Math.min(1, s.tackling + 0.15);
  if (role === 'MF') s.passing = Math.min(1, s.passing + 0.1);
  return s;
}

/** The two sides of the prototype. Entirely fictional, as is any resemblance to competence. */
export const BAD_IDEAS_UNITED: TeamInfo = {
  name: 'Bad Ideas United',
  short: 'BIU',
  kit: { shirt: '#e8562a', shorts: '#1d1d24', socks: '#e8562a', keeper: '#3ddc84' },
  quality: 0.55,
  players: ['Tomasz Badly', 'Ivo Overthink', 'Rex Refactor', 'Gil Hotfix', 'Bo Rollback', 'Milo Scope-Creep',
    'Dex Deadline', 'Sid Segfault', 'Lou Legacy', 'Kit Prototype', 'Ace Sideproject'],
};

export const PURPLE_HEARTS: TeamInfo = {
  name: "Noor's Purple Hearts",
  short: 'NPH',
  kit: { shirt: '#7b3fd1', shorts: '#f2f2f2', socks: '#7b3fd1', keeper: '#f2c230' },
  quality: 0.55,
  players: ['Vera Variance', 'Pia Pixel', 'Ada Regress', 'Mo Median', 'Lia Lambda', 'Bea Banter',
    'Gus Gradient', 'Zoe Zeroday', 'Ines Index', 'Nia Neuron', 'Uma Unicode'],
};
