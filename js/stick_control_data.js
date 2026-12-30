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
  return { exercise: chosen, repetition: 1, note: 0, countIn: countIn ? 4 : 0 };
}

export function advanceCursor(cursor, mode, exerciseCount = EXERCISES.length) {
  if (cursor.countIn > 0) return { ...cursor, countIn: cursor.countIn - 1 };
  if (cursor.note < NOTES_PER_EXERCISE - 1) return { ...cursor, note: cursor.note + 1 };
  if (cursor.repetition === REPETITIONS) {
    return { exercise: mode === 'all' ? (cursor.exercise + 1) % exerciseCount : cursor.exercise, repetition: 1, note: 0, countIn: 0 };
  }
  return { ...cursor, repetition: cursor.repetition + 1, note: 0 };
}

export function eighthNoteSeconds(bpm) {
  return 30 / bpm;
}

// Retry the exercise from the first note of the first repetition after any mistake.
export function resumeCursor(cursor, countIn) {
  return {...cursor, repetition: 1, note: 0, countIn: countIn ? 4 : 0};
}
export function nextExercise(mode, exercise, exerciseCount = EXERCISES.length) {
  return mode === 'all' ? (exercise + 1) % exerciseCount : exercise;
}
export function shouldClick(frequency, note) {
  return frequency === 8 || (frequency === 4 && note % 2 === 0);
}
// Standard increases after a complete 24-exercise round; Loop Selected
// increases after each block of 20 repetitions of the same exercise.
export function isRoundBoundary(previous, next, mode, exerciseCount = EXERCISES.length) {
  return previous?.countIn === 0 && previous.repetition === REPETITIONS && previous.note === NOTES_PER_EXERCISE - 1 &&
    next.repetition === 1 && next.note === 0 && next.countIn === 0 &&
    (mode === 'loop' ? previous.exercise === next.exercise :
      mode === 'all' && previous.exercise === exerciseCount - 1 && next.exercise === 0);
}
export function speedUpTempo(tempo, amount) {
  return Math.min(300, tempo + Math.max(1, Math.min(100, Math.round(Number(amount) || 5))));
}
export function formatElapsed(seconds) {
  const total = Math.floor(Math.max(0, seconds));
  const minutes = Math.floor(total / 60);
  return minutes + ':' + String(total % 60).padStart(2, '0');
}
