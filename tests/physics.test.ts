import { describe, expect, it } from 'vitest';
import { Ball, rollDistance, rollSpeedFor } from '../src/sim/ball';
import { groundPass, loftedPass, shotAt } from '../src/sim/kicks';
import { PITCH } from '../src/sim/constants';

const DT = 1 / 60;

function roll(ball: Ball, seconds: number) {
  for (let t = 0; t < seconds; t += DT) ball.step(DT);
}

describe('ball physics', () => {
  it('a rolling ball slows down and stops', () => {
    const b = new Ball();
    b.vel = { x: 10, y: 0, z: 0 };
    roll(b, 15);
    expect(b.groundSpeed).toBe(0);
    expect(b.pos.x).toBeCloseTo(rollDistance(10, 0), 0);
  });

  it('a dropped ball bounces lower each time, then rolls', () => {
    const b = new Ball();
    b.place(0, 0, 3);
    let peak = 0, lastPeak = 3, bounces = 0, wasRising = false;
    for (let i = 0; i < 600; i++) {
      b.step(DT);
      const rising = b.vel.z > 0;
      if (wasRising && !rising) { bounces++; expect(b.pos.z).toBeLessThan(lastPeak); lastPeak = b.pos.z; }
      wasRising = rising;
      peak = Math.max(peak, b.pos.z);
    }
    expect(bounces).toBeGreaterThan(1);
    expect(b.pos.z).toBe(0);
    expect(peak).toBeLessThanOrEqual(3);
  });

  it('rollSpeedFor inverts rollDistance', () => {
    for (const d of [5, 15, 30]) expect(rollDistance(rollSpeedFor(d, 4), 4)).toBeCloseTo(d, 3);
  });

  it('a ground pass arrives where it was aimed', () => {
    const b = new Ball();
    b.vel = groundPass({ x: 0, y: 0 }, { x: 20, y: 0 }, 0.01);
    roll(b, 20);
    expect(b.pos.x).toBeGreaterThan(19);
    expect(b.pos.x).toBeLessThan(21);
  });

  it('a lofted pass lands near its target', () => {
    for (const d of [20, 35, 50]) {
      const b = new Ball();
      b.vel = loftedPass({ x: 0, y: 0 }, { x: d, y: 0 });
      b.pos.z = 0.01;
      for (let i = 0; i < 600; i++) { b.step(DT); if (b.pos.z === 0) break; } // first landing
      expect(Math.abs(b.pos.x - d)).toBeLessThan(0.5);
    }
  });

  it('a shot reaches the goal line at about the aimed height', () => {
    const b = new Ball();
    b.place(30, 5);
    b.vel = shotAt({ x: 30, y: 5 }, { x: PITCH.halfLength, y: 2, z: 1.2 }, 25);
    b.pos.z = 0.01;
    for (let i = 0; i < 300 && b.pos.x < PITCH.halfLength; i++) b.step(DT);
    expect(b.pos.z).toBeGreaterThan(0.6);
    expect(b.pos.z).toBeLessThan(1.9);
    expect(b.pos.y).toBeCloseTo(2, 0);
  });

  it('curl bends the ball sideways without speeding it up', () => {
    const b = new Ball();
    b.vel = { x: 20, y: 0, z: 4 };
    b.pos.z = 0.01;
    b.spin = 6;
    const s0 = b.groundSpeed;
    for (let i = 0; i < 40; i++) b.step(DT);
    expect(b.pos.y).toBeGreaterThan(0.5);
    expect(b.groundSpeed).toBeLessThanOrEqual(s0);
  });

  it('the post bounces the ball back', () => {
    const b = new Ball();
    b.place(PITCH.halfLength - 3, PITCH.goalHalfWidth, 0.5);
    b.vel = { x: 20, y: 0, z: 0 };
    for (let i = 0; i < 30; i++) b.step(DT);
    expect(b.vel.x).toBeLessThan(0);
    expect(b.frameHits).toBe(1);
  });
});
