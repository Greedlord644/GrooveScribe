// The two exercise pages have independent song records. The key is the
// imported track ID, so a rename or group change does not lose progress.
export const achievementKey = scope => 'groovescribe.' + scope + 'SongAchievements.v1';
const hasTime = record => Number.isFinite(record?.bestMs) && record.bestMs > 0;
export const isSongCleared = record => record?.cleared === true || hasTime(record);
const completedExercises = record => Array.isArray(record?.completed)
  ? [...new Set(record.completed.filter(i => Number.isInteger(i) && i >= 0))] : [];

// Old clears (including the seeded record) imply completion of every exercise.
export function completedExerciseIndices(record, exerciseCount) {
  return isSongCleared(record)
    ? Array.from({length: exerciseCount}, (_, index) => index)
    : completedExercises(record).filter(index => index < exerciseCount);
}
export function songAchievementProgress(record, exerciseCount) {
  const count = completedExerciseIndices(record, exerciseCount).length;
  if (!count) return null;
  const cleared = isSongCleared(record);
  return {completedCount: count, total: exerciseCount, cleared, perfect: cleared && record.perfect === true};
}

export function readAchievements(storage, scope) {
  try {
    const data = JSON.parse(storage.getItem(achievementKey(scope)) || '{}');
    const entries = Object.entries(data).filter(([,r]) => isSongCleared(r) || completedExercises(r).length > 0);
    return Object.assign(Object.create(null), Object.fromEntries(entries));
  } catch { return Object.create(null); }
}
export function saveAchievement(records, round) {
  const prior = records[round.songId];
  const elapsedMs = Math.max(1000, Math.round(round.elapsedMs / 1000) * 1000);
  const improved = !hasTime(prior) || elapsedMs < prior.bestMs;
  const newPerfect = round.perfect && !prior?.perfect;
  if (!improved && !newPerfect) return null;
  records[round.songId] = {
    bestMs: improved ? elapsedMs : prior.bestMs,
    perfect: !!(prior?.perfect || round.perfect),
    ...(round.perfect || prior?.perfect ? {perfectMs: Math.min(prior?.perfectMs || Infinity, round.perfect ? elapsedMs : Infinity)} : {})
  };
  return !isSongCleared(prior) ? 'Song cleared!' : improved ? 'New time record!' : 'Perfect time!';
}
// Each exercise can be earned in any order, in either transport mode and
// across reloads. Progress is explicit until all exercises are completed.
// A clear earned this way does not invent a full-round time or a perfect run.
export function saveExerciseCompletion(records, {songId, exercise}, exerciseCount) {
  if (!songId || !Number.isInteger(exercise) || exercise < 0 || exercise >= exerciseCount) return null;
  const prior = records[songId];
  if (isSongCleared(prior)) return null;
  const completed = completedExercises(prior).filter(i => i < exerciseCount);
  if (completed.includes(exercise)) return null;
  completed.push(exercise);
  if (completed.length === exerciseCount) {
    records[songId] = {cleared: true, perfect: false};
    return 'Song cleared!';
  }
  records[songId] = {completed: completed.sort((a,b) => a-b), perfect: false};
  return 'progress';
}
// The save result is null for all previously earned completions, regardless
// of their original transport mode. Never reward those exercises again.
export function exerciseCompletionNotification(result, mode) {
  if (result !== 'progress' && result !== 'Song cleared!') return null;
  if (mode === 'loop') return {message: 'Exercise complete', detail: result === 'Song cleared!' ? result : null};
  return result === 'Song cleared!' ? {message: result, detail: null} : null;
}
// One-time migration for the owner's previously completed Akcenty run.
// Only a browser that already has an owner cloud backup can receive the
// historical record, and only for an existing, exactly matching local track.
export function seedOwnerAchievement(storage, scope, tracks, records) {
  if (scope !== 'akcenty') return false;
  const marker = 'groovescribe.akcentyBritneySeed.v1';
  try {
    if (storage.getItem(marker)) return false;
    const owner = JSON.parse(storage.getItem('gsbackup.state.v1') || '{}');
    if (!owner.base || !owner.last) return false;
    const track = tracks.find(t => t.name.toLowerCase().replace(/[…]/g, ' ').replace(/[.]/g, ' ').replace(/[–—]/g,'-').replace(/\s+/g,' ').trim() === 'britney spears - baby one more time');
    if (!track) return false;
    // Do not overwrite an existing time, even on restore.
    if (!hasTime(records[track.id])) records[track.id] = {bestMs: 1331000, perfect: false};
    storage.setItem(achievementKey(scope), JSON.stringify(records));
    storage.setItem(marker, 'true');
    return true;
  } catch { return false; }
}

// Advance only from notes whose due time has been reached. In standard mode,
// every note of all 20 repetitions of every exercise must occur in order.
// A pause restarts the CURRENT exercise but retains earlier completed exercises
// and keeps only elapsed playing time, excluding pauses and every count-in.
// Unfinished playing attempts still count towards the time. A skip / music change
// abandons the entire attempt. The final note must finish before award.
export class SongRoundTracker {
  constructor({exerciseCount, repetitions, notes, onComplete = () => {}}) {
    this.block = repetitions * notes;
    this.notes = notes;
    this.total = this.block * exerciseCount;
    this.onComplete = onComplete;
    this.reset();
  }
  reset() { this.attempt = null; this.pending = null; }
  interrupt() { if (this.attempt) this.attempt.perfect = false; }
  pause(exercise, audioNow) {
    this.flush(audioNow);
    if (!this.attempt) return;
    const index = exercise * this.block;
    if (index > this.attempt.next || index < Math.floor(Math.max(0, this.attempt.next - 1) / this.block) * this.block) {
      this.reset();
      return;
    }
    this.interrupt();
    if (this.attempt.activeSince !== null) {
      this.attempt.playedMs += Math.max(0, audioNow - this.attempt.activeSince) * 1000;
      this.attempt.activeSince = null;
    }
    this.attempt.next = index;
    this.pending = null;
  }
  observe({cursor, songId, mode, audioAt, audioEnd}) {
    if (cursor.countIn > 0) return;
    this.flush(audioAt);
    if (!songId || mode !== 'all') { this.reset(); return; }
    const index = cursor.exercise * this.block + (cursor.repetition - 1) * this.notes + cursor.note;
    if (this.attempt && (songId !== this.attempt.songId || index !== this.attempt.next)) this.reset();
    if (!this.attempt) {
      if (index !== 0) return;
      this.attempt = {songId, playedMs: 0, activeSince: null, next: 0, perfect: true};
    }
    // A resumed attempt starts accumulating again only on its first real note.
    if (this.attempt.activeSince === null) this.attempt.activeSince = audioAt;
    this.attempt.next++;
    if (this.attempt.next === this.total) this.pending = {audioEnd};
  }
  flush(audioNow) {
    if (!this.pending || audioNow < this.pending.audioEnd - 1e-8) return false;
    const round = {songId: this.attempt.songId,
      elapsedMs: this.attempt.playedMs + Math.max(0, this.pending.audioEnd - this.attempt.activeSince) * 1000,
      perfect: this.attempt.perfect};
    this.reset();
    this.onComplete(round);
    return true;
  }
}

// A separate tracker credits exactly one complete exercise, independent of
// the contiguous round tracker. A change of song, skip or pause discards
// only the unfinished exercise; previously saved completions remain intact.
export class SongExerciseTracker {
  constructor({exerciseCount, repetitions, notes, onComplete = () => {}}) {
    this.exerciseCount = exerciseCount;
    this.block = repetitions * notes;
    this.notes = notes;
    this.onComplete = onComplete;
    this.reset();
  }
  reset() { this.attempt = null; this.pending = null; }
  observe({cursor, songId, audioAt, audioEnd}) {
    if (cursor.countIn > 0) return;
    this.flush(audioAt);
    const {exercise, repetition, note} = cursor;
    if (!songId || exercise < 0 || exercise >= this.exerciseCount) { this.reset(); return; }
    const index = (repetition - 1) * this.notes + note;
    if (this.attempt && (songId !== this.attempt.songId || exercise !== this.attempt.exercise || index !== this.attempt.next)) this.reset();
    if (!this.attempt) {
      if (index !== 0) return;
      this.attempt = {songId, exercise, next: 0};
    }
    this.attempt.next++;
    if (this.attempt.next === this.block) this.pending = {audioEnd};
  }
  flush(audioNow) {
    if (!this.pending || audioNow < this.pending.audioEnd - 1e-8) return false;
    const {songId, exercise} = this.attempt;
    this.reset();
    this.onComplete({songId, exercise});
    return true;
  }
}
