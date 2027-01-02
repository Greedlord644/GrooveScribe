import { describe, expect, it } from 'vitest';
import { PracticeTimer, formatTime, gridScrollForProgress, normalizePracticeMinutes, shiftPracticeMinutes } from '../js/groove_practice.js';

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

describe('finish the whole groove when a timed practice expires', () => {
  it('continues tracking actual play time past the target, stops at a boundary, and excludes breaks', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    timer.begin(.1, true);
    now = 3000;
    expect(timer.reachedTarget()).toBe(false);
    timer.enterGroove();
    now = 8999;
    expect(timer.reachedTarget()).toBe(false);
    now = 9000;
    expect(timer.reachedTarget()).toBe(true);
    timer.pause();
    now += 90000;
    expect(timer.reachedTarget()).toBe(false);
    expect(timer.snapshot().seconds).toBe(6);
    timer.resume();
    now += 2000;
    expect(timer.reachedTarget()).toBe(true);
    expect(timer.snapshot()).toEqual({elapsed:8000, seconds:8, totalSeconds:8, remaining:0});
    timer.stop();
    now += 1000;
    expect(timer.elapsed()).toBe(8000);
    expect(timer.reachedTarget()).toBe(false);
    timer.begin(.1, false);
    expect(timer.snapshot().totalSeconds).toBe(8);
  });
  it('stops at the full bar immediately before a five-minute target at 145 BPM', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    const barMs = 4 * 60000 / 145;
    timer.begin(5, true);
    now = barMs;
    timer.enterGroove();
    now += 180 * barMs;
    expect(timer.finishAtBoundary(145, barMs)).toBe(false);
    now += barMs; // 181 complete bars, ~299.586 s
    expect(timer.reachedTarget()).toBe(false);
    expect(timer.finishAtBoundary(145, barMs)).toBe(true);
    timer.stop();
    expect(timer.elapsed()).toBeCloseTo(181 * barMs);
    expect(timer.snapshot().remaining).toBe(0);
    expect(timer.snapshot().totalSeconds).toBe(299);
    timer.begin(5, false);
    expect(timer.remaining()).toBe(300000);
  });
  it('still finishes a whole longer groove when the preceding end is not close enough', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    const fourBars = 16 * 60000 / 145;
    timer.begin(5, false);
    now = fourBars * 45;
    expect(timer.finishAtBoundary(145, fourBars)).toBe(false);
    now += fourBars;
    expect(timer.finishAtBoundary(145, fourBars)).toBe(true);
  });
  it('accepts a few milliseconds of jitter but never ends over half a second early', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    timer.begin(5, false);
    now = 299550;
    expect(timer.finishAtBoundary(145, 1655)).toBe(true);
    timer.begin(5, false);
    now += 299499;
    expect(timer.finishAtBoundary(60, 4000)).toBe(false);
    now += 1;
    expect(timer.finishAtBoundary(60, 4000)).toBe(true);
  });
  it('does not mark a count-in, paused timer, or untimed session complete', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    timer.begin(.1, true);
    now = 10000;
    expect(timer.finishAtBoundary(145, 1655)).toBe(false);
    timer.enterGroove();
    now += 5800;
    timer.pause();
    expect(timer.finishAtBoundary(145, 1655)).toBe(false);
    expect(timer.remaining()).toBe(200);
    timer.resume();
    expect(timer.finishAtBoundary(145, 1655)).toBe(true);
    timer.stop();
    timer.begin(0, false);
    now += 10000;
    expect(timer.finishAtBoundary(145, 1655)).toBe(false);
  });
  it('does not request a boundary stop for untimed playback', () => {
    let now = 0;
    const timer = new PracticeTimer(() => now);
    timer.begin(0, false);
    now = 120000;
    expect(timer.reachedTarget()).toBe(false);
  });
});

describe('fullscreen editor follows the current measure', () => {
  const measures = Array.from({length: 4}, (_, i) => ({left: i * 800, width: 800}));
  it('scrolls continuously with musical progress, clamps at the end and resets at the wrap', () => {
    expect(gridScrollForProgress(measures, 0, 1500, 3200)).toBe(0);
    expect(gridScrollForProgress(measures, .25, 1500, 3200)).toBe(425);
    expect(gridScrollForProgress(measures, .5, 1500, 3200)).toBe(1225);
    expect(gridScrollForProgress(measures, .75, 1500, 3200)).toBe(1700);
    expect(gridScrollForProgress(measures, 1, 1500, 3200)).toBe(1700);
    expect(gridScrollForProgress(measures, 0, 1500, 3200)).toBe(0);
  });
  it('does not move the grid for short grooves or a grid which already fits', () => {
    expect(gridScrollForProgress(measures.slice(0,2), .75, 1000, 1600)).toBe(0);
    expect(gridScrollForProgress(measures, .8, 3200, 3200)).toBe(0);
    expect(gridScrollForProgress(measures, .8, 0, 3200)).toBe(0);
  });
  it('respects actual bar widths and can follow inside a very wide measure', () => {
    const varied = [{left:0,width:500},{left:500,width:1000},{left:1500,width:800}];
    expect(gridScrollForProgress(varied, .5, 400, 2300)).toBe(900);
  });
});

describe('whole-minute practice settings', () => {
  it('migrates fractional preferences, preserves Time off and clamps the range', () => {
    expect(normalizePracticeMinutes('0')).toBe(0);
    expect(normalizePracticeMinutes(null, 15)).toBe(15);
    expect(normalizePracticeMinutes('0.1')).toBe(1);
    expect(normalizePracticeMinutes('5.8')).toBe(6);
    expect(normalizePracticeMinutes('601')).toBe(600);
    expect(normalizePracticeMinutes('not a number',15)).toBe(15);
  });
  it('adjusts by five or ten minutes without falling outside 1–600', () => {
    expect(shiftPracticeMinutes('15',5)).toBe(20);
    expect(shiftPracticeMinutes('20',-10)).toBe(10);
    expect(shiftPracticeMinutes('4',-5)).toBe(1);
    expect(shiftPracticeMinutes('598',10)).toBe(600);
    expect(shiftPracticeMinutes('',-5,15)).toBe(10);
  });
});
