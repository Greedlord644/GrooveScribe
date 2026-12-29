import { BackingAudio, BUILTIN_TRACKS, GrooveBackingClock, loopLength } from './backing_audio.js?v=1';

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
  const vol = (key, fallback) => Number.isFinite(saved.volumes?.[key]) ? Math.max(0, Math.min(1, saved.volumes[key])) : fallback;
  return { enabled: saved.enabled === true, track: String(saved.track || BUILTIN_TRACKS[0].id), volumes: {
    music: vol('music', .55), drums: vol('drums', 1), click: vol('click', 1)
  }};
}

export function installBackingTracks({ button, getTempo, scope = 'groove' }) {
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
    <div class="backing-mixer">
      <label>Music <input type="range" min="0" max="100" step="1" data-channel="music"><output></output></label>
      <label>Drums <input type="range" min="0" max="100" step="1" data-channel="drums"><output></output></label>
      <label>Metronome <input type="range" min="0" max="100" step="1" data-channel="click"><output></output></label>
    </div>
    <p class="backing-help">4/4 loops follow the practice tempo. Music starts after count-in, and stops with playback.</p>
    <div class="backing-actions"><button type="button" id="backing-import-toggle">Import audio</button><button type="button" id="backing-delete" hidden>Delete track</button><button type="button" class="backing-done">Done</button></div>
    <form class="backing-import" id="backing-import" hidden>
      <h3>My Backing Tracks</h3>
      <label>Audio file <input id="backing-file" type="file" accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a" required></label>
      <label>Name <input id="backing-name" type="text" maxlength="80" required></label>
      <div class="backing-import-grid">
        <label>Original BPM <input id="backing-bpm" type="number" min="20" max="300" step="0.01" value="145" required></label>
        <label>Loop length (bars) <input id="backing-bars" type="number" min="1" max="64" step="1" value="16" required></label>
        <label>First beat (seconds) <input id="backing-start" type="number" min="0" step="0.001" value="0" required></label>
      </div>
      <p class="backing-help" id="backing-import-length"></p>
      <p class="backing-help">Use your own audio or files you are authorized to use. Stored only in this browser.</p>
      <p id="backing-import-error" class="backing-status" data-error="true" role="status"></p><button type="submit" id="backing-save">Save track</button>
    </form>`;
  document.body.append(dialog);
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
  }
  function renderTracks() {
    tracks = [...BUILTIN_TRACKS, ...imported];
    if (!tracks.some(t => t.id === settings.track)) settings.track = BUILTIN_TRACKS[0].id;
    selector.replaceChildren();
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
    return task.then(ok => {
      if (loading === task) { loading = null; if (ok) controller.prepare(getTempo()); }
      return ok;
    });
  }
  function updateEnabled(on) {
    settings.enabled = on;
    controller.setEnabled(on);
    buttonState(); saveSettings();
    if (on && (!controller.buffer || loadedId !== settings.track) && !loading) void loadSelected();
  }
  controller.enabled = settings.enabled;
  renderTracks();
  const recovered = requestDB('readonly', 'getAll').then(items => {
    imported = items; renderTracks();
    if (settings.enabled && !loading) return loadSelected();
  }).catch(() => {
    renderTracks();
    if (settings.enabled && !loading) return loadSelected();
  });
  // Keep the saved local track id until IndexedDB has been read.
  const stored = preferences(key).track;
  if (stored.startsWith('local-')) settings.track = stored;
  
  button.addEventListener('click', () => {
    dialog.showModal();
    if (!controller.buffer && !loading) void recovered.then(() => loadSelected());
  });
  for (const b of dialog.querySelectorAll('.backing-close,.backing-done')) b.addEventListener('click', () => dialog.close());
  // Avoid the existing document-level Space shortcut while adjusting controls.
  dialog.addEventListener('keydown', e => { if (e.code === 'Space' || e.key === ' ') e.stopPropagation(); });
  enabled.addEventListener('change', () => updateEnabled(enabled.checked));
  selector.addEventListener('change', () => {
    settings.track = selector.value;
    saveSettings(); buttonState(); void loadSelected(true);
  });
  for (const input of dialog.querySelectorAll('[data-channel]')) {
    const channel = input.dataset.channel;
    const output = input.nextElementSibling;
    input.value = String(Math.round(settings.volumes[channel] * 100));
    output.textContent = input.value + '%';
    input.setAttribute('aria-label', channel + ' volume');
    input.addEventListener('input', () => {
      controller.setVolume(channel, Number(input.value) / 100);
      output.textContent = input.value + '%';
      saveSettings();
    });
  }
  const form = $('backing-import'), fileInput = $('backing-file'), nameInput = $('backing-name');
  $('backing-import-toggle').addEventListener('click', () => { form.hidden = !form.hidden; });
  fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) nameInput.value = fileInput.files[0].name.replace(/\.[^.]+$/, '').slice(0, 80);
  });
  function showLength() {
    const bpm = Number($('backing-bpm').value), bars = Number($('backing-bars').value);
    $('backing-import-length').textContent = bpm > 0 && bars > 0
      ? 'Loop duration: ' + loopLength(bars, bpm).toFixed(2) + ' seconds.' : '';
  }
  form.addEventListener('input', showLength);
  showLength();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const file = fileInput.files[0];
    const bpm = Number($('backing-bpm').value), bars = Number($('backing-bars').value), start = Number($('backing-start').value);
    if (!file || !nameInput.value.trim() || !(bpm >= 20 && bpm <= 300) || !(bars >= 1 && bars <= 64 && Number.isInteger(bars)) || !(start >= 0)) return;
    importError('');
    if (file.size > 75 * 1024 * 1024 || loopLength(bars, bpm) > 180) {
      importError('Choose a file under 75 MB and a loop of at most 3 minutes.'); return;
    }
    const saveButton = $('backing-save');
    saveButton.disabled = true;
    const track = { id: 'local-' + crypto.randomUUID(), name: nameInput.value.trim(), file, bpm, bars, start };
    const previous = settings.track;
    try {
      if (!(await controller.load(track))) { importError(status.textContent); loadedId = ''; return; }
      await requestDB('readwrite', 'put', track);
      imported.push(track); settings.track = track.id; loadedId = track.id;
      saveSettings(); renderTracks(); form.reset(); form.hidden = true; showLength();
      controller.prepare(getTempo());
      report('Saved in My Backing Tracks.');
    } catch (error) {
      importError('Could not save this track locally. ' + (error.message || ''));
      settings.track = previous; loadedId = '';
    } finally { saveButton.disabled = false; if (loadedId === '') void loadSelected(true); }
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
      settings.track = BUILTIN_TRACKS[0].id;
      deleteButton.dataset.confirm = ''; deleteButton.textContent = 'Delete track';
      saveSettings(); renderTracks(); void loadSelected(true);
    } catch { report('Could not delete the track.', true); }
  });
  function prepareTempo(bpm) {
    clearTimeout(prepareTimer);
    prepareTimer = setTimeout(() => { if (settings.enabled || dialog.open) controller.prepare(Number(bpm)); }, 200);
  }
  window.addEventListener('pagehide', () => controller.stop());
  return { controller, dialog, prepareTempo };
}

export function installGrooveBacking(writer) {
  const utils = writer.myGrooveUtils;
  const { controller, prepareTempo } = installBackingTracks({
    button: document.getElementById('grooveMusic'), getTempo: () => utils.getTempo(), scope: 'groove'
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
