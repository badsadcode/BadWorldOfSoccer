/** Seeded random numbers (mulberry32): the same seed and inputs replay the same match. */
export class Rng {
  private s: number;
  constructor(seed = 1) { this.s = seed >>> 0; }
  /** uniform in [0, 1) */
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(lo: number, hi: number): number { return lo + (hi - lo) * this.next(); }
  chance(p: number): boolean { return this.next() < p; }
  /** roughly normal, mean 0, standard deviation sd */
  gauss(sd = 1): number { return (this.next() + this.next() + this.next() - 1.5) * 2 * sd; }
  pick<T>(a: readonly T[]): T { return a[Math.floor(this.next() * a.length)]; }
}
