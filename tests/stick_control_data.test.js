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
    expect(advance(startCursor('all', 8, true), 'all', 4)).toEqual(startCursor('all', 0, false));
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
  it('loops a selected exercise even beyond the twentieth repetition', () => {
    const cursor = advance(startCursor('loop', 23, false), 'loop', 35 * NOTES_PER_EXERCISE);
    expect(cursor).toMatchObject({ exercise: 23, repetition: 36, note: 0 });
  });
  it('uses quarter-note BPM for the eighth note duration', () => {
    expect(eighthNoteSeconds(120)).toBe(0.25);
  });
});
