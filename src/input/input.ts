import type { PadInput } from '../sim/match';

/**
 * Keyboard + gamepad → the one-stick, one-button controls the match understands.
 * Directions are in screen terms (up = up the screen), which the camera maps to sim +x.
 */
export class Input {
  private keys = new Set<string>();
  /** keys pressed since the last poll (for menus / toggles) */
  private tapped = new Set<string>();

  constructor() {
    window.addEventListener('keydown', e => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.tapped.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', e => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** The player's controls: sim x is up the screen, sim y is right. */
  read(): PadInput {
    const k = this.keys;
    let up = 0, right = 0;
    if (k.has('ArrowUp') || k.has('KeyW')) up += 1;
    if (k.has('ArrowDown') || k.has('KeyS')) up -= 1;
    if (k.has('ArrowRight') || k.has('KeyD')) right += 1;
    if (k.has('ArrowLeft') || k.has('KeyA')) right -= 1;
    let fire = k.has('Space') || k.has('KeyK') || k.has('KeyJ') || k.has('ControlLeft');
    let swap = k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyL');

    const pad = this.gamepad();
    if (pad) {
      const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
      if (Math.hypot(ax, ay) > 0.25) { right = ax; up = -ay; }
      if (pad.buttons[12]?.pressed) up = 1;
      if (pad.buttons[13]?.pressed) up = -1;
      if (pad.buttons[14]?.pressed) right = -1;
      if (pad.buttons[15]?.pressed) right = 1;
      fire = fire || !!pad.buttons[0]?.pressed || !!pad.buttons[2]?.pressed;
      swap = swap || !!pad.buttons[1]?.pressed || !!pad.buttons[5]?.pressed;
    }
    const l = Math.hypot(up, right);
    if (l > 1) { up /= l; right /= l; }
    return { move: { x: up, y: right }, fire, switch: swap };
  }

  /** Was this key pressed since the last call? (Consumes the press.) */
  tap(code: string): boolean {
    const had = this.tapped.has(code);
    this.tapped.delete(code);
    return had;
  }

  clearTaps(): void { this.tapped.clear(); }

  private gamepad(): Gamepad | null {
    const pads = navigator.getGamepads?.() ?? [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }
}
