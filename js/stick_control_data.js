// Practice patterns transcribed exclusively from the user-supplied Stick Control,
// Single Beat Combinations, printed page 5. Each group is four eighth notes.
// GPL v2; added 2026-12-29.
export const EXERCISES = Object.freeze([
  'RLRL RLRL RLRL RLRL',
  'LRLR LRLR LRLR LRLR',
  'RRLL RRLL RRLL RRLL',
  'LLRR LLRR LLRR LLRR',
  'RLRR LRLL RLRR LRLL',
  'RLLR LRRL RLLR LRRL',
  'RRLR LLRL RRLR LLRL',
  'RLRL LRLR RLRL LRLR',
  'RRRL RRRL RRRL RRRL',
  'LLLR LLLR LLLR LLLR',
  'RLLL RLLL RLLL RLLL',
  'LRRR LRRR LRRR LRRR',
  'RRRR LLLL RRRR LLLL',
  'RLRL RRLL RLRL RRLL',
  'LRLR LLRR LRLR LLRR',
  'RLRL RLRR LRLR LRLL',
  'RLRL RLLR LRLR LRRL',
  'RLRL RRLR LRLR LLRL',
  'RLRL RRRL RLRL RRRL',
  'LRLR LLLR LRLR LLLR',
  'RLRL RLLL RLRL RLLL',
  'LRLR LRRR LRLR LRRR',
  'RLRL RRRR LRLR LLLL',
  'RRLL RLRR LLRR LRLL',
].map((pattern) => pattern.replace(/ /g, '')));

export const NOTES_PER_EXERCISE = 16;
export const REPETITIONS = 20;

export function startCursor(mode, chosen, countIn) {
  return { exercise: mode === 'all' ? 0 : chosen, repetition: 1, note: 0, countIn: countIn ? 4 : 0 };
}

export function advanceCursor(cursor, mode) {
  if (cursor.countIn > 0) return { ...cursor, countIn: cursor.countIn - 1 };
  if (cursor.note < NOTES_PER_EXERCISE - 1) return { ...cursor, note: cursor.note + 1 };
  if (mode === 'all' && cursor.repetition === REPETITIONS) {
    return { exercise: (cursor.exercise + 1) % EXERCISES.length, repetition: 1, note: 0, countIn: 0 };
  }
  return { ...cursor, repetition: cursor.repetition + 1, note: 0 };
}

export function eighthNoteSeconds(bpm) {
  return 30 / bpm;
}
