import type { Match, MatchEvent } from '../sim/match';
import { PITCH } from '../sim/constants';

/** Scoreboard, clock, banners, power bar, the controlled player's name and a radar. Plain DOM + 2D canvas. */
export class Hud {
  private score = el('div', 'score');
  private banner = el('div', 'banner');
  private sub = el('div', 'banner-sub');
  private power = el('div', 'power');
  private powerFill = el('div', 'power-fill');
  private who = el('div', 'who');
  private radar = document.createElement('canvas');
  private bannerUntil = 0;

  constructor(root: HTMLElement, private match: Match) {
    this.power.appendChild(this.powerFill);
    for (const t of [1, 2]) { const tick = el('div', 'power-tick'); tick.style.left = `${(t * 100) / 3}%`; this.power.appendChild(tick); }
    this.radar.className = 'radar';
    this.radar.width = 136; this.radar.height = 210;
    root.append(this.score, this.banner, this.sub, this.power, this.who, this.radar);
  }

  show(text: string, sub = '', seconds = 2): void {
    this.banner.textContent = text;
    this.sub.textContent = sub;
    this.banner.classList.add('on');
    this.sub.classList.toggle('on', !!sub);
    this.bannerUntil = performance.now() + seconds * 1000;
  }

  event(e: MatchEvent): void {
    switch (e.type) {
      case 'goal': {
        const s = e.scorer;
        const who = !s ? '' : e.ownGoal ? `${s.name} (own goal, bless them)` : `${s.name} ${minute(this.match)}`;
        this.show('GOAL!', who, 3);
        break;
      }
      case 'out': {
        const label = {
          throwin: 'Throw-in', corner: 'Corner', goalkick: 'Goal kick', kickoff: 'Kickoff', freekick: 'Free kick', penalty: 'Penalty',
        }[e.kind];
        this.show(label, e.team.info.name, 1.2);
        break;
      }
      case 'foul': {
        const human = this.match.teams.find(t => t.human);
        if (e.penalty) {
          const hint = !human ? '' : human === e.victim.team ? ' · aim left/right, hold fire for power'
            : ' · you\'re in goal: move, fire to dive';
          this.show('PENALTY!', `${e.by.name} on ${e.victim.name}${hint}`, 3);
        } else {
          this.show('Foul!', `${e.by.name} on ${e.victim.name} · free kick`, 1.8);
        }
        break;
      }
      case 'post': this.show('Off the woodwork!', '', 1.2); break;
      case 'halftime': this.show('HALF TIME', scoreline(this.match), 3); break;
      case 'fulltime': this.show('FULL TIME', `${scoreline(this.match)} · press fire to play again`, 9999); break;
      case 'save': if (!e.caught) this.show('Saved!', e.keeper.name, 1); break;
      default: break;
    }
  }

  /** where the controlled player is on screen (px), so the power bar can sit above their head */
  playerScreen: { x: number; y: number } | null = null;

  update(): void {
    const m = this.match;
    const [a, b] = m.teams;
    this.score.innerHTML =
      `<span class="kit" style="background:${a.info.kit.shirt}"></span>${a.info.short} <b>${a.score} – ${b.score}</b> ${b.info.short}` +
      `<span class="kit" style="background:${b.info.kit.shirt}"></span><span class="clock">${minute(m)}</span>`;
    if (performance.now() > this.bannerUntil) {
      this.banner.classList.remove('on');
      this.sub.classList.remove('on');
    }
    this.power.classList.toggle('on', m.shotCharge > 0);
    this.powerFill.style.width = `${Math.round(m.shotCharge * 100)}%`;
    if (this.playerScreen) {
      this.power.style.left = `${this.playerScreen.x}px`;
      this.power.style.top = `${this.playerScreen.y}px`;
    }

    const human = m.teams.find(t => t.human);
    const c = human?.controlled;
    this.who.textContent = c ? `${c.number} · ${c.name}` : human ? '' : 'CPU vs CPU · press fire to play';
    this.drawRadar();
  }

  private drawRadar(): void {
    const m = this.match;
    const g = this.radar.getContext('2d')!;
    const w = this.radar.width, h = this.radar.height;
    const pad = 6;
    const sx = (y: number) => pad + ((y + PITCH.halfWidth) / (2 * PITCH.halfWidth)) * (w - 2 * pad);
    const sy = (x: number) => pad + ((PITCH.halfLength - x) / (2 * PITCH.halfLength)) * (h - 2 * pad);
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(20,60,25,0.75)';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,0.5)';
    g.lineWidth = 1;
    g.strokeRect(sx(-PITCH.halfWidth), sy(PITCH.halfLength), sx(PITCH.halfWidth) - sx(-PITCH.halfWidth), sy(-PITCH.halfLength) - sy(PITCH.halfLength));
    g.beginPath(); g.moveTo(sx(-PITCH.halfWidth), sy(0)); g.lineTo(sx(PITCH.halfWidth), sy(0)); g.stroke();
    for (const t of m.teams) {
      for (const p of t.players) {
        g.fillStyle = p.isKeeper ? t.info.kit.keeper : t.info.kit.shirt;
        g.beginPath(); g.arc(sx(p.pos.y), sy(p.pos.x), p === t.controlled ? 4 : 3, 0, Math.PI * 2); g.fill();
        if (p === t.controlled) { g.strokeStyle = '#ffe14d'; g.stroke(); }
      }
    }
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(sx(m.ball.pos.y), sy(m.ball.pos.x), 2.5, 0, Math.PI * 2); g.fill();
  }
}

function el(tag: string, cls: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}

function minute(m: Match): string {
  return `${Math.min(90, m.minute + 1)}'`;
}

function scoreline(m: Match): string {
  const [a, b] = m.teams;
  return `${a.info.name} ${a.score} – ${b.score} ${b.info.name}`;
}
