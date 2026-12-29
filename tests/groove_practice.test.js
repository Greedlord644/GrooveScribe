import { describe, expect, it } from 'vitest';
import { PracticeTimer, formatTime } from '../js/groove_practice.js';

describe('timed groove practice', () => {
  it('excludes count-in, including a long count-in', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    timer.begin(15, true);
    now = 12000;
    expect(timer.elapsed()).toBe(0);
    expect(timer.remaining()).toBe(900000);
    timer.enterGroove();
    now += 900000;
    expect(timer.elapsed()).toBe(900000);
    expect(timer.remaining()).toBe(0);
    timer.stop();
    now += 2000;
    expect(timer.elapsed()).toBe(900000);
  });
  it('pauses and resumes without counting breaks or resetting on loops', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    timer.begin(1, false);
    now = 10000;
    timer.pause();
    now = 70000;
    expect(timer.elapsed()).toBe(10000);
    timer.resume();
    now += 20000;
    timer.enterGroove();
    now += 30000;
    expect(timer.remaining()).toBe(0);
  });
  it('starts fresh for subsequent sessions while the stopped result remains visible', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    timer.begin(5, false);
    now += 42000;
    timer.stop();
    now += 10000;
    expect(timer.elapsed()).toBe(42000);
    timer.begin(5, true);
    expect(timer.elapsed()).toBe(0);
    expect(timer.remaining()).toBe(300000);
    expect(formatTime(15 * 60)).toBe('15:00');
  });
});

describe('shared practice statistics', () => {
  it('updates ordinary untimed practice and ignores the count-in and stopped time', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    timer.begin(0, true);
    now = 3000;
    expect(timer.snapshot()).toEqual({elapsed: 0, seconds: 0, totalSeconds: 0, remaining: 0});
    timer.enterGroove();
    now += 4500;
    expect(timer.snapshot().totalSeconds).toBe(4);
    timer.stop();
    now += 100000;
    expect(timer.snapshot().totalSeconds).toBe(4);
  });
  it('uses the same second boundary for timed and total counters across sessions', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    timer.begin(0, false);
    now = 1750;
    timer.stop();
    timer.clearSession();
    expect(timer.snapshot().totalSeconds).toBe(1);
    timer.begin(.1, true);
    now += 3000;
    expect(timer.snapshot()).toEqual({elapsed: 0, seconds: 0, totalSeconds: 1, remaining: 6000});
    timer.enterGroove();
    now += 999;
    expect(timer.snapshot().totalSeconds).toBe(1);
    now += 1;
    expect(timer.snapshot().seconds).toBe(1);
    expect(timer.snapshot().totalSeconds).toBe(2);
    now += 5000;
    expect(timer.snapshot().remaining).toBe(0);
    expect(timer.snapshot().totalSeconds).toBe(7);
    timer.stop();
    timer.begin(.1, false);
    expect(timer.snapshot().totalSeconds).toBe(7);
    expect(timer.snapshot().seconds).toBe(0);
  });
});
