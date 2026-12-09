import './style.css';
import { Match } from './sim/match';
import { BAD_IDEAS_UNITED, PURPLE_HEARTS } from './sim/team';
import { SIM_DT } from './sim/constants';
import { MatchView } from './render/view';
import { Hud } from './render/hud';
import { Sound } from './render/audio';
import { Input } from './input/input';
import { norm, len } from './sim/vec';

/**
 * Bad World of Soccer: the browser prototype.
 * The title screen runs a CPU vs CPU match behind it; fire starts a match against the CPU.
 *
 * URL options: ?seed=123  ?half=60 (real seconds per half)  ?watch (start CPU vs CPU, no menu)
 */
const params = new URLSearchParams(location.search);
const canvas = document.getElementById('game') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud')!;
const title = document.getElementById('title')!;
const pauseEl = document.getElementById('paused')!;

const input = new Input();
const sound = new Sound();

let match: Match;
let view: MatchView;
let hud: Hud;
let paused = false;
let onTitle = !params.has('watch');

function newMatch(humanSide: 0 | 1 | null): void {
  if (view) view.renderer.dispose();
  hudRoot.innerHTML = '';
  match = new Match({
    seed: Number(params.get('seed') ?? Math.floor(Math.random() * 1e9)),
    home: BAD_IDEAS_UNITED,
    away: PURPLE_HEARTS,
    humanSide,
    halfSeconds: Number(params.get('half') ?? 150),
  });
  view = new MatchView(canvas, match);
  hud = new Hud(hudRoot, match);
  resize();
  (window as unknown as { bwos: unknown }).bwos = { match, view };
}

function resize(): void {
  view.resize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);

newMatch(null);
title.classList.toggle('on', onTitle);

/** Clicking the title screen kicks off too (and gives the page keyboard focus in embedded viewers). */
let clickedStart = false;
title.addEventListener('pointerdown', () => { clickedStart = true; sound.start(); window.focus(); });
canvas.addEventListener('pointerdown', () => window.focus());

let last = performance.now();
let acc = 0;

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const pad = input.read();

  if (input.tap('KeyM')) sound.setMuted(!sound.muted);
  if (input.tap('KeyZ')) view.zoomOut = !view.zoomOut;

  if (onTitle) {
    if (pad.fire || input.tap('Enter') || clickedStart) {
      clickedStart = false;
      sound.start();
      onTitle = false;
      title.classList.remove('on');
      newMatch(0);
      input.clearTaps();
    } else if (input.tap('KeyC')) {
      sound.start();
      onTitle = false;
      title.classList.remove('on');
      newMatch(null);
    }
  } else {
    if (input.tap('KeyP') || input.tap('Escape')) {
      paused = !paused;
      pauseEl.classList.toggle('on', paused);
    }
    if (match.phase === 'fulltime' && match.phaseTime > 2 && (pad.fire || input.tap('Enter'))) {
      newMatch(match.teams.some(t => t.human) ? 0 : null);
    }
    // watching CPU vs CPU: fire takes over the home side
    if (!match.teams.some(t => t.human) && match.phase !== 'fulltime' && pad.fire) {
      match.teams[0].human = true;
    }
  }

  if (!paused) {
    acc += dt;
    while (acc >= SIM_DT) {
      match.humanAimHint = len(pad.move) > 0.2 ? norm(pad.move) : null;
      match.step(SIM_DT, [onTitle ? null : pad, null]);
      acc -= SIM_DT;
    }
    for (const e of match.events) {
      hud.event(e);
      switch (e.type) {
        case 'kick': sound.kick(e.speed); break;
        case 'whistle': sound.whistle(e.long); break;
        case 'goal': sound.roar(1); break;
        case 'post': sound.roar(0.6); break;
        case 'save': sound.roar(0.4); break;
        default: break;
      }
    }
    match.events.length = 0;
  }

  view.render(paused ? 0 : dt);
  const ctl = match.teams.find(t => t.human)?.controlled;
  hud.playerScreen = ctl ? view.screenAbove(ctl) : null;
  hud.update();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
