import { BackingAudio, BUILTIN_TRACKS, GrooveBackingClock, clampVolume, MAX_MUSIC_GAIN } from './backing_audio.js?v=4';
import { createLoopEditor } from './backing_loop_editor.js?v=1';
import { describeRange } from './backing_range.js?v=1';

const DB = 'groovescribe.backingTracks.v1';
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('tracks', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function requestDB(mode, method, value) {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('tracks', mode);
      const store = tx.objectStore('tracks');
      const req = method === 'getAll' ? store.getAll() : store[method](value);
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error || req.error);
    });
  } finally { db.close(); }
}

function preferences(key) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { }
  const vol = (key, fallback) => Number.isFinite(saved.volumes?.[key]) ? clampVolume(key, saved.volumes[key]) : fallback;
  return { enabled: saved.enabled === true, track: String(saved.track || ''), volumes: {
    music: vol('music', 1), drums: vol('drums', 1), click: vol('click', 1)
  }};
}

export function createVolumeButton(id) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = id;
  button.className = 'practice-volume';
  button.title = 'Volume';
  button.setAttribute('aria-label', 'Volume');
  button.setAttribute('aria-haspopup', 'dialog');
  button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h4l5-4v14l-5-4H3z"/><path d="M16 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/></svg>';
  return button;
}

function mixerRow(channel, label, max = 100) {
  return `<div class="backing-mixer-row" data-mixer-channel="${channel}">
    <span class="backing-channel-label">${label}</span>
    <input type="range" min="0" max="${max}" step="1" data-channel="${channel}" aria-label="${label} volume">
    <span class="backing-percent"><input type="number" min="0" max="${max}" step="1" inputmode="numeric" data-percent="${channel}" aria-label="${label} volume percent"><span aria-hidden="true">%</span></span>
    <button class="backing-reset-channel" type="button" data-reset-channel="${channel}" title="Reset ${label} to 100%" aria-label="Reset ${label} to 100%">↺</button>
  </div>`;
}
const rhythmMixer = mixerRow('drums', 'Drums') + mixerRow('click', 'Metronome');

export function installBackingTracks({ button, volumeButton, getTempo, scope = 'groove', pausePractice = () => {}, onLoopChanged = () => {} }) {
  const key = 'groovescribe.backingSettings.v1.' + scope;
  const settings = preferences(key);
  const dialog = document.createElement('dialog');
  dialog.className = 'backing-dialog';
  dialog.setAttribute('aria-labelledby', 'backing-title');
  dialog.innerHTML = `
    <div class="backing-heading"><h2 id="backing-title">Backing Tracks</h2><button type="button" class="backing-close" aria-label="Close">✕</button></div>
    <label class="backing-enable"><input type="checkbox" id="backing-enable"> Enable music during practice</label>
    <label class="backing-field">Track <select id="backing-track"></select></label>
    <p class="backing-status" role="status" id="backing-status"></p>
    <div class="backing-loop-row" id="backing-loop-row" hidden>
      <span id="backing-loop-summary"></span><button type="button" id="backing-edit-loop" disabled>Edit loop</button>
    </div>
    <div class="backing-mixer">
      ${mixerRow('music', 'Music', MAX_MUSIC_GAIN * 100)}
      ${rhythmMixer}
      <button type="button" class="backing-reset-all">Reset volumes</button>
    </div>
    <p class="backing-help">4/4 loops follow the practice tempo. Music starts after count-in, and stops with playback.</p>
    <div class="backing-actions"><button type="button" id="backing-import-toggle">Import audio</button><button type="button" id="backing-delete" hidden>Delete track</button><button type="button" class="backing-done">Done</button></div>
    <form class="backing-import" id="backing-import" hidden>
      <h3>My Backing Tracks</h3>
      <label>Audio file <input id="backing-file" type="file" accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a" required></label>
      <label>Name <input id="backing-name" type="text" maxlength="80" required></label>
      <label>Original BPM <input id="backing-bpm" type="number" min="20" max="300" step="0.01" value="145" required></label>
      <p class="backing-help">Use your own audio or files you are authorized to use. Stored only in this browser.</p>
      <p id="backing-import-error" class="backing-status" data-error="true" role="status"></p><button type="submit" id="backing-save">Save track</button>
    </form>`;
  const volumeDialog = document.createElement('dialog');
  volumeDialog.className = 'backing-dialog volume-dialog';
  volumeDialog.setAttribute('aria-labelledby', 'volume-title');
  volumeDialog.innerHTML = `
    <div class="backing-heading"><h2 id="volume-title">Volume</h2><button type="button" class="backing-close" aria-label="Close">✕</button></div>
    <div class="backing-mixer">${rhythmMixer}<button type="button" class="backing-reset-all">Reset volumes</button></div>
    <div class="backing-actions"><button type="button" class="backing-done">Done</button></div>`;
  document.body.append(dialog, volumeDialog);
  const $ = id => dialog.querySelector('#' + id);
  const status = $('backing-status'), selector = $('backing-track'), enabled = $('backing-enable');
  const controller = new BackingAudio({
    context: () => globalThis.MIDI?.Player?.ctx,
    status: (text, error = false) => { status.textContent = text; status.dataset.error = String(error); },
    volumes: settings.volumes
  });
  const report = controller.report;
  const importError = message => { $('backing-import-error').textContent = message; };
  let imported = [];
  let tracks = [...BUILTIN_TRACKS];
  let loading = null;
  let loadedId = '';
  let prepareTimer = null;
  let recoveredTracks = false;
  const editor = createLoopEditor({ controller, onSave: async next => {
    // Validate before writing; do not mutate the currently playing selection
    // until the local database transaction succeeds.
    const prepared = controller.prepareRange(next);
    await requestDB('readwrite', 'put', next);
    controller.configureRange(next, controller.context(), prepared);
    imported = imported.map(t => t.id === next.id ? next : t);
    tracks = [...BUILTIN_TRACKS, ...imported];
    onLoopChanged();
    controller.prepare(getTempo());
    updateLoopInfo();
  }});
  function updateLoopInfo() {
    const row = $('backing-loop-row'), edit = $('backing-edit-loop');
    const chosen = imported.some(t => t.id === settings.track);
    row.hidden = !chosen;
    const ready = chosen && loadedId === settings.track && controller.track?.id === settings.track &&
      !!controller.source && !!controller.selection;
    edit.disabled = !ready;
    $('backing-loop-summary').textContent = ready
      ? (controller.selection.start === 0 && controller.selection.end === controller.totalBars
        ? 'Whole track · ' + controller.totalBars + ' bars'
        : describeRange(controller.selection))
      : 'Loading track…';
  }
  $('backing-edit-loop').addEventListener('click', () => {
    pausePractice();
    if (!editor.open()) report('Wait for the audio file to finish loading.', true);
  });
  // Preserve the original MIDI soundfont rendering; the two existing output
  // branches are routed through independent unity-gain buses.
  if (globalThis.MIDI?.WebAudio) {
    globalThis.MIDI.WebAudio.practiceDestinationForNote = (note, ctx) => controller.destinationFor(note, ctx);
  }
  function saveSettings() { try { localStorage.setItem(key, JSON.stringify(settings)); } catch { } }
  function buttonState() {
    button.textContent = settings.enabled ? 'Music · ON' : 'Music';
    button.setAttribute('aria-pressed', String(settings.enabled));
    button.classList.toggle('practice-active', settings.enabled);
    enabled.checked = settings.enabled;
    $('backing-delete').hidden = !imported.some(t => t.id === settings.track);
    enabled.disabled = !tracks.length;
    selector.disabled = !tracks.length;
    updateLoopInfo();
  }
  function renderTracks() {
    tracks = [...BUILTIN_TRACKS, ...imported];
    if (recoveredTracks && !tracks.some(t => t.id === settings.track)) {
      settings.track = tracks[0]?.id || '';
      if (!tracks.length) {
        settings.enabled = false;
        controller.setEnabled(false);
        controller.clearTrack();
        loadedId = '';
        report('No backing tracks. Import an audio file to get started.');
      }
      saveSettings();
    }
    selector.replaceChildren();
    if (!tracks.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = recoveredTracks ? 'No tracks imported' : 'Loading tracks…';
      selector.append(opt);
    }
    for (const [label, group] of [['Built-in tracks', BUILTIN_TRACKS], ['My Backing Tracks', imported]]) {
      if (!group.length) continue;
      const optgroup = document.createElement('optgroup'); optgroup.label = label;
      for (const track of group) {
        const opt = document.createElement('option');
        opt.value = track.id;
        opt.textContent = track.name + (track.genre ? ' — ' + track.genre : '') + ' · ' + track.bpm + ' BPM';
        optgroup.append(opt);
      }
      selector.append(optgroup);
    }
    selector.value = settings.track;
    buttonState();
  }
  function loadSelected(force = false) {
    const track = tracks.find(t => t.id === settings.track);
    if (!track) return Promise.resolve(false);
    if (!force && loadedId === track.id && controller.buffer) return Promise.resolve(true);
    loadedId = track.id;
    const task = controller.load(track);
    loading = task;
    updateLoopInfo();
    return task.then(ok => {
      if (loading === task) { loading = null; if (ok) controller.prepare(getTempo()); updateLoopInfo(); }
      return ok;
    });
  }
  function updateEnabled(on) {
    on = on && tracks.length > 0;
    settings.enabled = on;
    controller.setEnabled(on);
    buttonState(); saveSettings();
    if (on && (!controller.buffer || loadedId !== settings.track) && !loading) void loadSelected();
  }
  controller.enabled = settings.enabled;
  renderTracks();
  const recovered = requestDB('readonly', 'getAll').then(items => {
    imported = items;
    recoveredTracks = true;
    renderTracks();
    if (settings.enabled && !loading) return loadSelected();
  }).catch(() => {
    recoveredTracks = true;
    settings.enabled = false;
    controller.setEnabled(false);
    report('Local tracks could not be read. You can try importing again.', true);
    renderTracks();
  });
  
  button.addEventListener('click', () => {
    dialog.showModal();
    if ((!controller.buffer || loadedId !== settings.track) && !loading) void recovered.then(() => loadSelected());
  });
  volumeButton?.addEventListener('click', () => volumeDialog.showModal());
  for (const modal of [dialog, volumeDialog]) {
    for (const b of modal.querySelectorAll('.backing-close,.backing-done')) b.addEventListener('click', () => modal.close());
    // Keep global transport and tempo keyboard shortcuts out of dialogs,
    // without preventing native keyboard operation of the sliders.
    modal.addEventListener('keydown', e => e.stopPropagation());
  }
  enabled.addEventListener('change', () => updateEnabled(enabled.checked));
  selector.addEventListener('change', () => {
    settings.track = selector.value;
    saveSettings(); buttonState(); void loadSelected(true);
  });
  const mixers = [dialog, volumeDialog];
  const sliders = mixers.flatMap(modal => [...modal.querySelectorAll('[data-channel]')]);
  const numericFields = mixers.flatMap(modal => [...modal.querySelectorAll('[data-percent]')]);
  function syncVolume(channel, editing = null) {
    const percent = String(Math.round(settings.volumes[channel] * 100));
    for (const slider of sliders.filter(el => el.dataset.channel === channel)) slider.value = percent;
    for (const field of numericFields.filter(el => el.dataset.percent === channel)) {
      if (field !== editing) field.value = percent;
    }
    if (volumeButton) {
      const muted = settings.volumes.drums === 0 && settings.volumes.click === 0;
      volumeButton.classList.toggle('volume-muted', muted);
      volumeButton.title = 'Volume · Drums ' + Math.round(settings.volumes.drums * 100) + '% · Metronome ' + Math.round(settings.volumes.click * 100) + '%';
    }
  }
  function applyPercent(channel, value, editing = null) {
    controller.setVolume(channel, Math.round(value) / 100);
    syncVolume(channel, editing);
    saveSettings();
  }
  for (const input of sliders) {
    input.addEventListener('input', () => applyPercent(input.dataset.channel, Number(input.value)));
  }
  for (const field of numericFields) {
    const channel = field.dataset.percent;
    field.addEventListener('input', () => {
      // Keep transient blank/out-of-range text editable; commit valid numbers
      // immediately and clamp or restore on blur/Enter.
      if (field.value !== '' && field.validity.valid) applyPercent(channel, Number(field.value), field);
    });
    function commit() {
      if (field.value === '' || !Number.isFinite(field.valueAsNumber)) syncVolume(channel);
      else applyPercent(channel, field.valueAsNumber);
    }
    field.addEventListener('change', commit);
    field.addEventListener('blur', commit);
    field.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); field.blur(); }
    });
  }
  for (const modal of mixers) {
    for (const reset of modal.querySelectorAll('[data-reset-channel]')) {
      reset.addEventListener('click', () => applyPercent(reset.dataset.resetChannel, 100));
    }
    modal.querySelector('.backing-reset-all').addEventListener('click', () => {
      for (const input of modal.querySelectorAll('[data-channel]')) applyPercent(input.dataset.channel, 100);
    });
  }
  for (const channel of ['music', 'drums', 'click']) syncVolume(channel);
  const form = $('backing-import'), fileInput = $('backing-file'), nameInput = $('backing-name');
  $('backing-import-toggle').addEventListener('click', () => { form.hidden = !form.hidden; });
  fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) nameInput.value = fileInput.files[0].name.replace(/\.[^.]+$/, '').slice(0, 80);
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const file = fileInput.files[0], bpm = Number($('backing-bpm').value);
    if (!file || !nameInput.value.trim() || !(bpm >= 20 && bpm <= 300)) return;
    importError('');
    if (file.size > 100 * 1024 * 1024) { importError('Choose a file under 100 MB.'); return; }
    const saveButton = $('backing-save');
    saveButton.disabled = true; $('backing-edit-loop').disabled = true;
    selector.disabled = true; $('backing-delete').disabled = true; enabled.disabled = true;
    const track = { id: 'local-' + crypto.randomUUID(), name: nameInput.value.trim(), file, bpm,
      bars: null, start: null, autoLoop: true, loopRange: null };
    const previous = settings.track;
    try {
      if (!(await controller.load(track))) { importError(status.textContent); loadedId = ''; return; }
      await requestDB('readwrite', 'put', track);
      imported.push(track); settings.track = track.id; loadedId = track.id;
      saveSettings(); renderTracks(); form.reset(); form.hidden = true;
      controller.prepare(getTempo());
      report('Saved in My Backing Tracks.');
    } catch (error) {
      importError('Could not save this track locally. ' + (error.message || ''));
      settings.track = previous; loadedId = '';
    } finally { saveButton.disabled = false; $('backing-delete').disabled = false; buttonState(); if (loadedId === '') void loadSelected(true); }
  });
  $('backing-delete').addEventListener('click', async () => {
    const track = imported.find(t => t.id === settings.track);
    if (!track) return;
    // Inline two-step confirmation avoids blocking the browser or the player.
    const deleteButton = $('backing-delete');
    if (deleteButton.dataset.confirm !== track.id) {
      deleteButton.dataset.confirm = track.id;
      deleteButton.textContent = 'Confirm delete';
      setTimeout(() => { deleteButton.dataset.confirm = ''; deleteButton.textContent = 'Delete track'; }, 5000);
      return;
    }
    try {
      await requestDB('readwrite', 'delete', track.id);
      imported = imported.filter(t => t.id !== track.id);
      settings.track = imported[0]?.id || BUILTIN_TRACKS[0]?.id || '';
      deleteButton.dataset.confirm = ''; deleteButton.textContent = 'Delete track';
      saveSettings(); renderTracks(); void loadSelected(true);
    } catch { report('Could not delete the track.', true); }
  });
  function prepareTempo(bpm) {
    clearTimeout(prepareTimer);
    prepareTimer = setTimeout(() => { if (settings.enabled || dialog.open) controller.prepare(Number(bpm)); }, 200);
  }
  window.addEventListener('pagehide', () => controller.stop());
  return { controller, dialog, volumeDialog, prepareTempo };
}

export function installGrooveBacking(writer) {
  const utils = writer.myGrooveUtils;
  const volumeButton = createVolumeButton('grooveVolume');
  document.getElementById('tempoAndProgress' + utils.grooveUtilsUniqueIndex)?.before(volumeButton);
  const { controller, prepareTempo } = installBackingTracks({
    volumeButton,
    button: document.getElementById('grooveMusic'), getTempo: () => utils.getTempo(), scope: 'groove',
    pausePractice: () => { if (utils.isPlaying()) utils.pauseMIDI_playback(); },
    onLoopChanged: () => { clock.begin(true); controller.stop(); }
  });
  const clock = new GrooveBackingClock();
  clock.begin();
  utils.backingBegin = fresh => { clock.begin(fresh); if (fresh) controller.stop(); };
  globalThis.MIDI.Player.onBackingBatch = batch => {
    try {
      const beat = clock.batch({ ...batch, countIn: !!utils.practiceCountIn });
      if (beat === null) controller.stop();
      else controller.sync(batch.ctx, batch.when, beat, batch.bpm);
    } catch (error) { controller.report('Backing track error: ' + error.message, true); }
  };
  for (const name of ['pauseEvent', 'stopEvent']) {
    const previous = utils.midiEventCallbacks[name];
    utils.midiEventCallbacks[name] = function (...args) { controller.stop(); return previous.apply(this, args); };
  }
  const oldTempoChange = utils.tempoChangeCallback;
  utils.tempoChangeCallback = bpm => {
    oldTempoChange?.(bpm);
    prepareTempo(bpm);
  };
}
