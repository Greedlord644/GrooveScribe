import { createPracticeWakeLock } from './screen_wake_lock.js?v=1';
// Focused fullscreen and optional timed practice for the existing MIDI player.
export class PracticeTimer {
  constructor(now = () => performance.now()) {
    this.now = now;
    this.completedSeconds = 0;
    this.duration = 0;
    this.elapsedBeforePause = 0;
    this.startedAt = null;
    this.active = false;
    this.inCountIn = false;
    this.finishedAtBoundary = false;
  }
  clearSession() {
    // Commit the displayed whole seconds of the previous session, so both
    // counters advance on the same second boundary in the next session.
    this.completedSeconds += Math.floor(this.elapsed() / 1000);
    this.duration = 0;
    this.elapsedBeforePause = 0;
    this.startedAt = null;
    this.active = false;
    this.inCountIn = false;
    this.finishedAtBoundary = false;
  }
  begin(minutes, countIn) {
    this.clearSession();
    this.duration = Math.max(0, minutes * 60000);
    this.active = true; // zero duration is ordinary, unlimited practice
    this.inCountIn = countIn;
    this.resume();
  }
  enterGroove() {
    this.inCountIn = false;
    this.resume();
  }
  resume() {
    if (this.active && !this.inCountIn && this.startedAt === null) this.startedAt = this.now();
  }
  elapsed(at = this.now()) {
    const elapsed = this.elapsedBeforePause +
      (this.startedAt === null ? 0 : Math.max(0, at - this.startedAt));
    return elapsed;
  }
  reachedTarget(tolerance = 0) {
    return this.active && !this.inCountIn && this.startedAt !== null &&
      this.duration > 0 && this.elapsed() + tolerance >= this.duration;
  }
  // Check only at the end of a complete groove, using the tempo of the
  // MIDI track that just played. A target close to that boundary should
  // not trigger another full repeat. Allow a quarter note plus 50 ms
  // of scheduling jitter, capped at half a second and ~1/4 of short loops.
  finishAtBoundary(bpm, grooveDuration) {
    const tolerance = Number.isFinite(bpm) && bpm > 0 &&
      Number.isFinite(grooveDuration) && grooveDuration > 0
      ? Math.min(500, 60000 / bpm + 50, grooveDuration / 4 + 50)
      : 0;
    if (!this.reachedTarget(tolerance)) return false;
    this.finishedAtBoundary = true;
    return true;
  }
  remaining() {
    return this.finishedAtBoundary ? 0 : Math.max(0, this.duration - this.elapsed());
  }
  snapshot() {
    const elapsed = this.elapsed();
    const seconds = Math.floor(elapsed / 1000);
    return {
      elapsed,
      seconds,
      totalSeconds: this.completedSeconds + seconds,
      remaining: this.finishedAtBoundary ? 0 : Math.max(0, this.duration - elapsed),
    };
  }
  pause() {
    this.elapsedBeforePause = this.elapsed();
    this.startedAt = null;
  }
  stop() {
    this.pause();
    this.active = false;
  }
}

// Migrate old fractional settings while keeping zero as "Time off".
export function normalizePracticeMinutes(value, fallback = 0) {
  if (value === null || value === undefined || String(value).trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.min(600, Math.round(n))) : fallback;
}
export function shiftPracticeMinutes(value, delta, fallback = 15) {
  return Math.max(1, Math.min(600, normalizePracticeMinutes(value, fallback) + delta));
}

export function formatTime(seconds) {
  const value = Math.max(0, Math.floor(seconds));
  return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0');
}

function isFullscreen() {
  if (document.fullscreenElement || window.matchMedia('(display-mode: fullscreen)').matches) return true;
  const exactViewport = Math.abs(window.innerWidth - screen.width) <= 8 &&
    Math.abs(window.innerHeight - screen.height) <= 8 &&
    Math.abs(window.outerHeight - window.innerHeight) <= 8;
  const fillsScreen = Math.abs(window.outerWidth - screen.width) <= 8 &&
    Math.abs(window.outerHeight - screen.height) <= 8 &&
    Math.abs(window.innerWidth / window.innerHeight - screen.width / screen.height) <= .012;
  return exactViewport || fillsScreen;
}

// Keep the current position near the left quarter of the viewport, with room
// for upcoming beats. Clamp to the available content, including very wide bars.
export function gridScrollForProgress(measures, progress, viewportWidth, scrollWidth) {
  if (measures.length <= 2 || viewportWidth <= 0) return 0;
  const phase = Math.max(0, Math.min(1, Number(progress) || 0)) * measures.length;
  const index = Math.min(measures.length - 1, Math.floor(phase));
  const measure = measures[index];
  const x = measure.left + (phase - index) * measure.width;
  return Math.max(0, Math.min(scrollWidth - viewportWidth, x - viewportWidth * .25));
}

export function installGroovePractice(writer, {timer = new PracticeTimer()} = {}) {
  const $ = (id) => document.getElementById(id);
  const utils = writer.myGrooveUtils;
  const callbacks = utils.midiEventCallbacks;
  const wakeLock = createPracticeWakeLock();
  const timeButton = $('grooveTime');
  const dialog = $('grooveTimeDialog');
  const minutes = $('grooveMinutes');
  const storageKey = 'groovescribe.practiceMinutes.v1';
  const lastMinutesKey = 'groovescribe.practiceLastMinutes.v1';
  let configuredMinutes = 0;
  let lastMinutes = 15;
  let playing = false;
  let interval = null;
  const grid = $('musicalInput');
  const measureContainer = $('measureContainer');
  let followFrame = null;
  let priorGridScroll = 0;
  let layout = null;
  function followGrid() {
    followFrame = null;
    if (!document.body.classList.contains('groove-follow-grid')) return;
    if (!layout) {
      const firstLeft = measureContainer.getBoundingClientRect().left;
      layout = [...measureContainer.querySelectorAll(':scope > .staff-container')].map(measure => {
        const rect = measure.getBoundingClientRect();
        return {left: rect.left - firstLeft, width: rect.width};
      });
    }
    const position = globalThis.MIDI?.Player?.getPlaybackProgress?.() ?? 0;
    grid.scrollLeft = gridScrollForProgress(layout, utils.practiceCountIn ? 0 : position, grid.clientWidth, grid.scrollWidth);
    followFrame = requestAnimationFrame(followGrid);
  }
  function stopFollowing() {
    if (followFrame !== null) cancelAnimationFrame(followFrame);
    followFrame = null;
    layout = null;
    if (document.body.classList.contains('groove-follow-grid')) {
      document.body.classList.remove('groove-follow-grid');
      grid.scrollLeft = priorGridScroll;
    }
  }
  try {
    configuredMinutes = normalizePracticeMinutes(localStorage.getItem(storageKey));
    lastMinutes = normalizePracticeMinutes(localStorage.getItem(lastMinutesKey), 15);
    if (configuredMinutes > 0) lastMinutes = configuredMinutes;
  } catch { /* settings remain available in this tab */ }

  function renderTime() {
    const snapshot = timer.snapshot();
    const target = timer.duration || configuredMinutes * 60000;
    $('timedPlayTime').hidden = !configuredMinutes;
    $('timedElapsed').textContent = formatTime(snapshot.seconds);
    $('timedTarget').textContent = formatTime(target / 1000);
    $('timedRemaining').textContent = formatTime(
      Math.ceil((timer.duration ? snapshot.remaining : target) / 1000)
    );
    // Both totals are drawn from a single monotonic sample, not the MIDI
    // event cadence, which may be sparse or cross a count-in boundary.
    utils.renderPracticeStats(snapshot.seconds, snapshot.totalSeconds);
    return snapshot;
  }
  function renderSetting() {
    timeButton.textContent = configuredMinutes ? 'Time · ' + configuredMinutes + ' min' : 'Time';
    timeButton.classList.toggle('practice-active', configuredMinutes > 0);
    timeButton.setAttribute('aria-pressed', String(configuredMinutes > 0));
    timeButton.disabled = playing || utils.isMIDIPaused;
    renderTime();
  }
  function setTime(next) {
    configuredMinutes = next;
    if (next > 0) lastMinutes = next;
    timer.clearSession();
    try {
      localStorage.setItem(storageKey, String(next));
      localStorage.setItem(lastMinutesKey, String(lastMinutes));
    } catch { /* session only */ }
    renderSetting();
  }
  function stopClocks() {
    clearInterval(interval);
    interval = null;
  }
  function checkTime() {
    renderTime(); // The actual MIDI boundary, not a timer callback, stops playback.
  }
  function armClocks() {
    stopClocks();
    if (!timer.active || timer.inCountIn || timer.startedAt === null) return;
    interval = setInterval(checkTime, 100);

  }
  function syncFocusMode() {
    const focus = isFullscreen() && playing;
    const wasFocused = document.body.classList.contains('groove-focus-mode');
    document.body.classList.toggle('groove-focus-mode', focus);
    const follow = focus && !document.body.classList.contains('ladder-page') && writer.numberOfMeasures() > 2;
    if (follow) {
      if (!document.body.classList.contains('groove-follow-grid')) {
        priorGridScroll = grid.scrollLeft;
        document.body.classList.add('groove-follow-grid');
      }
      layout = null; // resize/fullscreen alters the measure widths.
      if (followFrame === null) followFrame = requestAnimationFrame(followGrid);
    } else stopFollowing();
    if (focus !== wasFocused) {
      if (focus) {
        document.activeElement?.blur?.();
        $('RightHandContent').scrollTop = 0;
        window.scrollTo(0, 0);
      }
      // Only redraw the notation, not the MIDI or URL data.
      writer.displayNewSVG();
    }
  }
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (isFullscreen()) {
        window.alert('Press F11 to exit browser full screen.');
      } else await document.documentElement.requestFullscreen();
    } catch { window.alert('Use F11 to enter full screen.'); }
    syncFocusMode();
  }
  window.addEventListener('resize', syncFocusMode);
  document.addEventListener('fullscreenchange', syncFocusMode);
  document.addEventListener('keydown', (event) => {
    if ((event.code === 'F11' || event.key === 'F11') && !event.repeat &&
        (document.fullscreenElement || !isFullscreen())) {
      event.preventDefault();
      void toggleFullscreen();
    }
    // The original global Space shortcut must not play music while a dialog
    // input or button is being operated.
    if (dialog.open && (event.code === 'Space' || event.key === ' ')) event.stopImmediatePropagation();
  }, true);

  timeButton.addEventListener('click', () => {
    minutes.value = String(lastMinutes);
    dialog.showModal();
    minutes.select();
  });
  for (const button of dialog.querySelectorAll('[data-practice-minutes]')) {
    button.addEventListener('click', () => {
      minutes.value = String(shiftPracticeMinutes(minutes.value, Number(button.dataset.practiceMinutes), lastMinutes));
    });
  }
  $('grooveTimeForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!minutes.reportValidity()) return;
    const next = Number(minutes.value);
    if (Number.isInteger(next) && next >= 1 && next <= 600) {
      setTime(next);
      dialog.close();
    }
  });
  $('grooveTimeOff').addEventListener('click', () => { setTime(0); dialog.close(); });
  $('grooveTimeCancel').addEventListener('click', () => dialog.close());

  // A timed session repeats even if the ordinary Repeat toggle is off, without
  // changing that saved playback preference. The count-in is a separate MIDI
  // track; only the real groove track's start begins the practice clock.
  utils.practiceOwnsStats = true;
  utils.practiceShouldRepeat = () => configuredMinutes > 0;
  utils.practiceShouldFinishAtBoundary = () => {
    const player = globalThis.MIDI?.Player;
    if (utils.practiceBoundaryCanStop?.(timer.duration) === false) return false;
    return timer.finishAtBoundary(player?.BPM, player?.endTime);
  };
  utils.practiceTrackStarted = (fresh) => {
    if (fresh) timer.begin(configuredMinutes, !!utils.practiceCountIn);
    else if (!utils.practiceCountIn) timer.enterGroove();
    renderTime();
    armClocks();
  };

  function after(callback, fn) {
    const original = callbacks[callback];
    callbacks[callback] = function (...args) {
      original.apply(this, args);
      fn();
    };
  }
  after('playEvent', () => {
    playing = true;
    void wakeLock.setPlaying(true);
    timer.resume();
    armClocks();
    renderSetting();
    syncFocusMode();
  });
  after('pauseEvent', () => {
    playing = false;
    wakeLock.setPlaying(false);
    timer.pause();
    stopClocks();
    renderSetting();
    syncFocusMode();
  });
  after('stopEvent', () => {
    playing = false;
    wakeLock.setPlaying(false);
    timer.stop();
    stopClocks();
    renderSetting();
    syncFocusMode();
  });
  // Refresh counters immediately when returning to the tab.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkTime(); });
  renderSetting();
  syncFocusMode();
}
