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
    return this.duration > 0 ? Math.min(this.duration, elapsed) : elapsed;
  }
  remaining() {
    return Math.max(0, this.duration - this.elapsed());
  }
  snapshot() {
    const elapsed = this.elapsed();
    const seconds = Math.floor(elapsed / 1000);
    return {
      elapsed,
      seconds,
      totalSeconds: this.completedSeconds + seconds,
      remaining: Math.max(0, this.duration - elapsed),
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

export function installGroovePractice(writer) {
  const $ = (id) => document.getElementById(id);
  const utils = writer.myGrooveUtils;
  const callbacks = utils.midiEventCallbacks;
  const timer = new PracticeTimer();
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
  let deadline = null;
  try {
    const saved = Number(localStorage.getItem(storageKey));
    if (saved >= .1 && saved <= 600) configuredMinutes = saved;
    const last = Number(localStorage.getItem(lastMinutesKey));
    if (last >= .1 && last <= 600) lastMinutes = last;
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
    clearTimeout(deadline);
    interval = deadline = null;
  }
  function checkTime() {
    const snapshot = renderTime();
    if (timer.duration > 0 && timer.active && !timer.inCountIn && timer.startedAt !== null && snapshot.remaining <= 0) {
      // Stop through the real player: audio, looping, note highlights and the
      // play icon all stop together. Keep the aggregate legacy statistics.
      utils.stopMIDI_playback();
    }
  }
  function armClocks() {
    stopClocks();
    if (!timer.active || timer.inCountIn || timer.startedAt === null) return;
    interval = setInterval(checkTime, 100);
    if (timer.duration > 0) deadline = setTimeout(checkTime, timer.remaining());
  }
  function syncFocusMode() {
    const focus = isFullscreen() && playing;
    const wasFocused = document.body.classList.contains('groove-focus-mode');
    document.body.classList.toggle('groove-focus-mode', focus);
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
  $('grooveTimeForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!minutes.reportValidity()) return;
    const next = Number(minutes.value);
    if (Number.isFinite(next) && next >= .1 && next <= 600) {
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
  // When the tab resumes, re-evaluate the monotonic deadline rather than
  // relying on the number of background interval callbacks.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkTime(); });
  renderSetting();
  syncFocusMode();
}
