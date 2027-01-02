import { installCheckboxLabels } from './checkbox_labels.js?v=1';
import { createPracticeWakeLock } from './screen_wake_lock.js?v=1';
import { achievementKey, readAchievements, saveAchievement, seedOwnerAchievement, completedExerciseIndices, songAchievementProgress, saveExerciseCompletion, exerciseCompletionNotification, SongExerciseTracker, SongRoundTracker } from './song_achievements.js?v=5';
import { installBackup } from './backup_ui.js?v=3';
import { practiceTempo } from './practice_tempo.js?v=1';
// Standalone Stick Control practice view; GPL v2; added 2026-12-29.
import { installBackingTracks, createVolumeButton } from './backing_ui.js?v=35';
import { ExerciseRecords } from './stick_control_records.js?v=4';
import { EXERCISES as STICK_EXERCISES, REPETITIONS, NOTES_PER_EXERCISE, startCursor, advanceCursor, eighthNoteSeconds, resumeCursor, nextExercise, shouldClick, speedUpTempo, isRoundBoundary, formatElapsed } from './stick_control_data.js?v=5';
import { constant_OUR_MIDI_SNARE_NORMAL, constant_OUR_MIDI_METRONOME_1, constant_OUR_MIDI_METRONOME_NORMAL, constant_OUR_MIDI_VELOCITY_NORMAL } from './constants.js';

import { ACCENT_EXERCISES, accentHits, practiceVariant } from './akcenty_data.js?v=3';

installCheckboxLabels();

// The practice pages share the transport and audio clock, not their records.
const {isAkcenty, doubleGhost, scope, settingsScope} = practiceVariant(document.body.dataset.practice);
const EXERCISES = isAkcenty ? ACCENT_EXERCISES : STICK_EXERCISES;
const exerciseCount = EXERCISES.length;
const $ = (id) => document.getElementById(id);
const play = $('sc-play');
const stop = $('sc-stop');
const bpmInput = $('sc-bpm');
const slider = $('sc-tempo-slider');
const allButton = $('sc-all');
const loopButton = $('sc-loop');
const frequencyButtons = [...document.querySelectorAll('[data-frequency]')];
const solo = $('sc-solo');
const speedUp = $('sc-speed-up');
const speedSettings = $('sc-speed-settings');
const speedDialog = $('sc-speed-dialog');
const speedAmount = $('sc-speed-amount');
const countIn = $('sc-count-in');
const leftColumn = $('sc-left'), rightColumn = $('sc-right');
const score = $('sc-current-score');
const status = $('sc-status');
const tempoKey = 'groovescribe.' + settingsScope + 'Tempo.v1';
const countInKey = 'groovescribe.countIn.v1';
const clickKey = 'groovescribe.' + settingsScope + 'Click.v1';
const frequencyKey = 'groovescribe.' + settingsScope + 'ClickFrequency.v2';
const soloKey = 'groovescribe.' + settingsScope + 'Solo.v1';
const speedKey = 'groovescribe.' + settingsScope + 'SpeedSettings.v1';
const cards = [];
let mode = 'all';
let chosen = 0;
let ready = false;
let starting = false;
let running = false;
let currentExercise = -1;
let currentNote = -1;
let nextCursor;
let nextAt = 0;
let scheduled = [];
let scheduledDrumHits = [];
let sourceHandles = new Set();
let intervalId = null;
let frameId = null;
let tempo = 80;
const wakeLock = createPracticeWakeLock();
const achievements = readAchievements(localStorage, scope);
let selectedSongId = '';
function renderExerciseProgress() {
  const done = new Set(completedExerciseIndices(achievements[selectedSongId], exerciseCount));
  cards.forEach((card, index) => {
    const complete = done.has(index);
    card.classList.toggle('sc-exercise-cleared', complete);
    card.setAttribute('aria-label', card.dataset.baseLabel + (complete ? ', completed for selected song' : ''));
  });
}
function refreshSongProgress() {
  renderExerciseProgress();
  backing.refreshAchievements();
}
const toast = document.createElement('div');
toast.className = 'sc-achievement-toast';
toast.setAttribute('role', 'status');
toast.setAttribute('aria-live', 'polite');
toast.hidden = true;
document.body.append(toast);
let toastTimer;
function notifyAchievement(message, perfect, detail = null) {
  clearTimeout(toastTimer);
  toast.replaceChildren();
  const icon = document.createElement('span');
  icon.className = 'sc-achievement-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '🏆';
  const content = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = message;
  content.append(title);
  const subtitleText = detail || (perfect && message !== 'Perfect time!' ? 'Perfect time' : '');
  if (subtitleText) {
    const subtitle = document.createElement('div');
    subtitle.textContent = subtitleText;
    content.append(subtitle);
  }
  toast.append(icon, content);
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 5000);
}
const songRound = new SongRoundTracker({
  exerciseCount, repetitions: REPETITIONS, notes: NOTES_PER_EXERCISE,
  onComplete(round) {
    const message = saveAchievement(achievements, round);
    if (!message) return;
    write(achievementKey(scope), JSON.stringify(achievements));
    refreshSongProgress();
    notifyAchievement(message, round.perfect);
  }
});
const songExercise = new SongExerciseTracker({
  exerciseCount, repetitions: REPETITIONS, notes: NOTES_PER_EXERCISE,
  onComplete(exercise) {
    const message = saveExerciseCompletion(achievements, exercise, exerciseCount);
    if (!message) return;
    write(achievementKey(scope), JSON.stringify(achievements));
    refreshSongProgress();
    const notification = exerciseCompletionNotification(message, mode);
    if (notification) notifyAchievement(notification.message, false, notification.detail);
  }
});
const volumeButton = createVolumeButton('sc-volume');
document.querySelector('.sc-tempo').before(volumeButton);
const backing = installBackingTracks({ button: $('sc-music'), volumeButton, getTempo: () => tempo, setPracticeTempo: bpm => updateTempo(bpm), scope: settingsScope, songFilterScope: scope,
  pausePractice: () => { if (running || starting) pause(); },
  getTrackAchievement: id => songAchievementProgress(achievements[id], exerciseCount),
  onTrackSelected: id => { selectedSongId = id; renderExerciseProgress(); },
  onTracksRecovered: tracks => { seedOwnerAchievement(localStorage, scope, tracks, achievements); renderExerciseProgress(); },
  onMusicChanged: () => { songRound.reset(); songExercise.reset(); } });
// Keep other open tabs on the same exercise page in sync with saved progress.
window.addEventListener('storage', event => {
  if (event.key !== achievementKey(scope)) return;
  for (const id of Object.keys(achievements)) delete achievements[id];
  Object.assign(achievements, readAchievements(localStorage, scope));
  refreshSongProgress();
});
let backingBeat = 0;

let generation = 0;
let frequency = 0;
let accumulated = 0;
let totalNotes = 0;
let startedAt = null;
let scheduledTempo = tempo;
let lastScheduledCursor = null;
let completeRoundEligible = true;

function read(key) { try { return localStorage.getItem(key); } catch { return null; } }
function write(key, value) { try { localStorage.setItem(key, String(value)); } catch { /* session only */ } }
const recordKey = 'groovescribe.' + scope + 'HighestBpm.v1';
let savedRecords;
try { savedRecords = JSON.parse(read(recordKey) || '[]'); } catch { savedRecords = []; }
const records = new ExerciseRecords(savedRecords, (exercise, bpm, highest) => {
  write(recordKey, JSON.stringify(highest));
  renderRecordLabels();
}, exerciseCount);
function recordLabel(index) { return 'Highest BPM: ' + (records.highest[index] ?? '—'); }
function renderRecordLabels() {
  cards.forEach((card, i) => card.querySelector('.sc-card-highest').textContent = recordLabel(i));
  if (currentExercise >= 0) {
    $('sc-highest').textContent = recordLabel(currentExercise);
    $('sc-next-highest').textContent = recordLabel(nextExercise(mode, currentExercise, exerciseCount));
  }
}
function setStatus(message, error = false) { status.textContent = message; status.dataset.error = String(error); }
function clampTempo(value) { return practiceTempo(value,tempo); }
function updateTempo(value, manual = true) {
  tempo = clampTempo(value);
  bpmInput.value = String(tempo);
  slider.value = String(tempo);
  write(tempoKey, tempo);
  if (manual) scheduledTempo = tempo;
  backing.prepareTempo(tempo);
}
let returnQuery = '';
try { returnQuery = sessionStorage.getItem('groovescribe.returnQuery.v1') || ''; } catch { /* no storage */ }
if (returnQuery.startsWith('?')) $('sc-back').href = './index.html' + returnQuery;
const previous = new URLSearchParams(returnQuery);
const savedTempo = read(tempoKey);
updateTempo(savedTempo || previous.get('Tempo') || 80);
countIn.checked = read(countInKey) === 'true';
function setFrequency(value) {
  frequency = [0,4,8].includes(Number(value)) ? Number(value) : 0;
  if (!frequency) { solo.checked = false; write(soloKey, false); }
  frequencyButtons.forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.frequency) === frequency)));
  write(frequencyKey, frequency);
}
const savedFrequency = read(frequencyKey);
const savedSolo = read(soloKey) === 'true';
setFrequency(savedFrequency ?? (read(clickKey) === 'true' ? 4 : read(clickKey) === 'false' ? 0 : Number(previous.get('MetronomeFreq')) === 8 ? 8 : Number(previous.get('MetronomeFreq')) > 0 ? 4 : 0));
solo.checked = savedSolo;
if (solo.checked && !frequency) setFrequency(4);
write(soloKey, solo.checked);
try {
  const settings = JSON.parse(read(speedKey) || '{}');
  speedAmount.value = settings.amount ?? 5;

} catch { /* use defaults */ }
function elapsed(at = clock()) {
  return accumulated + (startedAt === null ? 0 : Math.max(0, at - startedAt));
}
function showElapsed() {
  const time = formatElapsed(elapsed());
  if ($('sc-elapsed').textContent !== time) $('sc-elapsed').textContent = time;
  if ($('sc-total-notes').textContent !== String(totalNotes)) $('sc-total-notes').textContent = String(totalNotes);
}
function updateSpeedSettings() {
  const amount = Math.max(1, Math.min(100, Math.round(Number(speedAmount.value) || 5)));
  speedAmount.value = String(amount);
  write(speedKey, JSON.stringify({amount}));
}
updateSpeedSettings();

// F11 is browser-controlled and may not emit a key event. Detect the native
// viewport resize as well as the standards-based Fullscreen API.
function isFullscreen() {
  if (document.fullscreenElement || window.matchMedia('(display-mode: fullscreen)').matches) return true;
  const exactViewport = Math.abs(window.innerWidth - screen.width) <= 8 &&
    Math.abs(window.innerHeight - screen.height) <= 8 &&
    Math.abs(window.outerHeight - window.innerHeight) <= 8;
  // Also recognize native full screen at non-default browser zoom. A maximized
  // window with visible browser chrome has a different inner aspect ratio.
  const fillsScreen = Math.abs(window.outerWidth - screen.width) <= 8 &&
    Math.abs(window.outerHeight - screen.height) <= 8 &&
    Math.abs(window.innerWidth / window.innerHeight - screen.width / screen.height) <= .012;
  return exactViewport || fillsScreen;
}
function syncFocusMode() {
  const full = isFullscreen();
  const focus = full && running;
  const wasFocused = document.body.classList.contains('sc-focus-mode');
  document.body.classList.toggle('sc-focus-mode', focus);
  if (focus && !wasFocused) {
    document.activeElement?.blur?.();
    window.scrollTo(0, 0);
  }
}
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (isFullscreen()) {
      // A native F11 session can only be exited by the browser itself.
      setStatus('Press F11 to exit browser full screen.');
    } else await document.documentElement.requestFullscreen();
  } catch { setStatus('Use F11 to enter full screen.'); }
  syncFocusMode();
}
window.addEventListener('resize', syncFocusMode);
document.addEventListener('fullscreenchange', syncFocusMode);
syncFocusMode();

function notation(pattern) {
  const x = (n) => 28 + n * 38 + (n >= 8 ? 12 : 0);
  let staff = '';
  for (const y of [34, 42, 50, 58, 66]) staff += '<path class="sc-staff" d="M7 ' + y + 'H635"/>';
  let beams = '';
  let notes = '';
  for (let n = 0; n < NOTES_PER_EXERCISE; n++) {
    const cx = x(n);
    if (isAkcenty) {
      if (n % 4 === 0) beams += '<rect class="sc-beam" x="' + (cx - 6) + '" y="79" width="115" height="4"/>';
      const accent = pattern[n] === 'A';
      notes += '<g class="sc-note '+ (accent ? 'sc-accent' : 'sc-ghost') + '" data-note="' + n + '">' +
        '<rect class="sc-note-bg" x="' + (cx - 16) + '" y="7" width="32" height="89" rx="4"/>' +
        '<ellipse class="sc-head" cx="' + cx + '" cy="50" rx="6.8" ry="4.7" transform="rotate(-18 ' + cx + ' 50)"/>' +
        '<path class="sc-stem" d="M' + (cx - 5.5) + ' 50V81"/>' +
        (accent ? '<path class="sc-accent-mark" d="M' + (cx-8) + ' 19 L' + (cx+8) + ' 24 L' + (cx-8) + ' 29"/>' : '') + '</g>';
    } else {
      if (n % 4 === 0) beams += '<rect class="sc-beam" x="' + (cx + 5) + '" y="13" width="115" height="4"/>';
      notes += '<g class="sc-note" data-note="' + n + '">' +
        '<rect class="sc-note-bg" x="' + (cx - 16) + '" y="7" width="32" height="89" rx="4"/>' +
        '<ellipse class="sc-head" cx="' + cx + '" cy="50" rx="6.8" ry="4.7" transform="rotate(-18 ' + cx + ' 50)"/>' +
        '<path class="sc-stem" d="M' + (cx + 5.5) + ' 50V15"/>' +
        '<text class="sc-letter" x="' + cx + '" y="88">' + pattern[n] + '</text></g>';
    }
  }
  return '<svg class="sc-notation" aria-hidden="true" focusable="false" viewBox="0 0 642 100" xmlns="http://www.w3.org/2000/svg">' +
    staff + '<path class="sc-bar" d="M7 34V66 M12 34V66 M319 34V66 M630 34V66 M635 34V66"/>' +
    '<circle class="sc-dot" cx="16" cy="46" r="2"/><circle class="sc-dot" cx="16" cy="54" r="2"/>' +
    '<circle class="sc-dot" cx="626" cy="46" r="2"/><circle class="sc-dot" cx="626" cy="54" r="2"/>' +
    beams + notes + '</svg>';
}
for (const [index, pattern] of EXERCISES.entries()) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'sc-exercise-card';
  card.dataset.baseLabel = 'Select exercise ' + (index + 1) + (isAkcenty ? '' : ': ' + pattern.split('').join(' '));
  card.setAttribute('aria-label', card.dataset.baseLabel);
  card.innerHTML = '<div class="sc-card-heading"><span>Exercise ' + (index + 1) +
    '</span><span class="sc-card-highest"></span><span class="sc-card-state"></span></div>' + notation(pattern);
  card.addEventListener('click', () => {
    selectExercise(mode, index);
  });
  (index < 12 ? leftColumn : rightColumn).append(card);
  cards.push(card);
}
renderRecordLabels();
renderExerciseProgress();

function showCursor(cursor, highlight) {
  const { exercise, repetition, note } = cursor;
  if (exercise !== currentExercise) {
    if (currentExercise >= 0) {
      cards[currentExercise].classList.remove('active');
      cards[currentExercise].querySelector('.sc-card-state').textContent = '';
      cards[currentExercise].removeAttribute('aria-current');
    }
    currentExercise = exercise;
    currentNote = -1;
    cards[exercise].classList.add('active');
    cards[exercise].setAttribute('aria-current', 'true');
    cards[exercise].querySelector('.sc-card-state').textContent = 'Current';
    score.innerHTML = notation(EXERCISES[exercise]);
    $('sc-exercise').textContent = 'Exercise ' + (exercise + 1);
    $('sc-highest').textContent = recordLabel(exercise);
  }
  const upcoming = nextExercise(mode, exercise, exerciseCount);
  const nextScore = $('sc-next-score');
  if (nextScore.dataset.exercise !== String(upcoming)) {
    nextScore.dataset.exercise = String(upcoming);
    nextScore.innerHTML = notation(EXERCISES[upcoming]);
  }
  $('sc-next-title').textContent = 'Exercise ' + (upcoming + 1);
  $('sc-next-highest').textContent = recordLabel(upcoming);
  $('sc-repeat').textContent = repetition + ' / ' + REPETITIONS;
  if (currentNote >= 0) {
    score.querySelector('[data-note="' + currentNote + '"]')?.classList.remove('is-playing');
  }
  currentNote = highlight && cursor.countIn === 0 ? note : -1;
  if (currentNote >= 0) {
    const active = score.querySelector('[data-note="' + currentNote + '"]');
    active?.classList.add('is-playing');
    // Keep the entire sequence legible even on a narrow phone.
    if (score.scrollWidth > score.clientWidth && active) {
      const area = score.getBoundingClientRect();
      const bounds = active.getBoundingClientRect();
      if (bounds.right > area.right || bounds.left < area.left) {
        score.scrollLeft += bounds.left - area.left - area.width / 2;
      }
    }
  }
  $('sc-countdown').textContent = highlight && cursor.countIn > 0
    ? 'Count-in · ' + (5 - cursor.countIn) + ' / 4' : '';
}

function clock() {
  const ctx = globalThis.MIDI?.Player?.ctx;
  return ctx ? ctx.currentTime : performance.now() / 1000;
}
function playSample(note, at, velocity = constant_OUR_MIDI_VELOCITY_NORMAL) {
  const midi = globalThis.MIDI;
  const ctx = midi.Player?.ctx;
  // MIDI.js takes an absolute Web Audio time in the WebAudio driver and a
  // relative delay in its HTML-audio fallback.
  const source = midi.noteOn(9, note, velocity,
    ctx ? Math.max(at, ctx.currentTime + 0.001) : Math.max(0, at - clock()), !!ctx);
  if (source && typeof source.stop === 'function') {
    sourceHandles.add(source);
    source.addEventListener('ended', () => sourceHandles.delete(source), { once: true });
  } else if (typeof source === 'number') {
    sourceHandles.add(source);
    setTimeout(() => sourceHandles.delete(source), Math.max(0, (at - clock()) * 1000) + 50);
  }
}
function playDrumSample(note, at, velocity) {
  playSample(note, at, velocity);
  scheduledDrumHits.push(at);
}
function schedule() {
  if (!running) return;
  const now = clock();
  // Never burst through late notes after a suspended or overloaded browser.
  if (nextAt < now - 0.04) {
    songRound.interrupt();
    nextAt = now + 0.045;
  }
  while (nextAt <= now + 0.10) {
    const cursor = nextCursor;
    const wrap = isRoundBoundary(lastScheduledCursor, cursor, mode, exerciseCount);
    let autoTempo = null, songId = null;
    if (wrap && (mode === 'loop' || completeRoundEligible) && speedUp.checked) {
      autoTempo = speedUpTempo(scheduledTempo, speedAmount.value);
      scheduledTempo = autoTempo;
    }
    if (cursor.countIn > 0) {
      playSample(cursor.countIn === 4 ? constant_OUR_MIDI_METRONOME_1 : constant_OUR_MIDI_METRONOME_NORMAL, nextAt);
    } else {
      // Use the very same scheduled note timestamp. The music's phase follows
      // the eighth-note cursor even during a tempo change or an exercise jump.
      try {
        backing.controller.sync(globalThis.MIDI.Player?.ctx, nextAt, backingBeat, scheduledTempo);
        if (backing.controller.enabled && backing.controller.active && backing.controller.buffer) songId = backing.controller.track?.id || null;
      }
      catch (error) { backing.controller.report('Backing track error: ' + error.message, true); }
      backingBeat += .5;
      if (!solo.checked) {
        if (isAkcenty) {
          // Keep the visual cursor and backing synchronization at eighth-note
          // resolution; only the sound of a quiet stroke gains a second hit.
          for (const hit of accentHits(EXERCISES[cursor.exercise][cursor.note], scheduledTempo, doubleGhost)) {
            playDrumSample(hit.note, nextAt + hit.offset, hit.velocity);
          }
        } else playDrumSample(constant_OUR_MIDI_SNARE_NORMAL, nextAt);
      }
      if (shouldClick(frequency, cursor.note)) {
        playSample(cursor.note % 8 === 0 ? constant_OUR_MIDI_METRONOME_1 : constant_OUR_MIDI_METRONOME_NORMAL, nextAt);
      }
    }
    scheduled.push({ cursor, songId, at: nextAt, bpm: scheduledTempo, endAt: nextAt + eighthNoteSeconds(scheduledTempo), wrap, autoTempo });
    lastScheduledCursor = cursor;
    nextCursor = advanceCursor(cursor, mode, exerciseCount);
    nextAt += cursor.countIn > 0 ? 60 / scheduledTempo : eighthNoteSeconds(scheduledTempo);
  }
}
function displayDue() {
  let due;
  const now = clock();
  while (scheduled.length && scheduled[0].at <= now + 0.004) {
    due = scheduled.shift();
    records.flush(due.at);
    records.observe(due.cursor, due.bpm, due.endAt);
    const songId = backing.controller.enabled && backing.controller.active && backing.controller.track?.id === due.songId ? due.songId : null;
    const achievementEvent = {cursor: due.cursor, songId, mode, audioAt: due.at, audioEnd: due.endAt};
    // Flush the complete round first so a first clear and a first time record
    // earned on the same note create only one notification.
    songRound.observe(achievementEvent);
    songExercise.observe(achievementEvent);
    if (due.wrap) completeRoundEligible = true;
    if (due.autoTempo !== null) updateTempo(due.autoTempo, false);
  }
  while (scheduledDrumHits.length && scheduledDrumHits[0] <= now) {
    scheduledDrumHits.shift();
    totalNotes++;
  }
  records.flush(now);
  songRound.flush(now);
  songExercise.flush(now);
  if (due) showCursor(due.cursor, true);
}
function tick() {
  if (!running) return;
  displayDue();
  showElapsed();
  frameId = requestAnimationFrame(tick);
}
function cancelPlayback(resumeMusic=false, pauseAt=undefined) {
  if(resumeMusic===true)backing.controller.pause(pauseAt);else backing.controller.stop();
  records.resetAttempt();
  backingBeat = 0;
  generation++;
  starting = false;
  if (startedAt !== null) accumulated = elapsed();
  startedAt = null;
  running = false;
  wakeLock.setPlaying(false);
  if (!resumeMusic || resumeMusic !== true) songRound.reset();
  songExercise.reset();
  scheduledTempo = tempo;
  lastScheduledCursor = null;
  syncFocusMode();
  clearInterval(intervalId);
  cancelAnimationFrame(frameId);
  intervalId = frameId = null;
  for (const handle of sourceHandles) {
    try {
      if (typeof handle === 'number') clearTimeout(handle);
      else handle.stop();
    } catch { /* already ended */ }
  }
  sourceHandles.clear();
  scheduledDrumHits = [];
  if (!globalThis.MIDI?.Player?.ctx) globalThis.MIDI?.AudioTag?.stopAllNotes?.();
}
function readyControls() {
  play.textContent = ready ? '▶ Play' : 'Loading sounds…';
  play.disabled = !ready;
  if (ready) setStatus('');
}
function reset() {
  if (running) displayDue();
  cancelPlayback();
  scheduled = [];
  accumulated = 0;
  totalNotes = 0;
  showElapsed();
  if (mode === 'all') chosen = 0;
  completeRoundEligible = mode === 'all' && chosen === 0;
  nextCursor = startCursor(mode, chosen, false);
  showCursor(nextCursor, false);
  readyControls();
}
function pause() {
  if (running) displayDue();
  // Use the actually displayed exercise, not a future note in the look-ahead
  // queue: a mistake on the last stroke still retries the same exercise.
  const exercise = currentExercise < 0 ? chosen : currentExercise;
  const pauseAt = clock();
  songRound.pause(exercise, pauseAt);
  songExercise.flush(pauseAt);
  cancelPlayback(true, pauseAt);
  scheduled = [];
  nextCursor = resumeCursor({exercise, repetition: 1, note: 0, countIn: 0}, false);
  showCursor(nextCursor, false);
  play.textContent = '▶ Resume';
  play.disabled = !ready;
  showElapsed();
  setStatus('');
}
async function start() {
  if (!ready || running || starting) return;
  starting = true;
  const token = ++generation;
  try {
    await globalThis.MIDI.Player?.ctx?.resume();
    if (token !== generation) return;
    nextCursor = resumeCursor(nextCursor, countIn.checked);
    scheduled = [];
    lastScheduledCursor = null;
    scheduledTempo = tempo;
    running = true;
    void wakeLock.setPlaying(true);
    starting = false;
    nextAt = clock() + 0.06;
    startedAt = clock();
    play.textContent = '❚❚ Pause';
    setStatus('');
    syncFocusMode();
    schedule();
    intervalId = setInterval(schedule, 25);
    tick();
  } catch (error) {
    cancelPlayback();
    setStatus('Could not start audio. Try pressing Play again.', true);
    play.textContent = '▶ Play';
  }
}
function selectExercise(newMode, selected) {
  if (running) displayDue();
  const wasRunning = running || starting;
  // A manual exercise/mode selection is not Reset. Keep the saved music
  // resume anchor (or pause at the normal anchor if playback is active).
  // An exercise jump still invalidates the uninterrupted full-round record.
  cancelPlayback(true);
  songRound.reset();
  scheduled = [];
  mode = newMode;
  chosen = selected;
  completeRoundEligible = mode === 'all' && chosen === 0;
  allButton.setAttribute('aria-pressed', String(mode === 'all'));
  loopButton.setAttribute('aria-pressed', String(mode === 'loop'));
  // Selecting an exercise does not reset elapsed practice time or change mode.
  nextCursor = startCursor(mode, chosen, false);
  showCursor(nextCursor, false);
  readyControls();
  if (wasRunning) void start();
}
play.addEventListener('click', () => { if (running || starting) pause(); else void start(); });
stop.addEventListener('click', reset);
$('sc-next-exercise').addEventListener('click', () => {
  if (running) displayDue();
  selectExercise(mode, ((currentExercise < 0 ? chosen : currentExercise) + 1) % EXERCISES.length);
});
allButton.addEventListener('click', () => {
  if (mode !== 'all') selectExercise('all', currentExercise < 0 ? chosen : currentExercise);
});
loopButton.addEventListener('click', () => {
  if (mode !== 'loop') selectExercise('loop', currentExercise < 0 ? chosen : currentExercise);
});
bpmInput.addEventListener('change', () => updateTempo(bpmInput.value));
slider.addEventListener('input', () => updateTempo(slider.value));
countIn.addEventListener('change', () => write(countInKey, countIn.checked));
frequencyButtons.forEach(button => button.addEventListener('click', () => setFrequency(button.dataset.frequency)));
solo.addEventListener('change', () => { if (solo.checked && !frequency) setFrequency(4); write(soloKey, solo.checked); });
$('sc-down').addEventListener('click', () => updateTempo(tempo - 1));
$('sc-up').addEventListener('click', () => updateTempo(tempo + 1));
speedUp.addEventListener('change', () => {
  speedSettings.hidden = !speedUp.checked;
  if (speedUp.checked) speedDialog.showModal();
});
speedSettings.addEventListener('click', () => speedDialog.showModal());
speedAmount.addEventListener('change', updateSpeedSettings);
speedDialog.addEventListener('close', updateSpeedSettings);
document.addEventListener('keydown', (event) => {
  // When the browser forwards F11 to the document, enter/exit DOM fullscreen.
  // Browsers that reserve F11 use their native resize event instead.
  if ((event.code === 'F11' || event.key === 'F11') && !event.repeat) {
    if (document.fullscreenElement || !isFullscreen()) {
      event.preventDefault();
      void toggleFullscreen();
    }
    return;
  }
  if (event.code !== 'Space' || event.repeat || document.querySelector('dialog[open]') ||
    event.target.matches('input[type="number"], input[type="text"], textarea, select, [contenteditable="true"]')) return;
  event.preventDefault();
  if (running || starting) pause(); else void start();
});
document.addEventListener('visibilitychange', () => { if (document.hidden && (running || starting)) pause(); });
window.addEventListener('pagehide', cancelPlayback);
window.addEventListener('pageshow', (event) => { if (event.persisted) reset(); });
reset();

const loadingTimeout = setTimeout(() => {
  if (!ready) setStatus('Drum soundfont did not load. Reload this page and try again.', true);
}, 15000);
try {
  globalThis.MIDI.loadPlugin({
    soundfontUrl: './soundfont/',
    instruments: ['gunshot'],
    callback: () => {
      clearTimeout(loadingTimeout);
      globalThis.MIDI.programChange(9, 127);
      const ctx = globalThis.MIDI.Player?.ctx;
      if (ctx && typeof globalThis.unmute === 'function') globalThis.unmute(ctx);
      ready = true;
      readyControls();
    },
  });
} catch (error) {
  clearTimeout(loadingTimeout);
  setStatus('Drum soundfont could not be initialized. Reload the page.', true);
}

installBackup({isPlaying:()=>running||starting});
