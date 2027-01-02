import { ACCENTS_SIXTEENTHS_SCOPE } from './akcenty_data.js?v=3';
import { normalizeGrooveVolume, effectiveGrooveVolumes, createGrooveVolume, changeGrooveVolume, grooveMixerTarget, sameGrooveMixerTarget } from './groove_volume.js?v=2';
import { createTrackPicker, normalizeSongFilters } from './backing_track_picker.js?v=7';
import {LADDER_ACHIEVEMENT_SCOPE, createLadderSongAchievements, createLadderToast, ladderBackingSample, waitForNearLadderClear} from './ladder_achievements.js?v=1';
import { detectFileTempo,tempoDetectionMessage } from './backing_tempo_client.js?v=2';
import { applySelectedTrackTempo } from './practice_tempo.js?v=1';
import { BackingAudio, BUILTIN_TRACKS, GrooveBackingClock, clampVolume, MAX_MUSIC_GAIN, MAX_GHOST_GAIN } from './backing_audio.js?v=17';
import { createLoopEditor } from './backing_loop_editor.js?v=17';
import { describeRange, durationLabel, migrateRange, beatLabel } from './backing_range.js?v=11';
import { readBackingLinks, linkBacking, removeBackingLinks, updateBackingLinkNames } from './backing_links.js?v=1';

import { addToGroup, removeFromGroup } from './personal_groove_data.js?v=2';

const GROUPS_KEY='groovescribe.backingTrackGroups.v1';
const NEW_IMPORT_GROUP='__new__';
// Each fresh import defaults to Random; preserve explicit choices in the same draft.
export function importGroupSelection(groups,selected,touched=false) {
  if(touched&&(selected===''||selected===NEW_IMPORT_GROUP||groups.some(g=>g.id===selected)))return selected;
  return groups.find(g=>g.name.trim().toLocaleLowerCase()==='random')?.id||'';
}
// Resolve the choice before decoding, but only persist membership after a successful track save.
export function resolveImportGroup(groups, selected, newName='') {
  if(!selected)return null;
  if(selected!==NEW_IMPORT_GROUP){
    if(!groups.some(g=>g.id===selected))throw Error('Choose an existing group.');
    return {id:selected};
  }
  const name=newName.trim().slice(0,100);
  if(!name)throw Error('Enter a group name.');
  if(groups.some(g=>g.name.toLocaleLowerCase()===name.toLocaleLowerCase()))throw Error('That group name already exists. Choose it from the list.');
  return {name};
}
export function assignImportedTrackGroup(groups, choice, trackId, newId) {
  if(!choice)return groups;
  if(choice.id){
    if(!groups.some(g=>g.id===choice.id))throw Error('The selected group no longer exists.');
    return addToGroup(groups,choice.id,trackId);
  }
  const existing=groups.find(g=>g.name.toLocaleLowerCase()===choice.name.toLocaleLowerCase());
  return existing?addToGroup(groups,existing.id,trackId):[...groups,{id:newId,name:choice.name,members:[trackId]}];
}
export function normalizeTrackGroups(raw) {
  return (Array.isArray(raw)?raw:[]).filter(g=>g&&typeof g.id==='string'&&typeof g.name==='string'&&Array.isArray(g.members)).map(g=>({...g,members:[...new Set(g.members.filter(id=>typeof id==='string'))]}));
}
function readGroups(){try{return normalizeTrackGroups(JSON.parse(localStorage.getItem(GROUPS_KEY)||'[]'));}catch{return [];}}
function tracksByDescendingBpm(tracks) {
  const bpm=track=>Number.isFinite(Number(track.bpm))?Number(track.bpm):-Infinity;
  return [...tracks].sort((a,b)=>bpm(a)===bpm(b)?0:bpm(b)-bpm(a));
}
export function trackGroupsForPicker(groups, tracks) {
  const grouped=new Set(groups.flatMap(g=>g.members));
  const byId=new Map(tracks.map(t=>[t.id,t]));
  const result=groups.map(g=>[g.name,tracksByDescendingBpm(g.members.map(id=>byId.get(id)).filter(Boolean))]).filter(([,members])=>members.length);
  const ungrouped=tracksByDescendingBpm(tracks.filter(t=>!grouped.has(t.id)));
  if(ungrouped.length)result.push([groups.length?'Ungrouped tracks':'My Backing Tracks',ungrouped]);
  return result;
}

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

export function normalizePreferences(saved = {}, scope = 'groove') {
  const vol = (key, fallback) => Number.isFinite(saved.volumes?.[key]) ? clampVolume(key, saved.volumes[key]) : fallback;
  const track = String(saved.track || '');
  const musicVolumes = Object.create(null);
  for (const [id, value] of Object.entries(saved.musicVolumes || {})) {
    if (Number.isFinite(value)) musicVolumes[id] = clampVolume('music', value);
  }
  // Existing browsers had one music level per practice view. Migrate it
  // only to the track selected at the time, without changing others.
  if (!saved.musicVolumes && track) musicVolumes[track] = vol('music', 1);
  return { enabled: saved.enabled === true, track, musicVolumes, volumes: {
    music: musicVolumes[track] ?? 1, drums: vol('drums', 1), click: vol('click', 1),
    ...(scope === 'akcenty' ? {snareAccent: vol('snareAccent', 1), snareGhost: vol('snareGhost', 1)} : {})
  }};
}
function preferences(key, scope) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { }
  return normalizePreferences(saved, scope);
}
export function selectedMusicVolume(settings) {
  return settings.musicVolumes[settings.track] ?? 1;
}
export function rememberMusicVolume(settings, value) {
  if (settings.track) settings.musicVolumes[settings.track] = clampVolume('music', value);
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
export function installBackingTracks({ button, volumeButton, getTempo, setPracticeTempo = () => {}, scope = 'groove', songFilterScope = scope, pausePractice = () => {}, onLoopChanged = () => {}, getTrackAchievement = () => null, onTracksRecovered = () => {}, onMusicChanged = () => {}, onTrackSelected = () => {}, grooveVolumeStore = null }) {
  const key = 'groovescribe.backingSettings.v1.' + scope;
  const settings = preferences(key, scope);
  const isAkcenty = scope === 'akcenty';
  const localVolumeControl = grooveVolumeStore ? `<div class="groove-volume-scope">
    <label class="backing-enable"><input type="checkbox" data-groove-volume> Save volume for this groove only</label>
    <p class="backing-help" data-groove-volume-status></p>
  </div>` : '';
  const grooveOverride = () => normalizeGrooveVolume(grooveVolumeStore?.get()?.volume);
  const rhythmMixer = mixerRow('drums', isAkcenty ? 'Drums (master)' : 'Drums') +
    (isAkcenty ? mixerRow('snareAccent', 'Snare Accent') + mixerRow('snareGhost', 'Ghost Notes', MAX_GHOST_GAIN * 100) : '') +
    mixerRow('click', 'Metronome');
  const dialog = document.createElement('dialog');
  dialog.className = 'backing-dialog';
  dialog.setAttribute('aria-labelledby', 'backing-title');
  dialog.innerHTML = `
    <div class="backing-heading"><h2 id="backing-title">Backing Tracks</h2><button type="button" class="backing-close" aria-label="Close">✕</button></div>
    <label class="backing-enable"><input type="checkbox" id="backing-enable"> Enable music during practice</label>
    <div class="backing-field">
      <span id="backing-track-label">Track</span>
      <div class="backing-picker" id="backing-picker">
        <button type="button" class="backing-picker-trigger" id="backing-track" aria-labelledby="backing-track-label backing-track-value" aria-expanded="false" aria-controls="backing-track-options" disabled>
          <span id="backing-track-value">Loading tracks…</span><span class="backing-picker-arrow" aria-hidden="true"></span>
        </button>
        <div class="backing-picker-panel" id="backing-track-options" role="group" aria-labelledby="backing-track-label" hidden></div>
      </div>
    </div>
    <div class="backing-actions backing-track-actions">
      <button type="button" id="backing-import-toggle">Import audio</button>
      <button type="button" id="backing-rename" hidden>Rename</button>
      <button type="button" id="backing-groups-toggle" aria-expanded="false">Groups</button>
      <button type="button" id="backing-delete" hidden>Delete track</button>
    </div>
    <section id="backing-groups" class="backing-groups" hidden>
      <div class="backing-group-heading"><strong id="backing-groups-title">Track groups</strong><button type="button" id="backing-new-group">+ New Group</button></div>
      <div id="backing-group-list"></div>
    </section>
    <form class="backing-import" id="backing-import" hidden>
      <h3>My Backing Tracks</h3>
      <label>Audio file <input id="backing-file" type="file" accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a" required></label>
      <label>Name <input id="backing-name" type="text" maxlength="80" required></label>
      <div class="backing-tempo-row">
        <label>Original BPM <input id="backing-bpm" type="number" min="20" max="300" step="0.01" placeholder="Auto-detect" required></label>
        <button type="button" id="backing-detect-bpm" disabled>Detect BPM</button>
      </div>
      <p class="backing-tempo-status" id="backing-tempo-status" role="status"></p>
      <label>Group <select id="backing-import-group"><option value="">No group</option><option value="__new__">+ New group</option></select></label>
      <label id="backing-import-new-group-row" hidden>New group name <input id="backing-import-new-group" type="text" maxlength="100"></label>
      <p class="backing-help">Use your own audio or files you are authorized to use. Stored only in this browser.</p>
      <p id="backing-import-error" class="backing-status" data-error="true" role="status"></p><div class="backing-actions"><button type="submit" id="backing-edit-import">Edit before saving</button><button type="submit" id="backing-save">Save track</button></div>
    </form>
    <p class="backing-status" role="status" id="backing-status"></p>
    <p class="backing-help backing-resume-info" id="backing-resume-info" hidden></p>
    <details class="backing-more-options" id="backing-more-options">
      <summary>More options</summary>
      <div class="backing-loop-row" id="backing-loop-row" hidden>
        <span id="backing-loop-summary"></span><button type="button" id="backing-edit-loop" disabled>Edit loop</button>
      </div>
      <div class="backing-preset-row" id="backing-preset-row" hidden>
        <label>Saved loops <select id="backing-presets" aria-label="Saved loops"></select></label>
        <button type="button" id="backing-delete-preset" disabled title="Delete selected saved loop">Delete loop</button>
      </div>
      ${localVolumeControl}
      <div class="backing-mixer">
        ${mixerRow('music', 'Music', MAX_MUSIC_GAIN * 100)}
        ${rhythmMixer}
        <button type="button" class="backing-reset-all">Reset volumes</button>
      </div>
      <p class="backing-help">Selecting a track sets its original BPM. You can change the practice tempo afterwards. Music starts after count-in, and stops with playback.</p>
    </details>

    <div class="backing-actions backing-bottom-actions"><button type="button" class="backing-done">Done</button></div>`;
  const volumeDialog = document.createElement('dialog');
  volumeDialog.className = 'backing-dialog volume-dialog';
  volumeDialog.setAttribute('aria-labelledby', 'volume-title');
  volumeDialog.innerHTML = `
    <div class="backing-heading"><h2 id="volume-title">Volume</h2><button type="button" class="backing-close" aria-label="Close">✕</button></div>
    ${localVolumeControl}
    <div class="backing-mixer">${rhythmMixer}<button type="button" class="backing-reset-all">Reset volumes</button></div>
    <div class="backing-actions"><button type="button" class="backing-done">Done</button></div>`;
  document.body.append(dialog, volumeDialog);
  const $ = id => dialog.querySelector('#' + id);
  const status = $('backing-status'), enabled = $('backing-enable');
  const filterKey = 'groovescribe.songFilters.v1.' + songFilterScope;
  let songFilters = null;
  if (['stick','akcenty',ACCENTS_SIXTEENTHS_SCOPE,LADDER_ACHIEVEMENT_SCOPE].includes(songFilterScope)) {
    try { songFilters = normalizeSongFilters(JSON.parse(localStorage.getItem(filterKey) || '{}')); }
    catch { songFilters = normalizeSongFilters(null); }
  }
  const picker = createTrackPicker({root:$('backing-picker'),trigger:$('backing-track'),panel:$('backing-track-options'),label:$('backing-track-value'),
    onSelect:chooseTrack,getAchievement:getTrackAchievement,songFilters,
    filterKeys:songFilterScope === LADDER_ACHIEVEMENT_SCOPE ? ['hideCompleted'] : null,
    onFiltersChanged: filters => { try { localStorage.setItem(filterKey,JSON.stringify(filters)); } catch { } } });
  const controller = new BackingAudio({
    context: () => globalThis.MIDI?.Player?.ctx,
    status: (text, error = false) => { status.textContent = text; status.dataset.error = String(error); },
    onResumePosition: position => {
      const info=$('backing-resume-info');
      info.hidden=!position;
      info.textContent=position ? 'Last pause: '+beatLabel(position.fromBeat)+' · Resume from: '+beatLabel(position.toBeat) : '';
    },
    volumes: effectiveGrooveVolumes(settings, grooveOverride())
  });
  const report = controller.report;
  const importError = message => { $('backing-import-error').textContent = message; };
  let imported = [];
  let groups=readGroups();
  let tracks = [...BUILTIN_TRACKS];
  let loading = null;
  let loadedId = '';
  let prepareTimer = null;
  let recoveredTracks = false;
  let importDraft=null, pendingImportGroup=null, importing=false, applying=false, importDetector=null;
  let mixerReady=false, importGroupTouched=false;
  function applyTrackVolume(){
    if (mixerReady) {
      // Changing tracks also invalidates unfinished edits for the old track.
      applyEffectiveVolumes();
    } else {
      settings.volumes.music = selectedMusicVolume(settings);
      controller.setVolume('music', effectiveGrooveVolumes(settings, grooveOverride()).music);
    }
  }
  async function commitTrack(next,source,grooveId=''){
    if(applying)throw Error('Wait for the current loop update to finish.');
    applying=true;buttonState();
    try{
      const prepared=controller.prepareRange(next,controller.context(),source);
      next.beats=prepared.beats;next.bars=prepared.bars;
      await requestDB('readwrite','put',next);
      controller.configureRange(next,controller.context(),prepared);
      const existing=imported.some(t=>t.id===next.id);
      imported=existing?imported.map(t=>t.id===next.id?next:t):[...imported,next];
      settings.track=next.id;loadedId=next.id;renderTracks();saveSettings();
      onLoopChanged();controller.prepare(getTempo());
      try{
        updateBackingLinkNames(next,next.presets||[]);
        const preset=(next.presets||[]).find(p=>p.id===next.activeLoopId);
        if(grooveId&&preset)linkBacking(grooveId,next,preset);
      }catch{report('Loop saved, but groove links could not be saved.',true);}
    }finally{applying=false;buttonState();}
  }
  function updateImportButtons(){
    const busy=importing||!!importDetector;
    $('backing-save').disabled=busy;$('backing-edit-import').disabled=busy;
    $('backing-detect-bpm').disabled=busy||!$('backing-file').files?.length;
    $('backing-file').disabled=importing;$('backing-bpm').disabled=importing;
  }
  function stopImportDetection(){
    if(importDetector){importDetector.abort();importDetector=null;}
    updateImportButtons();
  }
  function importBusy(on){
    importing=on;
    updateImportButtons();
    $('backing-delete').disabled=on;
    buttonState();
  }
  function finishImport(){
    let groupError=false;
    if(pendingImportGroup){
      try{
        const next=assignImportedTrackGroup(readGroups(),pendingImportGroup,controller.track.id,crypto.randomUUID());
        groupError=!saveGroups(next);
      }catch{groupError=true;}
    }
    importDraft=null;pendingImportGroup=null;stopImportDetection();form.reset();importGroupTouched=false;form.hidden=true;$('backing-tempo-status').textContent='';renderImportGroups();importBusy(false);
    updateEnabled(true);
    applySelectedTrackTempo(controller.track,setPracticeTempo);
    report(groupError?'Track saved, but could not add it to the group. Use Groups to add it.':'Saved in My Backing Tracks.',groupError);
  }
  function cancelImport(){
    importDraft=null;pendingImportGroup=null;loadedId='';controller.clearTrack();
    importBusy(false); applyTrackVolume();
    if(settings.track)void loadSelected(true);
    else report('No backing tracks. Import an audio file to get started.');
  }
  const editor=createLoopEditor({controller,onSave:async(next,source,grooveId)=>{
    const changedTempo=next.bpm!==controller.track?.bpm;
    await commitTrack(next,source,grooveId);
    if(importDraft)finishImport();
    else if(changedTempo){applySelectedTrackTempo(next,setPracticeTempo);controller.prepare(getTempo());}
  },onClose:saved=>{if(importDraft&&!saved)cancelImport();}});
  function updateLoopInfo() {
    const row=$('backing-loop-row'),edit=$('backing-edit-loop'),presetRow=$('backing-preset-row'),picker=$('backing-presets');
    const chosen=imported.some(t=>t.id===settings.track);
    row.hidden=!chosen;presetRow.hidden=!chosen;
    const ready=!importing&&!applying&&chosen&&loadedId===settings.track&&controller.track?.id===settings.track&&!!controller.source&&!!controller.selection;
    edit.disabled=!ready;picker.disabled=!ready;
    const track=ready?controller.track:null;
    const whole=ready&&controller.selection.start===0&&controller.selection.end===controller.totalBeats;
    $('backing-loop-summary').textContent=ready?(whole?'Whole track · '+durationLabel(controller.totalBeats):describeRange(controller.selection)):'Loading track…';
    picker.replaceChildren(new Option('Whole track','__whole__'));
    if(ready){
      const presets=track.presets||[];
      if(!whole&&!track.activeLoopId)picker.add(new Option('Current selection','__current__'));
      for(const p of presets)picker.add(new Option(p.name+' · '+describeRange(p.range),p.id));
      picker.value=track.activeLoopId&&presets.some(p=>p.id===track.activeLoopId)?track.activeLoopId:whole?'__whole__':'__current__';
    }
    $('backing-delete-preset').disabled=!ready||!track.activeLoopId;
  }
  $('backing-edit-loop').addEventListener('click',()=>{
    pausePractice();if(!editor.open())report('Wait for the audio file to finish loading.',true);
  });
  async function choosePreset(value){
    const track=controller.track;
    if(!track||!controller.source||importing||value==='__current__')return;
    const preset=(track.presets||[]).find(p=>p.id===value);
    if(value!=='__whole__'&&!preset)return;
    pausePractice();
    const next={...track,rangeVersion:2,activeLoopId:preset?.id||null,loopRange:preset?{...preset.range}:null};
    await commitTrack(next,controller.source);
  }
  $('backing-presets').addEventListener('change',()=>{void choosePreset($('backing-presets').value).catch(e=>{report(e.message,true);updateLoopInfo();});});
  $('backing-delete-preset').addEventListener('click',async()=>{
    const track=controller.track,preset=(track?.presets||[]).find(p=>p.id===track.activeLoopId);
    if(!preset||!window.confirm('Delete saved loop "'+preset.name+'"? Audio will not be deleted.'))return;
    try{
      pausePractice();await commitTrack({...track,activeLoopId:null,loopRange:null,presets:track.presets.filter(p=>p.id!==preset.id)},controller.source);
      report('Saved loop deleted. Whole track selected.');
    }catch(e){report(e.message,true);}
  });
  // Preserve the original MIDI soundfont rendering; the two existing output
  // branches are routed through independent unity-gain buses.
  if (globalThis.MIDI?.WebAudio) {
    globalThis.MIDI.WebAudio.practiceDestinationForNote = (note, ctx) => controller.destinationFor(note, ctx);
  }
  // Only an explicit global mixer edit may change the persisted global
  // channels. Track selection, imports, opening dialogs and individual
  // settings must preserve them, even if another tab changed them.
  function refreshGlobalMixer() {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        const latest = normalizePreferences(JSON.parse(raw) || {}, scope);
        settings.volumes = {...latest.volumes};
        settings.musicVolumes = Object.assign(Object.create(null), latest.musicVolumes);
      }
    } catch { /* Retain the last known global settings if storage is unavailable. */ }
    settings.volumes.music = selectedMusicVolume(settings);
  }
  function saveSettings(edit = null) {
    refreshGlobalMixer();
    if (edit?.channel) {
      settings.volumes[edit.channel] = edit.level;
      if (edit.channel === 'music') rememberMusicVolume(settings, edit.level);
    } else if (edit?.removedTrack) {
      delete settings.musicVolumes[edit.removedTrack];
    }
    settings.volumes.music = selectedMusicVolume(settings);
    try { localStorage.setItem(key, JSON.stringify(settings)); } catch { }
  }
  let musicIdentity = null, selectedIdentity = null;
  function buttonState() {
    if (settings.track !== selectedIdentity) { selectedIdentity = settings.track; onTrackSelected(selectedIdentity); }
    const nextIdentity = settings.enabled ? settings.track : null;
    if (nextIdentity !== musicIdentity) { musicIdentity = nextIdentity; onMusicChanged(nextIdentity); }
    button.textContent = settings.enabled ? 'Music · ON' : 'Music';
    button.setAttribute('aria-pressed', String(settings.enabled));
    button.classList.toggle('practice-active', settings.enabled);
    enabled.checked = settings.enabled;
    const chosen=imported.some(t=>t.id===settings.track);
    $('backing-delete').hidden = $('backing-rename').hidden = !chosen;
    $('backing-rename').disabled=importing||applying||!!loading;
    $('backing-groups-toggle').disabled=importing||applying;
    $('backing-new-group').disabled=importing||applying;
    $('backing-import-toggle').disabled=importing||applying;
    enabled.disabled = importing || applying || !tracks.length;
    picker.setDisabled(importing || applying || !tracks.length);
    picker.updateSelection(settings.track);
    $('backing-delete').disabled=importing||applying||!!loading;
    updateLoopInfo();renderGroups();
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
    picker.render([['Built-in tracks',tracksByDescendingBpm(BUILTIN_TRACKS)],...trackGroupsForPicker(groups,imported)],settings.track,recoveredTracks?'No tracks imported':'Loading tracks…');
    applyTrackVolume(); saveSettings();
    buttonState();renderGroups();
  }
  function loadSelected(force = false) {
    const track = tracks.find(t => t.id === settings.track);
    if (!track) return Promise.resolve(false);
    if (!force && loadedId === track.id && controller.buffer) return Promise.resolve(true);
    loadedId = track.id;
    const task = controller.load(track);
    loading = task;
    buttonState();
    return task.then(ok => {
      if (loading === task) { loading = null; if (ok) controller.prepare(getTempo()); buttonState(); }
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
    imported = items.map(migrateRange);
    recoveredTracks = true;
    onTracksRecovered(imported);
    renderTracks();
    if (settings.enabled && !loading) return loadSelected();
  }).catch(() => {
    recoveredTracks = true;
    settings.enabled = false;
    controller.setEnabled(false);
    report('Local tracks could not be read. You can try importing again.', true);
    renderTracks();
  });
  
  if(scope==='groove')window.addEventListener('gs:personal-groove-loaded',event=>{
    const link=readBackingLinks()[event.detail?.id];
    if(!link)return;
    void (async()=>{
      await recovered;
      const track=imported.find(t=>t.id===link.trackId),preset=track?.presets?.find(p=>p.id===link.loopId);
      if(!track||!preset){report('The linked backing loop is no longer available.',true);return;}
      const next={...track,activeLoopId:preset.id,loopRange:{...preset.range},rangeVersion:2};
      settings.track=track.id;settings.enabled=true;saveSettings();controller.setEnabled(true);
      imported=imported.map(t=>t.id===next.id?next:t);
      renderTracks();
      if(loadedId===track.id&&controller.track?.id===track.id&&controller.source&&controller.buffer)await commitTrack(next,controller.source);
      else {
        onLoopChanged();const ok=await loadSelected(true);
        if(ok&&settings.track===next.id){await requestDB('readwrite','put',next);updateLoopInfo();}
      }
    })().catch(e=>report('Could not load linked loop: '+e.message,true));
  });
  button.addEventListener('click', () => {
    groups=readGroups();renderTracks();renderImportGroups();
    // Start every Music dialog visit with the song picker, not the mixer.
    $('backing-more-options').open = false;
    prepareMixerDialog();
    dialog.showModal();
    if ((!controller.buffer || loadedId !== settings.track) && !loading) void recovered.then(() => loadSelected());
  });
  volumeButton?.addEventListener('click', () => {
    prepareMixerDialog();
    volumeDialog.showModal();
  });
  for (const modal of [dialog, volumeDialog]) {
    for (const b of modal.querySelectorAll('.backing-close,.backing-done')) b.addEventListener('click', () => modal.close());
    // Keep global transport and tempo keyboard shortcuts out of dialogs,
    // without preventing native keyboard operation of the sliders.
    modal.addEventListener('keydown', e => e.stopPropagation());
  }
  enabled.addEventListener('change', () => updateEnabled(enabled.checked));
  function chooseTrack(id) {
    const track=tracks.find(t=>t.id===id);
    if(!track)return;
    if (track.id === settings.track) { if (!settings.enabled) updateEnabled(true); return; }
    pausePractice();
    settings.track=track.id;
    settings.enabled=true;
    controller.setEnabled(true);
    applySelectedTrackTempo(track,setPracticeTempo);
    applyTrackVolume(); saveSettings(); buttonState();renderGroups(); void loadSelected(true);
  }
  const mixers = [dialog, volumeDialog];
  const scopeBoxes = mixers.flatMap(modal => [...modal.querySelectorAll('[data-groove-volume]')]);
  const scopeMessages = mixers.flatMap(modal => [...modal.querySelectorAll('[data-groove-volume-status]')]);
  const sliders = mixers.flatMap(modal => [...modal.querySelectorAll('[data-channel]')]);
  const numericFields = mixers.flatMap(modal => [...modal.querySelectorAll('[data-percent]')]);
  const pendingEdits = new WeakMap();
  const currentTarget = () => grooveMixerTarget(settings, grooveVolumeStore?.get());
  let renderedTarget = null;
  function invalidateNumericEdits() {
    for (const field of numericFields) pendingEdits.delete(field);
  }
  function syncScope(error = '') {
    const item = grooveVolumeStore?.get();
    const local = grooveOverride();
    for (const box of scopeBoxes) { box.disabled = !item; box.checked = !!local; }
    for (const message of scopeMessages) message.textContent = error || (!item
      ? 'Global volume. Save or load a groove to use individual settings.'
      : local ? 'Saved for ' + item.name + ' only.' : 'Global volume · applies to grooves without individual settings.');
  }
  function applyEffectiveVolumes() {
    invalidateNumericEdits();
    refreshGlobalMixer();
    renderedTarget = currentTarget();
    const levels = effectiveGrooveVolumes(settings, grooveOverride());
    for (const [channel, level] of Object.entries(levels)) {
      controller.setVolume(channel, level);
      syncVolume(channel);
    }
    syncScope();
  }
  function prepareMixerDialog() {
    grooveVolumeStore?.refresh?.();
    applyEffectiveVolumes();
  }
  // Snapshot the rendered target, not a mutable "currently loaded groove"
  // that may have changed by the time the browser delivers change/blur.
  function targetFor(control) {
    if (!control.closest('dialog')?.open ||
        !sameGrooveMixerTarget(renderedTarget, currentTarget())) return null;
    return renderedTarget;
  }
  for (const box of scopeBoxes) box.addEventListener('change', () => {
    const target = targetFor(box);
    if (!target?.grooveId) { applyEffectiveVolumes(); return; }
    invalidateNumericEdits();
    refreshGlobalMixer();
    const value = box.checked ? createGrooveVolume(settings) : null;
    if (grooveVolumeStore.set(value, target.grooveId)) applyEffectiveVolumes();
    else { applyEffectiveVolumes(); syncScope('Could not save individual volume settings.'); }
  });
  if (grooveVolumeStore) window.addEventListener('gs:personal-groove-selection', applyEffectiveVolumes);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) applyEffectiveVolumes();
  });
  function syncVolume(channel, editing = null) {
    const percent = String(Math.round(controller.volumes[channel] * 100));
    for (const slider of sliders.filter(el => el.dataset.channel === channel)) slider.value = percent;
    for (const field of numericFields.filter(el => el.dataset.percent === channel)) {
      if (field !== editing) {
        pendingEdits.delete(field);
        field.value = percent;
      }
    }
    if (volumeButton) {
      const muted = controller.volumes.click === 0 && (controller.volumes.drums === 0 ||
        (isAkcenty && controller.volumes.snareAccent === 0 && controller.volumes.snareGhost === 0));
      volumeButton.classList.toggle('volume-muted', muted);
      volumeButton.title = 'Volume · Drums ' + Math.round(controller.volumes.drums * 100) + '% · Metronome ' + Math.round(controller.volumes.click * 100) + '%' +
        (isAkcenty ? ' · Snare Accent ' + Math.round(controller.volumes.snareAccent * 100) + '% · Ghost Notes ' + Math.round(controller.volumes.snareGhost * 100) + '%' : '');
    }
  }
  function applyPercent(channel, value, target, editing = null) {
    if (!sameGrooveMixerTarget(target, currentTarget())) return false;
    const level = clampVolume(channel, Math.round(value) / 100);
    if (target.individual) {
      const local = grooveOverride();
      if (!local || !grooveVolumeStore.set(changeGrooveVolume(local, channel, level, target.track), target.grooveId)) {
        applyEffectiveVolumes();
        syncScope('Could not save individual volume settings.');
        return false;
      }
    } else {
      // The global branch is reachable only from an explicit edit that
      // started and finished with the same global scope. Never from a blur
      // of an old local value or a programmatic refresh.
      saveSettings({channel, level});
    }
    controller.setVolume(channel, level);
    syncVolume(channel, editing);
    return true;
  }
  for (const input of sliders) {
    input.addEventListener('input', () => applyPercent(input.dataset.channel, Number(input.value), targetFor(input)));
  }
  for (const field of numericFields) {
    const channel = field.dataset.percent;
    field.addEventListener('input', () => {
      const target = targetFor(field);
      if (!target) { syncVolume(channel); return; }
      // Valid edits are committed immediately. Only an actually edited
      // invalid number is carried to blur/Enter for clamping. A clean field,
      // or a field redrawn by a scope switch, must not write on blur.
      pendingEdits.delete(field);
      if (field.value !== '' && field.validity.valid) {
        applyPercent(channel, Number(field.value), target, field);
      } else {
        pendingEdits.set(field, {target, value: field.valueAsNumber});
      }
    });
    function commit() {
      const edit = pendingEdits.get(field);
      pendingEdits.delete(field);
      if (edit && Number.isFinite(edit.value) &&
          sameGrooveMixerTarget(edit.target, targetFor(field))) {
        applyPercent(channel, edit.value, edit.target);
      } else syncVolume(channel);
    }
    field.addEventListener('change', commit);
    field.addEventListener('blur', commit);
    field.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); field.blur(); }
    });
  }
  for (const modal of mixers) {
    modal.addEventListener('close', () => {
      // No pending edit may survive a closed dialog.
      if (!modal.open) for (const field of modal.querySelectorAll('[data-percent]')) pendingEdits.delete(field);
    });
    for (const reset of modal.querySelectorAll('[data-reset-channel]')) {
      reset.addEventListener('click', () => applyPercent(reset.dataset.resetChannel, 100, targetFor(reset)));
    }
    const resetAll = modal.querySelector('.backing-reset-all');
    resetAll.addEventListener('click', () => {
      const target = targetFor(resetAll);
      for (const input of modal.querySelectorAll('[data-channel]')) applyPercent(input.dataset.channel, 100, target);
    });
  }
  mixerReady=true;
  applyEffectiveVolumes();
  const form = $('backing-import'), fileInput = $('backing-file'), nameInput = $('backing-name');
  function syncImportGroupName(){
    const isNew=$('backing-import-group').value===NEW_IMPORT_GROUP;
    $('backing-import-new-group-row').hidden=!isNew;
    $('backing-import-new-group').required=isNew;
  }
  function renderImportGroups(){
    const picker=$('backing-import-group'),selected=picker.value;
    picker.replaceChildren(new Option('No group',''));
    for(const group of groups)picker.add(new Option(group.name,group.id));
    picker.add(new Option('+ New group',NEW_IMPORT_GROUP));
    picker.value=importGroupSelection(groups,selected,importGroupTouched);
    syncImportGroupName();
  }
  $('backing-import-group').addEventListener('change',()=>{importGroupTouched=true;syncImportGroupName();});
  $('backing-import-toggle').addEventListener('click', () => {
    form.hidden = !form.hidden;
    if(!form.hidden)renderImportGroups();
  });
  const importBpm=$('backing-bpm'),tempoStatus=$('backing-tempo-status');
  async function detectImportBpm(){
    if(importing)return;
    const file=fileInput.files[0];
    stopImportDetection();
    if(!file)return;
    if(file.size>100*1024*1024){tempoStatus.textContent='Choose a file under 100 MB.';return;}
    const task=new AbortController();importDetector=task;updateImportButtons();
    tempoStatus.textContent='Detecting BPM…';
    try{
      const result=await detectFileTempo(file,task.signal);
      if(importDetector!==task||fileInput.files[0]!==file)return;
      if(Number.isFinite(result.bpm))importBpm.value=String(result.bpm);
      tempoStatus.textContent=tempoDetectionMessage(result);
    }catch(error){
      if(importDetector===task)tempoStatus.textContent='Could not detect BPM. Enter BPM manually.';
    }finally{
      if(importDetector===task){importDetector=null;updateImportButtons();}
    }
  }
  fileInput.addEventListener('change', () => {
    stopImportDetection();
    importBpm.value='';tempoStatus.textContent='';importError('');
    if(fileInput.files[0]){
      nameInput.value=fileInput.files[0].name.replace(/\.[^.]+$/, '').slice(0,80);
      void detectImportBpm();
    }
  });
  importBpm.addEventListener('input',()=>{
    stopImportDetection();tempoStatus.textContent='';
  });
  $('backing-detect-bpm').addEventListener('click',()=>void detectImportBpm());
  window.addEventListener('pagehide',stopImportDetection);
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    if(importing||importDetector)return;
    const file=fileInput.files[0],bpm=Number($('backing-bpm').value);
    if(!file||!nameInput.value.trim()||!(bpm>=20&&bpm<=300))return;
    importError('');
    if(file.size>100*1024*1024){importError('Choose a file under 100 MB.');return;}
    try{
      pendingImportGroup=resolveImportGroup(groups,$('backing-import-group').value,$('backing-import-new-group').value);
    }catch(error){importError(error.message);return;}
    const editFirst=e.submitter?.id==='backing-edit-import';
    pausePractice();importBusy(true);loadedId='';
    const track={id:'local-'+crypto.randomUUID(),name:nameInput.value.trim(),file,bpm,
      bars:null,start:null,autoLoop:true,rangeVersion:2,loopRange:null,presets:[],cuts:[]};
    try{
      controller.setVolume('music',1);
      if(!(await controller.load(track)))throw Error(status.textContent);
      if(editFirst){
        importDraft=track;
        if(!editor.open({importing:true}))throw Error('Could not open loop editor.');
      }else{
        await commitTrack(track,controller.source);finishImport();
      }
    }catch(error){importError('Could not import track: '+error.message);cancelImport();}
  });
  function saveGroups(next,message){
    try{localStorage.setItem(GROUPS_KEY,JSON.stringify(next));groups=next;renderTracks();renderImportGroups();if(message)report(message);return true;}
    catch{report('Could not save groups.',true);renderGroups();return false;}
  }
  function groupName(name,except){
    const value=name?.trim().slice(0,100);
    if(!value)return null;
    if(groups.some(g=>g.id!==except&&g.name.toLocaleLowerCase()===value.toLocaleLowerCase())){report('That group name already exists.',true);return null;}
    return value;
  }
  function renderGroups(){
    const list=$('backing-group-list'),track=imported.find(t=>t.id===settings.track);
    $('backing-groups-title').textContent=track?'Groups for '+track.name:'Track groups';
    list.replaceChildren();
    if(!groups.length){const empty=document.createElement('p');empty.className='backing-help';empty.textContent='Create a group to organize your tracks.';list.append(empty);}
    for(const group of groups){
      const row=document.createElement('div');row.className='backing-group-row';
      const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';
      check.checked=!!track&&group.members.includes(track.id);check.disabled=!track||applying||importing;
      const title=document.createElement('span');title.textContent=group.name+' ('+group.members.filter(id=>imported.some(t=>t.id===id)).length+')';
      label.append(check,title);
      check.addEventListener('change',()=>{if(!track)return;saveGroups(check.checked?addToGroup(groups,group.id,track.id):removeFromGroup(groups,group.id,track.id),check.checked?'Track added to group.':'Track removed from group.');});
      const rename=document.createElement('button');rename.type='button';rename.textContent='Rename';rename.disabled=applying||importing;
      rename.addEventListener('click',()=>{const name=groupName(window.prompt('Group name',group.name),group.id);if(name)saveGroups(groups.map(g=>g.id===group.id?{...g,name}:g),'Group renamed.');});
      const remove=document.createElement('button');remove.type='button';remove.textContent='Delete';remove.disabled=applying||importing;
      remove.addEventListener('click',()=>{if(window.confirm('Delete group "'+group.name+'"? Its tracks will be kept.'))saveGroups(groups.filter(g=>g.id!==group.id),'Group deleted. Your tracks were kept.');});
      row.append(label,rename,remove);list.append(row);
    }
  }
  $('backing-groups-toggle').addEventListener('click',()=>{
    const panel=$('backing-groups');panel.hidden=!panel.hidden;
    $('backing-groups-toggle').setAttribute('aria-expanded',String(!panel.hidden));renderGroups();
  });
  $('backing-new-group').addEventListener('click',()=>{
    const name=groupName(window.prompt('New group name'));
    if(!name)return;
    const track=imported.find(t=>t.id===settings.track);
    saveGroups([...groups,{id:crypto.randomUUID(),name,members:track?[track.id]:[]}],'Group created'+(track?' and track added.':'.'));
  });
  $('backing-rename').addEventListener('click',async()=>{
    const track=imported.find(t=>t.id===settings.track);
    if(!track||loading||importing||applying)return;
    const name=window.prompt('Rename track',track.name)?.trim().slice(0,80);
    if(!name||name===track.name)return;
    applying=true;buttonState();
    try{
      const next={...track,name};
      await requestDB('readwrite','put',next);
      imported=imported.map(t=>t.id===track.id?next:t);
      if(controller.track?.id===track.id)controller.track.name=name;
      try{updateBackingLinkNames(next,next.presets||[]);}catch{}
      renderTracks();report('Track renamed.');
    }catch{report('Could not rename the track.',true);}
    finally{applying=false;buttonState();renderGroups();}
  });
  $('backing-delete').addEventListener('click', async () => {
    const track = imported.find(t => t.id === settings.track);
    if (!track||loading||importing||applying) return;
    if(!window.confirm('Delete track "'+track.name+'", including its saved loops?'))return;
    pausePractice();applying=true;buttonState();
    try {
      await requestDB('readwrite', 'delete', track.id);
      try{removeBackingLinks(track.id);}catch{}
      controller.clearTrack();loadedId='';
      imported = imported.filter(t => t.id !== track.id);
      settings.track = imported[0]?.id || BUILTIN_TRACKS[0]?.id || '';
      saveSettings({removedTrack:track.id});
      saveGroups(groups.map(g=>({...g,members:g.members.filter(id=>id!==track.id)})));
      saveSettings();renderTracks();void loadSelected(true);
    } catch { report('Could not delete the track.', true); }
    finally{applying=false;buttonState();renderGroups();}
  });
  function prepareTempo(bpm) {
    clearTimeout(prepareTimer);
    prepareTimer = setTimeout(() => { if (settings.enabled || dialog.open) controller.prepare(Number(bpm)); }, 200);
  }
  window.addEventListener('pagehide', () => controller.stop());
  return { controller, dialog, volumeDialog, prepareTempo, refreshAchievements: () => picker.updateSelection(settings.track) };
}

export function installGrooveBacking(writer, {ladderClearSeconds} = {}) {
  const utils = writer.myGrooveUtils;
  const volumeButton = createVolumeButton('grooveVolume');
  document.getElementById('tempoAndProgress' + utils.grooveUtilsUniqueIndex)?.before(volumeButton);
  const ladderMode = document.body.classList.contains('ladder-page');
  const clock = new GrooveBackingClock();
  clock.begin();
  let backing;
  const achievements = ladderMode ? createLadderSongAchievements(localStorage, {
    refreshPicker: () => backing?.refreshAchievements(),
    notify: createLadderToast(),
    durationSeconds: ladderClearSeconds
  }) : null;
  backing = installBackingTracks({
    volumeButton,
    grooveVolumeStore: ladderMode ? null : writer.personalGrooveVolume,
    button: document.getElementById('grooveMusic'), getTempo: () => utils.getTempo(), setPracticeTempo: bpm => utils.setTempo(bpm), scope: 'groove',
    // Keep the existing shared groove/ladder mixer and selected song settings;
    // only achievements and the single filter have a separate ladder scope.
    songFilterScope: ladderMode ? LADDER_ACHIEVEMENT_SCOPE : 'groove',
    getTrackAchievement: id => achievements?.getAchievement(id) ?? null,
    onTracksRecovered: tracks => achievements?.seed(tracks),
    onMusicChanged: () => achievements?.tracker.reset(),
    pausePractice: () => { if (utils.isPlaying()) utils.pauseMIDI_playback(); },
    onLoopChanged: () => { achievements?.tracker.reset(); clock.begin(true); controller.stop(); }
  });
  const {controller, prepareTempo} = backing;
  const player = globalThis.MIDI.Player;
  const observeLadder = (transportEnding = false) => {
    if (achievements) achievements.tracker.observe(ladderBackingSample(controller, player, !!utils.practiceCountIn, transportEnding));
  };
  let ladderInterval = null;
  function stopLadder() {
    clearInterval(ladderInterval);
    ladderInterval = null;
    achievements?.tracker.reset();
  }
  utils.backingBegin = fresh => {
    if (fresh) stopLadder();
    clock.begin(fresh);
    if (fresh && controller.resumePhase===null) controller.stop();
  };
  player.onBackingBatch = batch => {
    try {
      const beat = clock.batch({ ...batch, countIn: !!utils.practiceCountIn });
      if (beat === null) {
        controller.waitForCountIn();
        achievements?.tracker.reset();
      } else {
        controller.sync(batch.ctx, batch.when, beat, batch.bpm);
        observeLadder();
      }
    } catch (error) {
      achievements?.tracker.reset();
      controller.report('Backing track error: ' + error.message, true);
    }
  };
  if (achievements) {
    utils.practiceBoundaryCanStop = duration => {
      observeLadder();
      return !waitForNearLadderClear(duration, achievements.tracker.secondsUntilClear(player.ctx?.currentTime),
        !!achievements.getAchievement(controller.track?.id));
    };
    const previous = utils.midiEventCallbacks.playEvent;
    utils.midiEventCallbacks.playEvent = function (...args) {
      const result = previous.apply(this,args);
      clearInterval(ladderInterval);
      ladderInterval = setInterval(observeLadder, 150);
      observeLadder();
      return result;
    };
    window.addEventListener('storage', event => achievements.storageChanged(event));
    window.addEventListener('pagehide', stopLadder);
  }
  for (const name of ['pauseEvent', 'stopEvent']) {
    const previous = utils.midiEventCallbacks[name];
    utils.midiEventCallbacks[name] = function (...args) {
      // Flush the actual audio time just before stopping the backing source.
      // No new count-in, break, or replayed section can contribute to the old run.
      observeLadder(true);
      stopLadder();
      if(name==='pauseEvent')controller.pause();else controller.stop();
      return previous.apply(this, args);
    };
  }
  const oldTempoChange = utils.tempoChangeCallback;
  utils.tempoChangeCallback = bpm => {
    oldTempoChange?.(bpm);
    prepareTempo(bpm);
  };
  return backing;
}
