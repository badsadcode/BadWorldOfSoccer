/**
 * Synthesised sounds: no audio files to license, nothing to download. Thuds, a whistle and a crowd
 * made of filtered noise. Starts silent until the first key press (browsers insist).
 */
export class Sound {
  private ctx: AudioContext | null = null;
  private crowd: GainNode | null = null;
  muted = false;

  /** call from a user gesture */
  start(): void {
    if (this.ctx) return;
    this.ctx = new AudioContext();
    // a constant murmur of crowd
    const noise = this.noiseSource(4);
    const band = this.ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 600;
    band.Q.value = 0.6;
    this.crowd = this.ctx.createGain();
    this.crowd.gain.value = 0.035;
    noise.connect(band).connect(this.crowd).connect(this.ctx.destination);
    noise.start();
  }

  kick(power: number): void {
    const c = this.ctx;
    if (!c || this.muted) return;
    const t = c.currentTime;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(140 + power * 4, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(Math.min(0.5, 0.12 + power * 0.012), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.16);
  }

  whistle(long = false): void {
    const c = this.ctx;
    if (!c || this.muted) return;
    const t = c.currentTime;
    const blasts = long ? [[0, 0.35], [0.45, 0.35], [0.9, 0.9]] : [[0, 0.3]];
    for (const [at, dur] of blasts) {
      const o = c.createOscillator();
      const lfo = c.createOscillator();
      const lfoGain = c.createGain();
      const g = c.createGain();
      o.type = 'square';
      o.frequency.value = 2600;
      lfo.frequency.value = 28;
      lfoGain.gain.value = 140;
      lfo.connect(lfoGain).connect(o.frequency);
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 2700;
      g.gain.setValueAtTime(0, t + at);
      g.gain.linearRampToValueAtTime(0.08, t + at + 0.02);
      g.gain.setValueAtTime(0.08, t + at + dur - 0.05);
      g.gain.linearRampToValueAtTime(0, t + at + dur);
      o.connect(f).connect(g).connect(c.destination);
      o.start(t + at); lfo.start(t + at);
      o.stop(t + at + dur); lfo.stop(t + at + dur);
    }
  }

  /** the crowd swells: goals, near misses */
  roar(amount = 1): void {
    const c = this.ctx;
    if (!c || !this.crowd || this.muted) return;
    const t = c.currentTime;
    const g = this.crowd.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.035 + 0.25 * amount, t + 0.3);
    g.linearRampToValueAtTime(0.035, t + 2.5 + amount * 1.5);
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.crowd) this.crowd.gain.value = m ? 0 : 0.035;
  }

  private noiseSource(seconds: number): AudioBufferSourceNode {
    const c = this.ctx!;
    const buf = c.createBuffer(1, c.sampleRate * seconds, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    return src;
  }
}
