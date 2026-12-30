import { EXERCISES, REPETITIONS, NOTES_PER_EXERCISE } from './stick_control_data.js?v=5';

export function sanitizeRecords(saved, exerciseCount = EXERCISES.length) {
  return Array.from({length: exerciseCount}, (_, i) => {
    const value=saved?.[i];
    const bpm = Number(value);
    return value!==null && value!==undefined && String(value).trim()!=='' && Number.isFinite(bpm) && bpm >= 20 && bpm <= 300 ? Math.round(bpm*100)/100 : null;
  });
}

// Observe notes as their scheduled time passes, never when the scheduler
// queues them. Twenty whole repetitions at one tempo earn a record.
// A pause/skip/reset abandons unfinished attempts, including the final beat.
export class ExerciseRecords {
  constructor(saved, onRecord = () => {}, exerciseCount = EXERCISES.length) {
    this.highest = sanitizeRecords(saved, exerciseCount);
    this.onRecord = onRecord;
    this.resetAttempt();
  }
  resetAttempt() {
    this.exercise = -1;
    this.bpm = null;
    this.count = 0;
    this.previous = null;
    this.pending = null;
  }
  observe(cursor, bpm, endAt) {
    if (cursor.countIn > 0) return;
    const { exercise, repetition, note } = cursor;
    const prev = this.previous;
    const contiguous = prev?.exercise === exercise &&
      ((note === 0 && prev.note === NOTES_PER_EXERCISE - 1 && repetition === (prev.repetition % REPETITIONS) + 1) ||
      (note > 0 && repetition === prev.repetition && note === prev.note + 1));
    if (exercise !== this.exercise || bpm !== this.bpm || !contiguous) {
      this.exercise = exercise;
      this.bpm = bpm;
      this.count = 0;
    }
    // A changed tempo mid-repetition must wait for the next full repetition.
    if (note === 0 || this.count > 0) this.count++;
    this.previous = { exercise, repetition, note };
    if (this.count === REPETITIONS * NOTES_PER_EXERCISE) {
      this.pending = { exercise, bpm, at: endAt };
      this.count = 0;
    }
  }
  flush(now) {
    if (!this.pending || now < this.pending.at) return false;
    const { exercise, bpm } = this.pending;
    this.pending = null;
    if (bpm <= (this.highest[exercise] || 0)) return false;
    this.highest[exercise] = bpm;
    this.onRecord(exercise, bpm, this.highest.slice());
    return true;
  }
}
