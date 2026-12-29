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
