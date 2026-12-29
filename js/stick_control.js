// Standalone Stick Control practice view; GPL v2; added 2026-12-29.
import { EXERCISES, REPETITIONS, NOTES_PER_EXERCISE, startCursor, advanceCursor, eighthNoteSeconds, resumeCursor, nextExercise, shouldClick, speedUpTempo, formatElapsed } from './stick_control_data.js?v=2';
import { constant_OUR_MIDI_SNARE_NORMAL, constant_OUR_MIDI_METRONOME_1, constant_OUR_MIDI_METRONOME_NORMAL, constant_OUR_MIDI_VELOCITY_NORMAL } from './constants.js';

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
const speedInterval = $('sc-speed-interval');
const speedKeep = $('sc-speed-keep');
const countIn = $('sc-count-in');
const leftColumn = $('sc-left'), rightColumn = $('sc-right');
const score = $('sc-current-score');
const status = $('sc-status');
const tempoKey = 'groovescribe.stickTempo.v1';
const countInKey = 'groovescribe.countIn.v1';
const clickKey = 'groovescribe.stickClick.v1';
const frequencyKey = 'groovescribe.stickClickFrequency.v2';
const speedKey = 'groovescribe.stickSpeedSettings.v1';
const cards = [];
let mode = 'all';
let chosen = 0;
let ready = false;
let starting = false;
let running = false;
let fresh = true;
let currentExercise = -1;
let currentNote = -1;
let nextCursor;
let nextAt = 0;
let scheduled = [];
let sourceHandles = new Set();
let intervalId = null;
let frameId = null;
let tempo = 80;
let generation = 0;
let frequency = 0;
let accumulated = 0;
let startedAt = null;
let speedBase = 80;
let speedBaseElapsed = 0;

function read(key) { try { return localStorage.getItem(key); } catch { return null; } }
function write(key, value) { try { localStorage.setItem(key, String(value)); } catch { /* session only */ } }
function setStatus(message, error = false) { status.textContent = message; status.dataset.error = String(error); }
function clampTempo(value) { const n = Number(value); return Number.isFinite(n) ? Math.min(300, Math.max(30, Math.round(n))) : tempo; }
function updateTempo(value, manual = true) {
  tempo = clampTempo(value);
  bpmInput.value = String(tempo);
  slider.value = String(tempo);
  write(tempoKey, tempo);
  if (manual) resetSpeedBase();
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
  if (!frequency) solo.checked = false;
  frequencyButtons.forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.frequency) === frequency)));
  write(frequencyKey, frequency);
}
const savedFrequency = read(frequencyKey);
setFrequency(savedFrequency ?? (read(clickKey) === 'true' ? 4 : read(clickKey) === 'false' ? 0 : Number(previous.get('MetronomeFreq')) === 8 ? 8 : Number(previous.get('MetronomeFreq')) > 0 ? 4 : 0));
try {
  const settings = JSON.parse(read(speedKey) || '{}');
  speedAmount.value = settings.amount ?? 5;
  speedInterval.value = settings.interval ?? 2;
  speedKeep.checked = settings.keep ?? true;
} catch { /* use defaults */ }
function elapsed(at = clock()) {
  return accumulated + (startedAt === null ? 0 : Math.max(0, at - startedAt));
}
function showElapsed() {
  const time = formatElapsed(elapsed());
  if ($('sc-elapsed').textContent !== time) $('sc-elapsed').textContent = time;
}
function resetSpeedBase() { speedBase = tempo; speedBaseElapsed = elapsed(); }
function updateSpeedSettings() {
  $('sc-amount-output').textContent = speedAmount.value;
  $('sc-interval-output').textContent = speedInterval.value;
  write(speedKey, JSON.stringify({amount: Number(speedAmount.value), interval: Number(speedInterval.value), keep: speedKeep.checked}));
  resetSpeedBase();
}
updateSpeedSettings();

function notation(pattern) {
  const x = (n) => 28 + n * 38 + (n >= 8 ? 12 : 0);
  let staff = '';
  for (const y of [34, 42, 50, 58, 66]) staff += '<path class="sc-staff" d="M7 ' + y + 'H635"/>';
  let beams = '';
  let notes = '';
  for (let n = 0; n < NOTES_PER_EXERCISE; n++) {
    const cx = x(n);
    if (n % 4 === 0) beams += '<rect class="sc-beam" x="' + (cx + 5) + '" y="13" width="115" height="4"/>';
    notes += '<g class="sc-note" data-note="' + n + '">' +
      '<rect class="sc-note-bg" x="' + (cx - 16) + '" y="7" width="32" height="89" rx="4"/>' +
      '<ellipse class="sc-head" cx="' + cx + '" cy="50" rx="6.8" ry="4.7" transform="rotate(-18 ' + cx + ' 50)"/>' +
      '<path class="sc-stem" d="M' + (cx + 5.5) + ' 50V15"/>' +
      '<text class="sc-letter" x="' + cx + '" y="88">' + pattern[n] + '</text></g>';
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
  card.setAttribute('aria-label', 'Loop exercise ' + (index + 1) + ': ' + pattern.split('').join(' '));
  card.innerHTML = '<div class="sc-card-heading"><span>Exercise ' + (index + 1) +
    '</span><span class="sc-card-state"></span></div>' + notation(pattern);
  card.addEventListener('click', () => selectMode('loop', index));
  (index < 12 ? leftColumn : rightColumn).append(card);
  cards.push(card);
}

function showCursor(cursor, highlight) {
  const { exercise, repetition, note } = cursor;
  if (exercise !== currentExercise) {
    if (currentExercise >= 0) {
      cards[currentExercise].classList.remove('active');
      cards[currentExercise].querySelector('.is-playing')?.classList.remove('is-playing');
      cards[currentExercise].querySelector('.sc-card-state').textContent = '';
      cards[currentExercise].removeAttribute('aria-current');
    }
    currentExercise = exercise;
    currentNote = -1;
    cards[exercise].classList.add('active');
    cards[exercise].setAttribute('aria-current', 'true');
    cards[exercise].querySelector('.sc-card-state').textContent = 'Current';
    score.innerHTML = notation(EXERCISES[exercise]);
    $('sc-exercise').innerHTML = 'Exercise ' + (exercise + 1) + ' <span>/ 24</span>';
  }
  const upcoming = nextExercise(mode, exercise);
  const nextScore = $('sc-next-score');
  if (nextScore.dataset.exercise !== String(upcoming)) {
    nextScore.dataset.exercise = String(upcoming);
    nextScore.innerHTML = notation(EXERCISES[upcoming]);
  }
  $('sc-next-title').textContent = 'Exercise ' + (upcoming + 1) + (mode === 'loop' ? ' · Repeat' : '');
  $('sc-repeat').textContent = mode === 'all' ? repetition + ' / ' + REPETITIONS : repetition + ' / ∞';
  if (currentNote >= 0) {
    score.querySelector('[data-note="' + currentNote + '"]')?.classList.remove('is-playing');
    cards[exercise].querySelector('[data-note="' + currentNote + '"]')?.classList.remove('is-playing');
  }
  currentNote = highlight && cursor.countIn === 0 ? note : -1;
  if (currentNote >= 0) {
    const active = score.querySelector('[data-note="' + currentNote + '"]');
    active?.classList.add('is-playing');
    cards[exercise].querySelector('[data-note="' + currentNote + '"]')?.classList.add('is-playing');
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
function playSample(note, at) {
  const midi = globalThis.MIDI;
  const ctx = midi.Player?.ctx;
  // MIDI.js takes an absolute Web Audio time in the WebAudio driver and a
  // relative delay in its HTML-audio fallback.
  const source = midi.noteOn(9, note, constant_OUR_MIDI_VELOCITY_NORMAL,
    ctx ? Math.max(at, ctx.currentTime + 0.001) : Math.max(0, at - clock()));
  if (source && typeof source.stop === 'function') {
    sourceHandles.add(source);
    source.addEventListener('ended', () => sourceHandles.delete(source), { once: true });
  } else if (typeof source === 'number') {
    sourceHandles.add(source);
    setTimeout(() => sourceHandles.delete(source), Math.max(0, (at - clock()) * 1000) + 50);
  }
}
function schedule() {
  if (!running) return;
  const now = clock();
  // Never burst through late notes after a suspended or overloaded browser.
  if (nextAt < now - 0.04) nextAt = now + 0.045;
  while (nextAt <= now + 0.10) {
    const cursor = nextCursor;
    if (cursor.countIn > 0) {
      playSample(cursor.countIn === 4 ? constant_OUR_MIDI_METRONOME_1 : constant_OUR_MIDI_METRONOME_NORMAL, nextAt);
    } else {
      // Original Groove Scribe ramps tempo at groove boundaries. Match that
      // behavior at each complete two-bar repetition, never mid-pattern.
      if (speedUp.checked && cursor.note === 0) {
        const target = speedUpTempo(speedBase, elapsed(nextAt) - speedBaseElapsed,
          Number(speedAmount.value), Number(speedInterval.value), speedKeep.checked);
        if (target !== tempo) updateTempo(target, false);
      }
      if (!solo.checked) playSample(constant_OUR_MIDI_SNARE_NORMAL, nextAt);
      if (shouldClick(frequency, cursor.note)) {
        playSample(cursor.note % 8 === 0 ? constant_OUR_MIDI_METRONOME_1 : constant_OUR_MIDI_METRONOME_NORMAL, nextAt);
      }
    }
    scheduled.push({ cursor, at: nextAt });
    nextCursor = advanceCursor(cursor, mode);
    nextAt += cursor.countIn > 0 ? 60 / tempo : eighthNoteSeconds(tempo);
  }
}
function displayDue() {
  let due;
  const now = clock();
  while (scheduled.length && scheduled[0].at <= now + 0.004) due = scheduled.shift();
  if (due) showCursor(due.cursor, true);
}
function tick() {
  if (!running) return;
  displayDue();
  showElapsed();
  frameId = requestAnimationFrame(tick);
}
function cancelPlayback() {
  generation++;
  starting = false;
  if (startedAt !== null) accumulated = elapsed();
  startedAt = null;
  running = false;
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
  if (!globalThis.MIDI?.Player?.ctx) globalThis.MIDI?.AudioTag?.stopAllNotes?.();
}
function reset() {
  cancelPlayback();
  scheduled = [];
  fresh = true;
  accumulated = 0;
  showElapsed();
  resetSpeedBase();
  nextCursor = startCursor(mode, chosen, false);
  showCursor(nextCursor, false);
  play.textContent = ready ? '▶ Play' : 'Loading sounds…';
  play.disabled = !ready;
  if (ready) setStatus(mode === 'all' ? 'All exercises · 20 complete repetitions each' : 'Loop exercise ' + (chosen + 1) + ' indefinitely');
}
function pause() {
  if (running) {
    displayDue();
    // Use the next unsounded note, then rewind only to its bar's first beat.
    if (scheduled.length) nextCursor = scheduled[0].cursor;
    nextCursor = resumeCursor(nextCursor, false);
  }
  cancelPlayback();
  scheduled = [];
  play.textContent = '▶ Resume';
  play.disabled = !ready;
  if (nextCursor) showCursor(nextCursor, false);
  showElapsed();
  setStatus('Paused · resume from the beginning of the bar');
}
async function start() {
  if (!ready || running || starting) return;
  starting = true;
  const token = ++generation;
  try {
    await globalThis.MIDI.Player?.ctx?.resume();
    if (token !== generation) return;
    if (fresh) {
      nextCursor = startCursor(mode, chosen, countIn.checked);
      fresh = false;
    } else {
      nextCursor = resumeCursor(nextCursor, countIn.checked);
    }
    scheduled = [];
    running = true;
    starting = false;
    nextAt = clock() + 0.06;
    startedAt = clock();
    play.textContent = '❚❚ Pause';
    setStatus(mode === 'all' ? 'Playing all 24 exercises · 20 repetitions per exercise' : 'Looping exercise ' + (chosen + 1));
    schedule();
    intervalId = setInterval(schedule, 25);
    tick();
  } catch (error) {
    cancelPlayback();
    setStatus('Could not start audio. Try pressing Play again.', true);
    play.textContent = '▶ Play';
  }
}
function selectMode(newMode, selected = chosen) {
  const wasRunning = running || starting;
  mode = newMode;
  chosen = selected;
  allButton.setAttribute('aria-pressed', String(mode === 'all'));
  loopButton.setAttribute('aria-pressed', String(mode === 'loop'));
  reset();
  if (wasRunning) void start();
}
play.addEventListener('click', () => { if (running || starting) pause(); else void start(); });
stop.addEventListener('click', reset);
allButton.addEventListener('click', () => selectMode('all'));
loopButton.addEventListener('click', () => selectMode('loop', currentExercise < 0 ? chosen : currentExercise));
bpmInput.addEventListener('change', () => updateTempo(bpmInput.value));
slider.addEventListener('input', () => updateTempo(slider.value));
countIn.addEventListener('change', () => write(countInKey, countIn.checked));
frequencyButtons.forEach(button => button.addEventListener('click', () => setFrequency(button.dataset.frequency)));
solo.addEventListener('change', () => { if (solo.checked && !frequency) setFrequency(4); });
$('sc-down').addEventListener('click', () => updateTempo(tempo - 1));
$('sc-up').addEventListener('click', () => updateTempo(tempo + 1));
speedUp.addEventListener('change', () => {
  speedSettings.hidden = !speedUp.checked;
  resetSpeedBase();
  if (speedUp.checked) speedDialog.showModal();
});
speedSettings.addEventListener('click', () => speedDialog.showModal());
[speedAmount, speedInterval, speedKeep].forEach(input => input.addEventListener('input', updateSpeedSettings));
document.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || event.repeat || speedDialog.open ||
    event.target.matches('input:not([type="range"]), textarea, select, [contenteditable="true"]')) return;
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
      reset();
    },
  });
} catch (error) {
  clearTimeout(loadingTimeout);
  setStatus('Drum soundfont could not be initialized. Reload the page.', true);
}
