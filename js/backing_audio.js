import { estimateFirstBeat, normalizeRange, makeLoopBuffer, migrateRange, applyCuts, previousEvenBarPhase, validGridOrigin } from './backing_range.js?v=10';
import { normalizeMusic, softPeak } from './backing_normalize.js?v=1';
import { constant_OUR_MIDI_METRONOME_1, constant_OUR_MIDI_METRONOME_NORMAL,
  constant_OUR_MIDI_SNARE_ACCENT, constant_OUR_MIDI_SNARE_GHOST } from './constants.js';

// No bundled tracks until new material has been approved.
export const BUILTIN_TRACKS = Object.freeze([]);
export const MAX_MUSIC_GAIN = 1.5;
export const MAX_GHOST_GAIN = 1.5;

export const loopLength = (bars, bpm) => bars * 4 * 60 / bpm;
// Round up to the next downbeat, preserving the whole recording with silence
// if necessary. Ignore tiny encoder padding / rounding errors (up to 50 ms).
export function automaticLoopBars(duration, bpm, start = 0) {
  const available = duration - start;
  if (!Number.isFinite(available) || available <= 0 ||
      !Number.isFinite(bpm) || bpm <= 0 || !validGridOrigin(start,duration,bpm)) {
    throw Error('First beat must be within the audio file or one bar before it.');
  }
  return Math.max(1, Math.ceil((available - .05) / loopLength(1, bpm)));
}
export function automaticLoopBeats(duration, bpm, start = 0) {
  const available=duration-start;
  if (!Number.isFinite(available) || available<=0 || !Number.isFinite(bpm) || bpm<=0 || !validGridOrigin(start,duration,bpm)) throw Error('First beat must be within the audio file or one bar before it.');
  return Math.max(1,Math.ceil((available-.05)*bpm/60));
}
export const mod = (x, n) => ((x % n) + n) % n;
export const trackBeats = (ms, bpm) => Math.round(ms * bpm / 60000 * 16) / 16;
export const tempoRate = (bpm, native) => bpm / native;

export class GrooveBackingClock {
  begin(fresh = true) {
    if (fresh || !this.started) {
      this.beatBase = 0;
      this.previousBeats = 0;
      this.started = false;
      this.pendingFresh = true;
      this.resuming = false;
    } else {
      this.resuming = true;
    }
  }
  batch({ requestedMs, offsetMs, durationMs, bpm, countIn }) {
    if (countIn) {
      this.beatBase = 0; this.previousBeats = 0; this.started = false;
      return null;
    }
    if (!this.started || this.pendingFresh) {
      this.beatBase = 0;
      this.started = true;
    } else if (requestedMs < 1 && !this.resuming) {
      this.beatBase += this.previousBeats;
    }
    this.resuming = this.pendingFresh = false;
    this.previousBeats = trackBeats(durationMs, bpm);
    return this.beatBase + offsetMs * bpm / 60000;
  }
}

export function clampVolume(key, n) { return Math.min(key === 'music' ? MAX_MUSIC_GAIN : key === 'snareGhost' ? MAX_GHOST_GAIN : 1, Math.max(0, Number(n) || 0)); }
function stopNode(node, at) { try { node.stop(at); } catch { /* already stopped */ } }

export class BackingAudio {
  constructor({ context, status, volumes, normalize = normalizeMusic, onResumePosition = () => {} }) {
    this.context = context;
    this.report = status;
    this.volumes = volumes;
    this.normalize = normalize;
    this.onResumePosition = onResumePosition;
    this.resumePhase = null;
    this.phaseOffset = 0;
    this.enabled = false;
    this.cache = new Map();
    this.failedTempos = new Set();
    this.generation = 0;
    this.active = null;
    this.playingSources = new Set();
    this.lastClock = null;
  }
  mixer(ctx = this.context()) {
    if (!ctx?.createGain) return null;
    if (this.ctx !== ctx) {
      this.ctx = ctx;
      this.buses = Object.fromEntries(['music', 'drums', 'click'].map(key => {
        const gain = ctx.createGain();
        gain.gain.value = this.volumes[key];
        // Only music passes through a peak compressor; drum and click
        // rendering stays unchanged at 100%. Extra music gain is available
        // even for quiet practice recordings.
        if (key === 'music' && ctx.createDynamicsCompressor) {
          const limiter = ctx.createDynamicsCompressor();
          limiter.threshold.value = -3;
          limiter.knee.value = 0;
          limiter.ratio.value = 20;
          limiter.attack.value = .003;
          limiter.release.value = .15;
          gain.connect(limiter);
          if (ctx.createWaveShaper) {
            const peakGuard=ctx.createWaveShaper();
            peakGuard.curve=Float32Array.from({length:2049},(_,i)=>softPeak(i/1024-1));
            limiter.connect(peakGuard); peakGuard.connect(ctx.destination);
          } else limiter.connect(ctx.destination);
        } else gain.connect(ctx.destination);
        return [key, gain];
      }));
      // Optional exercise-specific snare levels route through the ordinary
      // Drums master, so neither the soundfont samples nor MIDI velocities change.
      for (const key of ['snareAccent', 'snareGhost']) {
        if (!Object.hasOwn(this.volumes, key)) continue;
        const gain = ctx.createGain();
        gain.gain.value = this.volumes[key];
        gain.connect(this.buses.drums);
        this.buses[key] = gain;
      }
    }
    return this.buses;
  }
  destinationFor(note, ctx) {
    const buses = this.mixer(ctx);
    if (!buses) return ctx.destination;
    if (note === constant_OUR_MIDI_SNARE_ACCENT && buses.snareAccent) return buses.snareAccent;
    if (note === constant_OUR_MIDI_SNARE_GHOST && buses.snareGhost) return buses.snareGhost;
    return note === constant_OUR_MIDI_METRONOME_1 || note === constant_OUR_MIDI_METRONOME_NORMAL ? buses.click : buses.drums;
  }
  setVolume(key, level) {
    this.volumes[key] = clampVolume(key, level);
    const bus = this.mixer()?.[key];
    if (bus) {
      bus.gain.cancelScheduledValues(this.ctx.currentTime);
      bus.gain.setTargetAtTime(this.volumes[key], this.ctx.currentTime, .009);
    }
  }
  setEnabled(on) {
    this.enabled = on;
    if (!on) this.silence();
    else this.resync();
  }
  clearTrack() {
    this.generation++;
    this.track = null;
    this.source = null;
    this.selection = null;
    this.totalBars = 0;
    this.totalBeats = 0;
    this.resumePhase = null; this.phaseOffset=0;
    this.onResumePosition(null);
    this.buffer = null;
    this.cache.clear();
    this.failedTempos.clear();
    this.pendingTempo = null;
    this.worker?.terminate();
    this.worker = null;
    this.silence();
  }
  async load(track) {
    this.clearTrack();
    const token = this.generation;
    this.track = track;
    this.report('Loading backing track…');
    try {
      let ctx = this.context();
      for (let i = 0; !ctx?.decodeAudioData && i < 50; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        if (token !== this.generation) return false;
        ctx = this.context();
      }
      if (!ctx?.decodeAudioData) throw Error('Web Audio is not available.');
      const bytes = track.file ? await track.file.arrayBuffer() : await fetch(track.url).then(r => {
        if (!r.ok) throw Error('Audio download failed.');
        return r.arrayBuffer();
      });
      const decoded = await ctx.decodeAudioData(bytes);
      if (token !== this.generation) return false;
      if (!Number.isFinite(track.start)) {
        const estimate = estimateFirstBeat(decoded);
        track.start = estimate.seconds;
        track.firstBeatMethod = 'auto';
      }
      // Preserve the previous first beat before decoding/editing; normalization
      // is applied once to the complete recording, not separately per loop.
      this.report('Balancing backing track volume…');
      const normalized=this.normalize(decoded).buffer;
      const migrated=migrateRange(track);
      Object.assign(track,migrated);
      this.source=applyCuts(ctx,normalized,track.cuts);
      this.configureRange(track,ctx);
      this.resync();
      return true;
    } catch (error) {
      if (token === this.generation) this.report(String(error.message || error), true);
      return false;
    }
  }
  // The full decoded file remains available to the editor even when an older
  // imported track used a cropped loop. Only the active range is rendered.
  rangeInfo(track = this.track, source = this.source) {
    if (!source) throw Error('Load an audio file first.');
    const total = automaticLoopBeats(source.duration, track.bpm, track.start);
    const migrated=migrateRange(track);
    const selection=normalizeRange(migrated.loopRange,total);
    const beats=selection.end-selection.start;
    if (beats > 2048 || beats*60/track.bpm > 480) throw Error('Choose a loop of at most 8 minutes (and 512 bars).');
    return {total, selection, beats, bars:beats/4};
  }
  prepareRange(track, ctx = this.context(), source = this.source) {
    const info = this.rangeInfo(track,source);
    return {...info, source, buffer: makeLoopBuffer(ctx, source, track.start, track.bpm, info.selection, !!track.file)};
  }
  configureRange(track, ctx = this.context(), prepared = this.prepareRange(track, ctx)) {
    const { total, selection, beats, bars, buffer, source } = prepared;
    this.generation++;
    this.cache.clear();
    this.failedTempos.clear();
    this.pendingTempo = null;
    this.worker?.terminate();
    this.worker = null;
    this.silence();
    this.resumePhase=null; this.phaseOffset=0;
    this.onResumePosition(null);
    Object.assign(track,migrateRange(track),{bars,beats});
    this.track = track;
    this.source=source;
    this.totalBeats=total;
    this.totalBars=total/4;
    this.selection = selection;
    this.buffer = buffer;
    this.report(track.name + ' · ' + track.bpm + ' BPM');
    return true;
  }
  prepare(bpm) {
    if (!this.buffer || !this.track || !Number.isFinite(bpm) || bpm <= 0 ||
        this.cache.has(bpm) || this.failedTempos.has(bpm) || this.track.bpm === bpm || this.pendingTempo === bpm) return;
    const ratio = bpm / this.track.bpm;
    // Very large changes sound unnatural; outside this range use varispeed,
    // preserving synchronization rather than promising transparent audio.
    if (ratio < .5 || ratio > 2 || typeof Worker === 'undefined') return;
    const length = Math.round(this.buffer.sampleRate * loopLength(this.track.bars, bpm));
    if (length > this.buffer.sampleRate * 150) return;
    this.worker?.terminate();
    const token = this.generation;
    let worker;
    try {
      worker = new Worker(new URL('./backing_stretch_worker.js', import.meta.url), { type: 'module' });
    } catch { return; }
    this.worker = worker;
    this.pendingTempo = bpm;
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (this.worker !== worker || token !== this.generation) return;
      this.worker = null; this.pendingTempo = null;
      if (!data.channels) { this.failedTempos.add(bpm); return; }
      const ctx = this.context();
      if (!ctx) return;
      const buffer = ctx.createBuffer(data.channels.length, data.channels[0].length, this.buffer.sampleRate);
      data.channels.forEach((samples, c) => buffer.copyToChannel(samples, c));
      this.cache.set(bpm, buffer);
      while (this.cache.size > 3) this.cache.delete(this.cache.keys().next().value);
      this.resync();
    };
    worker.onerror = () => {
      worker.terminate();
      if (this.worker === worker) { this.worker = null; this.pendingTempo = null; this.failedTempos.add(bpm); }
    };
    const channels = Array.from({ length: this.buffer.numberOfChannels }, (_, c) => this.buffer.getChannelData(c).slice());
    worker.postMessage({ channels, sampleRate: this.buffer.sampleRate, length }, channels.map(c => c.buffer));
  }
  // Called using the same musical/audio clock as the drum scheduler. The loop
  // phase is in quarter-note beats, not wall-clock seconds or repetitions.
  sync(ctx, when, beat, bpm) {
    if (!ctx?.createBufferSource || !(bpm > 0)) return;
    this.lastClock = { ctx, when, beat, bpm };
    if (!this.enabled || !this.buffer) return;
    this.prepare(bpm);
    const buses = this.mixer(ctx);
    const beats = this.track.beats || this.track.bars * 4;
    // Retain the requested resume anchor until a source has actually started.
    // The look-ahead scheduler can consume resumePhase before that time.
    const resumeAnchor = this.resumePhase;
    if (resumeAnchor !== null) {
      this.phaseOffset=resumeAnchor-beat;
      this.resumePhase=null;
    }
    const target = mod(beat+this.phaseOffset, beats);
    const buffer = this.cache.get(bpm) || this.buffer;
    const rate = buffer.duration / (beats * 60 / bpm);
    const active = this.active;
    if (active && active.buffer === buffer && active.bpm === bpm) {
      const predicted = mod(active.beat + (when - active.when) * bpm / 60, beats);
      const distance = Math.min(mod(predicted - target, beats), mod(target - predicted, beats));
      // Crossfade onto the true phase when the old MIDI player's JS boundary
      // callback drifts by an audible amount; no cumulative drift.
      if (distance * 60 / bpm < .020) return;
    }
    const at = Math.max(when, ctx.currentTime + .001);
    const phase = mod(target + (at - when) * bpm / 60, beats);
    const node = ctx.createBufferSource();
    const gain = ctx.createGain();
    node.buffer = buffer;
    node.loop = true;
    node.loopStart = 0; node.loopEnd = buffer.duration;
    node.playbackRate.value = rate;
    node.connect(gain); gain.connect(buses.music);
    const fade = .008;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(1, at + fade);
    node.start(at, phase / beats * buffer.duration);
    const scheduled = { node, gain, buffer, bpm, beat: phase, when: at, until: Infinity,
      resumeAnchor: resumeAnchor ?? (active && active.when > ctx.currentTime ? active.resumeAnchor : null) };
    this.playingSources.add(scheduled);
    node.onended = () => {
      this.playingSources.delete(scheduled);
      if (this.active === scheduled) this.active = null;
      node.disconnect(); gain.disconnect();
    };
    this.active = scheduled;
    if (active) {
      active.gain.gain.cancelScheduledValues(at);
      active.gain.gain.setValueAtTime(1, at);
      active.gain.gain.linearRampToValueAtTime(0, at + fade);
      active.until = at + fade + .002;
      stopNode(active.node, active.until);
    }
    const shifted = Math.abs(rate - 1) > .001;
    this.report(this.track.name + ' · ' + bpm + ' BPM' + (shifted ? ' · tempo processing / varispeed' : ' · synchronized'));
  }
  resync() {
    const clock = this.lastClock;
    if (!clock || !this.enabled || !this.buffer) return;
    const when = Math.max(clock.when, clock.ctx.currentTime + .004);
    const beat = clock.beat + (when - clock.when) * clock.bpm / 60;
    this.sync(clock.ctx, when, beat, clock.bpm);
  }
  silence() {
    if (!this.playingSources.size && !this.active) return;
    const at = this.ctx.currentTime;
    // Cancel *every* scheduled or fading source, not only the latest source.
    // A crossfade may have been queued beyond the instant of the pause.
    for (const source of this.playingSources) {
      source.gain.gain.cancelScheduledValues(at);
      source.gain.gain.setValueAtTime(0, at);
      source.until = at;
      stopNode(source.node, at);
    }
    this.playingSources.clear();
    this.active = null;
  }
  pause(at = this.ctx?.currentTime) {
    if (this.active && this.track && this.selection && this.enabled && Number.isFinite(at)) {
      const beats=this.selection.end-this.selection.start;
      // The newest scheduled source is not necessarily audible yet. Find the
      // source whose real playback interval contains the exact pause instant.
      const audible=[...this.playingSources]
        .filter(source=>source.when<=at && at<source.until)
        .sort((a,b)=>b.when-a.when)[0];
      if (audible) {
        const phase=mod(audible.beat+(at-audible.when)*audible.bpm/60,beats);
        this.resumePhase=previousEvenBarPhase(this.selection,phase);
        this.onResumePosition({fromBeat:this.selection.start+phase, toBeat:this.selection.start+this.resumePhase,
          atLoopStart:this.resumePhase===0});
      } else {
        // Pausing again during a count-in or just before the queued first
        // downbeat must not rewind the music a second time.
        this.resumePhase=this.active.resumeAnchor ?? this.resumePhase
          ?? previousEvenBarPhase(this.selection,this.active.beat);
      }
    }
    this.lastClock=null; this.silence();
  }
  waitForCountIn() { this.lastClock=null; this.silence(); }
  stop() { this.resumePhase=null; this.phaseOffset=0; this.lastClock = null; this.silence(); this.onResumePosition(null); }
}
