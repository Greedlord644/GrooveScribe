// Standalone Stick Control practice view; GPL v2; added 2026-12-29.
import { EXERCISES, REPETITIONS, NOTES_PER_EXERCISE, startCursor, advanceCursor, eighthNoteSeconds } from './stick_control_data.js';
import { constant_OUR_MIDI_SNARE_NORMAL, constant_OUR_MIDI_METRONOME_1, constant_OUR_MIDI_METRONOME_NORMAL, constant_OUR_MIDI_VELOCITY_NORMAL } from './constants.js';

const $ = (id) => document.getElementById(id);
const play = $('sc-play');
const stop = $('sc-stop');
const bpmInput = $('sc-bpm');
const slider = $('sc-tempo-slider');
const allButton = $('sc-all');
const loopButton = $('sc-loop');
const click = $('sc-click');
const countIn = $('sc-count-in');
const library = $('sc-library');
const score = $('sc-current-score');
const status = $('sc-status');
const tempoKey = 'groovescribe.stickTempo.v1';
const countInKey = 'groovescribe.countIn.v1';
const clickKey = 'groovescribe.stickClick.v1';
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

function read(key) { try { return localStorage.getItem(key); } catch { return null; } }
function write(key, value) { try { localStorage.setItem(key, String(value)); } catch { /* session only */ } }
function setStatus(message, error = false) { status.textContent = message; status.dataset.error = String(error); }
function clampTempo(value) { const n = Number(value); return Number.isFinite(n) ? Math.min(300, Math.max(20, Math.round(n))) : tempo; }
function updateTempo(value) {
  tempo = clampTempo(value);
  bpmInput.value = String(tempo);
  slider.value = String(tempo);
  write(tempoKey, tempo);
}
let returnQuery = '';
try { returnQuery = sessionStorage.getItem('groovescribe.returnQuery.v1') || ''; } catch { /* no storage */ }
if (returnQuery.startsWith('?')) $('sc-back').href = './index.html' + returnQuery;
const previous = new URLSearchParams(returnQuery);
const savedTempo = read(tempoKey);
updateTempo(savedTempo || previous.get('Tempo') || 80);
countIn.checked = read(countInKey) === 'true';
click.checked = read(clickKey) === 'true' || (read(clickKey) === null && Number(previous.get('MetronomeFreq')) > 0);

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
  library.append(card);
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
  $('sc-progress-bar').style.width = currentNote < 0 ? '0%' : ((currentNote + 1) / NOTES_PER_EXERCISE * 100) + '%';
  $('sc-note-count').textContent = cursor.countIn > 0
    ? 'Count-in · ' + (5 - cursor.countIn) + ' / 4'
    : currentNote < 0 ? 'Ready · 2 bars' : 'Note ' + (note + 1) + ' / 16';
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
      playSample(constant_OUR_MIDI_SNARE_NORMAL, nextAt);
      if (click.checked && cursor.note % 2 === 0) {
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
  frameId = requestAnimationFrame(tick);
}
function cancelPlayback() {
  generation++;
  starting = false;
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
  nextCursor = startCursor(mode, chosen, false);
  showCursor(nextCursor, false);
  play.textContent = ready ? '▶ Play' : 'Loading sounds…';
  play.disabled = !ready;
  if (ready) setStatus(mode === 'all' ? 'All exercises · 20 complete repetitions each' : 'Loop exercise ' + (chosen + 1) + ' indefinitely');
}
function pause() {
  if (running) {
    displayDue();
    // Resume exactly from the next note that has not sounded.
    if (scheduled.length) nextCursor = scheduled[0].cursor;
  }
  cancelPlayback();
  scheduled = [];
  play.textContent = '▶ Resume';
  play.disabled = !ready;
  setStatus('Paused · resume continues from the next note');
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
    }
    scheduled = [];
    running = true;
    starting = false;
    nextAt = clock() + 0.06;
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
click.addEventListener('change', () => write(clickKey, click.checked));
document.addEventListener('keydown', (event) => {
  if (event.code === 'Space' && !event.repeat && !event.target.matches('button, input, a')) {
    event.preventDefault();
    if (running || starting) pause(); else void start();
  }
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
