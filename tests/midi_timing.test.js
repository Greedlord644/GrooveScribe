import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import { MIDI_from_HH_Snare_Kick_Arrays } from '../js/midiFile.js';
import { constant_ABC_SN_Normal, constant_OUR_MIDI_SNARE_NORMAL } from '../js/constants.js';
import { GrooveBackingClock } from '../js/backing_audio.js';

function midiRuntime(extra = {}) {
  const sandbox = vm.createContext({ console, ...extra });
  for (const path of ['js/jsmidgen.js', 'MIDI.js/inc/jasmid/stream.js',
    'MIDI.js/inc/jasmid/midifile.js', 'MIDI.js/inc/jasmid/replayer.js']) {
    vm.runInContext(fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8'), sandbox);
  }
  return sandbox;
}

function build(sandbox, { bpm = 145, grid = 48, top = 4, bottom = 4,
  steps = [12, 6, 4, 3], frequency = 4, swing = 0, solo = false } = {}) {
  const f = new sandbox.Midi.File(), t = new sandbox.Midi.Track();
  f.addTrack(t); t.setTempo(bpm); t.setInstrument(0, 0x13);
  const gu = { getMetronomeOptionsOffsetClickStartRotation: () => '1', metronomeSolo: solo };
  const blank = Array(grid).fill(false), toms = Array.from({ length: 4 }, () => blank);
  for (const step of steps) {
    const snare = Array.from({length: grid}, (_, i) => i % step === 0 ? constant_ABC_SN_Normal : false);
    MIDI_from_HH_Snare_Kick_Arrays(gu, t, blank, snare, blank, toms, 'our_MIDI',
      frequency, grid, 16, swing, top, bottom);
  }
  return sandbox.MidiFile(f.toBytes());
}

describe('exact MIDI timing of mixed subdivisions', () => {
  const sandbox = midiRuntime();
  it('encodes four full bars and all 40 note onsets regardless of the metronome setting', () => {
    for (const frequency of [0, 4, 8, 16]) {
      const file = build(sandbox, {frequency});
      let tick = 0;
      const markers = [], snares = [];
      for (const event of file.tracks[0]) {
        tick += event.deltaTime;
        if (event.subtype === 'noteOff' && event.noteNumber === 60) markers.push(tick);
        if (event.subtype === 'noteOn' && event.noteNumber === constant_OUR_MIDI_SNARE_NORMAL) snares.push(tick);
      }
      expect(markers).toEqual([1, 513, 1025, 1537, 2049]);
      const expected = [];
      [12, 6, 4, 3].forEach((step, bar) => {
        for (let i = 0; i < 48; i += step) expected.push(1 + 512 * bar + Math.round(i * 128 / 12));
      });
      expect(snares).toEqual(expected);
      expect(tick).toBe(2049);
    }
  });
  it('retains exact bar lengths in straight, swung, silent, solo and odd-meter grooves', () => {
    for (const opts of [
      {grid:32,steps:[8,4,2,1],swing:.31},
      {grid:48,steps:[12,6,4,3],solo:true},
      {grid:48,steps:[12,6,4,3],solo:true,frequency:0},
      {grid:24,top:6,bottom:8,steps:[4,2],frequency:8},
    ]) {
      const file = build(sandbox, opts);
      let ticks = 0;
      for (const e of file.tracks[0]) ticks += e.deltaTime;
      expect(ticks).toBe(1 + opts.steps.length * (opts.top || 4) * 512 / (opts.bottom || 4));
    }
  });
  it('keeps the backing music at beat 32 after the eight-bar intro and aligned across 125 bars', () => {
    for (const bpm of [72.5, 80, 145, 180, 280]) {
      for (const frequency of [0, 4, 8, 16]) {
        const file = build(sandbox, {bpm,frequency});
        const data = new sandbox.Replayer(file, 1).getData();
        const durationMs = data.reduce((sum, e) => sum + e[1], .5);
        // Includes the legacy one-tick preroll and 0.5ms parser padding only.
        expect(Math.abs(durationMs - 16 * 60000 / bpm)).toBeLessThan(60000 / bpm / 128 + .55);
        const clock = new GrooveBackingClock(); clock.begin(true);
        for (let i = 0; i <= 32; i++) {
          expect(clock.batch({requestedMs:0,offsetMs:0,durationMs,bpm,countIn:false})).toBe(i * 16);
        }
      }
    }
  });
  it('keeps real player batch boundaries aligned even with dense 16th-click events', () => {
    let now = 0, id = 0;
    const queue = new Map(), batches = [];
    const clock = new GrooveBackingClock(); clock.begin(true);
    const ctx = { get currentTime() { return now; } };
    const MIDI = {lang:'WebAudioAPI',Player:{ctx},channels:Array.from({length:16},()=>({mute:false})),noteOn(){},noteOff(){}};
    const window = {
      setTimeout(fn,delay) { const i = ++id; queue.set(i,{fn,at:now+Math.max(0,delay)/1000}); return i; },
      clearInterval(i) { queue.delete(i); }
    };
    const runtime = midiRuntime({MIDI,window});
    vm.runInContext(fs.readFileSync(new URL('../MIDI.js/js/MIDI/Player.js', import.meta.url),'utf8'), runtime);
    const player = MIDI.Player;
    player.replayer = new runtime.Replayer(build(runtime, {frequency:16}), 1);
    player.BPM = 145;
    player.onBackingBatch = batch => { batches.push({...batch,beat:clock.batch({...batch,countIn:false})}); };
    player.loop(true); player.start();
    while (now < 60 && queue.size) {
      const [i, event] = [...queue].sort((a,b)=>a[1].at-b[1].at || a[0]-b[0])[0];
      queue.delete(i); now=event.at; event.fn();
    }
    const repeats=batches.filter(b=>b.requestedMs<1);
    expect(repeats.length>8).toBe(true);
    expect(batches.some(b=>b.requestedMs>1)).toBe(true);
    repeats.forEach((batch,i)=>expect(batch.beat).toBe(i*16));
    // At 145 BPM even the legacy preroll is less than one hundredth of a second per cycle.
    expect(Math.abs(repeats[2].when - repeats[0].when - 32*60/145)).toBeLessThan(.02);
  });
});
