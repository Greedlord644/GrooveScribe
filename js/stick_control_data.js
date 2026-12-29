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

// A pause preserves the exercise and repetition, but restarts its current bar.
export function resumeCursor(cursor, countIn) {
  return {...cursor, note: Math.floor(cursor.note / 8) * 8, countIn: countIn ? 4 : 0};
}
export function nextExercise(mode, exercise) {
  return mode === 'all' ? (exercise + 1) % EXERCISES.length : exercise;
}
export function shouldClick(frequency, note) {
  return frequency === 8 || (frequency === 4 && note % 2 === 0);
}
// Same gradual increase as the editor: floor proportional progress, optionally cap
// at one interval, and apply the result between complete exercise repetitions.
export function speedUpTempo(baseTempo, elapsedSeconds, amount, intervalMinutes, keepIncreasing) {
  const increase = Math.floor(Math.max(0, elapsedSeconds) * amount / (intervalMinutes * 60));
  return Math.min(300, baseTempo + (keepIncreasing ? increase : Math.min(amount, increase)));
}
export function formatElapsed(seconds) {
  const total = Math.floor(Math.max(0, seconds));
  const minutes = Math.floor(total / 60);
  return minutes + ':' + String(total % 60).padStart(2, '0');
}
