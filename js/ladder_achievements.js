import {achievementKey, isSongCleared, readAchievements} from './song_achievements.js?v=5';

export const LADDER_ACHIEVEMENT_SCOPE = 'ladder';
export const LADDER_CLEAR_SECONDS = 10 * 60;
const key = achievementKey(LADDER_ACHIEVEMENT_SCOPE);
const seedKey = 'groovescribe.ladderHistoricalClears.v1';
const historicalNames = ['twenty one pilots - routines in the night', 'bad omens - dying to love'];
const normalizeName = name => String(name || '').toLowerCase().replace(/[–—−]/g, '-')
  .replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').trim();

export function saveLadderCompletion(records, songId) {
  if (!songId || isSongCleared(records[songId])) return false;
  records[songId] = {cleared: true};
  return true;
}

// Use the same owner-backup guard as the historical Akcenty record. A
// separately tracked migration for each title also handles partial restores.
export function seedLadderClears(storage, tracks, records) {
  try {
    const owner = JSON.parse(storage.getItem('gsbackup.state.v1') || '{}');
    if (!owner.base || !owner.last) return false;
    const seeded = new Set(JSON.parse(storage.getItem(seedKey) || '[]'));
    let changed = false, found = false;
    for (const name of historicalNames) {
      if (seeded.has(name)) continue;
      const track = tracks.find(t => normalizeName(t.name) === name);
      if (!track?.id) continue;
      changed = saveLadderCompletion(records, track.id) || changed;
      seeded.add(name);
      found = true;
    }
    if (found) {
      // Write the clear first; a failed write must not consume the migration.
      storage.setItem(key, JSON.stringify(records));
      storage.setItem(seedKey, JSON.stringify([...seeded]));
    }
    return changed;
  } catch { return false; }
}

// The audio clock advances only while Web Audio is running. Count from the
// scheduled start of a real backing source, not the page's Total Play Time.
// The caller resets on every pause, stop, song change, or count-in.
export class LadderSongTracker {
  constructor({durationSeconds = LADDER_CLEAR_SECONDS, onComplete = () => {}} = {}) {
    this.durationSeconds = durationSeconds;
    this.onComplete = onComplete;
    this.reset();
  }
  reset() { this.attempt = null; }
  secondsUntilClear(audioNow) {
    if (!this.attempt || !Number.isFinite(audioNow)) return Infinity;
    return Math.max(0, this.durationSeconds - Math.max(0, audioNow - this.attempt.startAt));
  }
  observe({songId, audioNow, sourceStart} = {}) {
    if (!songId || !Number.isFinite(audioNow) || !Number.isFinite(sourceStart)) {
      this.reset();
      return false;
    }
    const a = this.attempt;
    // A future source after an already-started one indicates a gap. A newer
    // pending start can also replace a source that has not yet sounded.
    if (!a || a.songId !== songId || audioNow < a.lastNow ||
        (sourceStart > audioNow && sourceStart !== a.sourceStart)) {
      this.attempt = {songId, sourceStart, startAt: Math.max(audioNow, sourceStart), lastNow: audioNow, notified: false};
    }
    const attempt = this.attempt;
    attempt.lastNow = audioNow;
    if (attempt.notified || audioNow - attempt.startAt < this.durationSeconds) return false;
    attempt.notified = true;
    this.onComplete(songId);
    return true;
  }
}

// A crossfade may have scheduled a new node before it becomes audible. The
// previous node still counts until its actual end; a silent gap does not.
export function ladderBackingSample(controller, player, countIn, transportEnding = false) {
  const audioNow = player?.ctx?.currentTime;
  if ((!player?.playing && !transportEnding) || countIn || !controller?.enabled ||
      !controller?.track?.id || !controller?.buffer || !Number.isFinite(audioNow)) return {};
  const sources = [...controller.playingSources].filter(source => source.until > audioNow);
  const source = sources.filter(s => s.when <= audioNow).sort((a,b) => a.when-b.when)[0]
    || sources.sort((a,b) => a.when-b.when)[0];
  return source ? {songId:controller.track.id, audioNow, sourceStart:source.when} : {};
}

// When Time is set to ten minutes, the ordinary early-stop tolerance must
// not prevent a nearly completed first ladder clear. Wait for the next full
// groove only when actual backing time is less than a second short.
export function waitForNearLadderClear(practiceDurationMs, remainingSeconds, alreadyCleared) {
  return practiceDurationMs === LADDER_CLEAR_SECONDS * 1000 && !alreadyCleared &&
    remainingSeconds > 0 && remainingSeconds <= .75;
}

export function createLadderSongAchievements(storage, {refreshPicker = () => {}, notify = () => {}, durationSeconds = LADDER_CLEAR_SECONDS} = {}) {
  const records = readAchievements(storage, LADDER_ACHIEVEMENT_SCOPE);
  function refresh() {
    Object.assign(records, readAchievements(storage, LADDER_ACHIEVEMENT_SCOPE));
  }
  const tracker = new LadderSongTracker({durationSeconds,onComplete(songId) {
    refresh();
    if (!saveLadderCompletion(records, songId)) return;
    try { storage.setItem(key, JSON.stringify(records)); } catch { /* session-only */ }
    refreshPicker();
    notify('Song cleared!');
  }});
  return {
    tracker,
    getAchievement: id => isSongCleared(records[id]) ? {cleared:true} : null,
    seed(tracks) { refresh(); return seedLadderClears(storage, tracks, records); },
    storageChanged(event) {
      if (event.key !== key && event.key !== null) return;
      for (const id of Object.keys(records)) delete records[id];
      refresh();
      refreshPicker();
    }
  };
}

export function createLadderToast() {
  const toast = document.createElement('div');
  toast.className = 'ladder-achievement-toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  toast.hidden = true;
  const icon = document.createElement('span');
  icon.textContent = '🏆';
  icon.setAttribute('aria-hidden', 'true');
  const title = document.createElement('strong');
  toast.append(icon, title);
  document.body.append(toast);
  let timer;
  return message => {
    title.textContent = message;
    clearTimeout(timer);
    toast.hidden = false;
    timer = setTimeout(() => { toast.hidden = true; }, 5000);
  };
}
