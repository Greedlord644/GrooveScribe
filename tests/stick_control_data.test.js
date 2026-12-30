import { describe, expect, it } from 'vitest';
import { EXERCISES, REPETITIONS, NOTES_PER_EXERCISE, startCursor, advanceCursor, eighthNoteSeconds } from '../js/stick_control_data.js';

function advance(cursor, mode, count) {
  for (let i = 0; i < count; i++) cursor = advanceCursor(cursor, mode);
  return cursor;
}

describe('Stick Control practice sequence', () => {
  it('has 24 two-bar patterns of 16 eighth notes', () => {
    expect(EXERCISES).toHaveLength(24);
    expect(EXERCISES.every((pattern) => /^[RL]{16}$/.test(pattern))).toBe(true);
    expect(EXERCISES[0]).toBe('RLRLRLRLRLRLRLRL');
    expect(EXERCISES[23]).toBe('RRLLRLRRLLRRLRLL');
  });
  it('counts in four quarter notes without advancing the exercise', () => {
    expect(advance(startCursor('all', 8, true), 'all', 4)).toEqual(startCursor('all', 8, false));
  });
  it('advances only after 20 complete two-bar repetitions and wraps exercise 24', () => {
    let cursor = startCursor('all', 0, false);
    cursor = advance(cursor, 'all', REPETITIONS * NOTES_PER_EXERCISE - 1);
    expect(cursor).toMatchObject({ exercise: 0, repetition: 20, note: 15 });
    cursor = advanceCursor(cursor, 'all');
    expect(cursor).toMatchObject({ exercise: 1, repetition: 1, note: 0 });
    cursor = advance(cursor, 'all', 23 * REPETITIONS * NOTES_PER_EXERCISE);
    expect(cursor).toEqual(startCursor('all', 0, false));
  });
  it('loops a selected exercise in groups of twenty repetitions', () => {
    const cursor = advance(startCursor('loop', 23, false), 'loop', 35 * NOTES_PER_EXERCISE);
    expect(cursor).toMatchObject({ exercise: 23, repetition: 16, note: 0 });
  });
  it('uses quarter-note BPM for the eighth note duration', () => {
    expect(eighthNoteSeconds(120)).toBe(0.25);
  });
});

describe('practice controls', () => {
  it('retries the same exercise from repetition one and the first note, with count-in', async () => {
    const { resumeCursor } = await import('../js/stick_control_data.js');
    expect(resumeCursor({exercise: 12, repetition: 17, note: 13, countIn: 0}, true))
      .toEqual({exercise: 12, repetition: 1, note: 0, countIn: 4});
    expect(resumeCursor({exercise: 12, repetition: 17, note: 4, countIn: 0}, false))
      .toEqual({exercise: 12, repetition: 1, note: 0, countIn: 0});
  });
  it('previews the next exercise, wraps, and stays in the selected loop', async () => {
    const { nextExercise } = await import('../js/stick_control_data.js');
    expect(nextExercise('all', 0)).toBe(1);
    expect(nextExercise('all', 23)).toBe(0);
    expect(nextExercise('loop', 7)).toBe(7);
  });
  it('clicks quarters or eighths as selected, and never when off', async () => {
    const { shouldClick } = await import('../js/stick_control_data.js');
    expect([0,1,2,3].map(n => shouldClick(4,n))).toEqual([true,false,true,false]);
    expect([0,1,2,3].map(n => shouldClick(8,n))).toEqual([true,true,true,true]);
    expect(shouldClick(0,0)).toBe(false);
  });
  it('identifies complete Standard cycles and blocks of twenty in Loop Selected', async () => {
    const { speedUpTempo, isRoundBoundary, formatElapsed } = await import('../js/stick_control_data.js');
    const end = {exercise: 23, repetition: 20, note: 15, countIn: 0};
    const next = advanceCursor(end, 'all');
    expect(isRoundBoundary(end,next,'all')).toBe(true);
    expect(isRoundBoundary({...end,exercise:22},{...next,exercise:23},'all')).toBe(false);
    expect(isRoundBoundary(end,advanceCursor(end,'loop'),'loop')).toBe(true);
    const earlier={...end,repetition:19};
    expect(isRoundBoundary(earlier,advanceCursor(earlier,'loop'),'loop')).toBe(false);
    expect(speedUpTempo(80, 5)).toBe(85);
    expect(speedUpTempo(298, 5)).toBe(300);
    expect(formatElapsed(125.98)).toBe('2:05');
  });
  it('starts Standard playback at a selected exercise and continues to the next', () => {
    let cursor = startCursor('all',11,false);
    expect(cursor.exercise).toBe(11);
    cursor = advance(cursor,'all',REPETITIONS*NOTES_PER_EXERCISE);
    expect(cursor.exercise).toBe(12);
  });
});
