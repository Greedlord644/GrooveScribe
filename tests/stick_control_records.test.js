import { describe, expect, it } from 'vitest';
import { ExerciseRecords, sanitizeRecords } from '../js/stick_control_records.js';
import { startCursor, advanceCursor, REPETITIONS, NOTES_PER_EXERCISE } from '../js/stick_control_data.js';

function playNotes(records, cursor, mode, bpm, count, at = 0) {
  for (let i = 0; i < count; i++) {
    records.flush(at);
    records.observe(cursor, bpm, at + 30 / bpm);
    at += 30 / bpm;
    cursor = advanceCursor(cursor, mode);
  }
  return { cursor, at };
}
const total = REPETITIONS * NOTES_PER_EXERCISE;
describe('Stick Control personal tempo records', () => {
  it('records only at the completed end of twenty repetitions', () => {
    const changes = [];
    const records = new ExerciseRecords([], (...args) => changes.push(args));
    const {at} = playNotes(records, startCursor('all', 0, false), 'all', 145, total);
    expect(records.highest[0]).toBe(null);
    expect(records.flush(at - .01)).toBe(false);
    expect(records.flush(at)).toBe(true);
    expect(records.highest[0]).toBe(145);
    expect(changes.length).toBe(1);
  });
  it('ignores a lower tempo, improves a higher one, and has independent exercise records', () => {
    const records = new ExerciseRecords([145]);
    let result = playNotes(records, startCursor('all', 0, false), 'all', 130, total);
    records.flush(result.at);
    expect(records.highest[0]).toBe(145);
    records.resetAttempt();
    result = playNotes(records, startCursor('all', 0, false), 'all', 150, total);
    records.flush(result.at);
    expect(records.highest[0]).toBe(150);
    result = playNotes(records, result.cursor, 'all', 150, total, result.at);
    records.flush(result.at);
    expect(records.highest[1]).toBe(150);
    expect(records.highest[2]).toBe(null);
  });
  it('does not save a partial attempt on pause, skip, count-in or reset', () => {
    const records = new ExerciseRecords([]);
    records.observe(startCursor('all', 0, true), 145, .5);
    const {at} = playNotes(records, startCursor('all', 0, false), 'all', 145, total);
    records.resetAttempt();
    records.flush(at + 1);
    expect(records.highest[0]).toBe(null);
    playNotes(records, startCursor('all', 0, false), 'all', 145, total - 1);
    records.resetAttempt();
    const result = playNotes(records, startCursor('all', 1, false), 'all', 145, total);
    records.flush(result.at);
    expect(records.highest[0]).toBe(null);
    expect(records.highest[1]).toBe(145);
  });
  it('does not award mixed-tempo practice, but twenty consecutive full repetitions in Loop selected count', () => {
    const records = new ExerciseRecords([]);
    let result = playNotes(records, startCursor('loop', 5, false), 'loop', 100, 8);
    result = playNotes(records, result.cursor, 'loop', 145, total, result.at);
    records.flush(result.at);
    expect(records.highest[5]).toBe(null);
    result = playNotes(records, result.cursor, 'loop', 145, 8, result.at);
    records.flush(result.at);
    expect(records.highest[5]).toBe(145);
    expect(result.cursor.exercise).toBe(5);
  });
  it('sanitizes stored records and keeps all 24 entries', () => {
    const records = sanitizeRecords([80, -1, null, 301, '120', 'invalid']);
    expect(records.length).toBe(24);
    expect(records.slice(0,6)).toEqual([80,null,null,null,120,null]);
  });
});
