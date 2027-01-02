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

// Fake a real audio clock, independent of delivery of JavaScript timers.
function playerRuntime({lang = 'webaudio', start = 80} = {}) {
  let now = start, id = 0;
  const queue = new Map(), notes = [], releases = [], callbacks = [], batches = [];
  const ctx = { get currentTime() { return now; } };
  const MIDI = {lang, Player:{ctx}, channels:Array.from({length:16},()=>({mute:false})),
    noteOn(channel,note,velocity,at,absolute) {
      const source = { cancelled:false, stop(){this.cancelled=true;}, disconnect(){this.cancelled=true;}, addEventListener(){} };
      notes.push({channel,note,velocity,at,absolute,source,scheduledAt:now});
      return source;
    },
    noteOff(channel,note,at,absolute){ releases.push({channel,note,at,absolute}); }
  };
  const window = {
    setTimeout(fn,delay){const key=++id;queue.set(key,{fn,at:now+Math.max(0,delay)/1000});return key;},
    clearTimeout(key){queue.delete(key);},clearInterval(key){queue.delete(key);}
  };
  const runtime = midiRuntime({MIDI,window});
  vm.runInContext(fs.readFileSync(new URL('../MIDI.js/js/MIDI/Player.js',import.meta.url),'utf8'),runtime);
  const player=MIDI.Player;
  player.BPM=145;
  player.onBackingBatch=b=>batches.push(b);
  player.addListener(e=>callbacks.push(e));
  function run(until, lag=()=>0) {
    let count=0;
    while(queue.size) {
      if (++count>30000) throw Error('Runaway timer');
      const [key,event]=[...queue].sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];
      if(event.at>until)break;
      queue.delete(key);
      now=Math.max(now,event.at)+lag(event,count);
      event.fn();
    }
  }
  return {runtime,player,notes,releases,callbacks,batches,queue,run,advance:s=>{now+=s;},now:()=>now};
}
function noteCount(file) {
  return file.tracks.flat().filter(e=>e.subtype==='noteOn').length;
}

describe('jitter-resistant audio scheduling',()=>{
  it('uses the real WebAudio clock and schedules percussion before expensive backing setup',()=>{
    const r=playerRuntime();
    const file=build(r.runtime,{frequency:16});
    r.player.replayer=new r.runtime.Replayer(file,1);
    r.player.onBackingBatch=b=>{r.batches.push(b);r.advance(.055);};
    r.player.loop(false);r.player.start();
    expect(r.notes.length>0).toBe(true);
    expect(r.notes[0].at>80.07).toBe(true);
    expect(r.notes[0].scheduledAt).toBe(80);
    expect(r.notes.every(n=>n.absolute)).toBe(true);
    r.run(100,(_event,i)=>i%17===0?.025:0);
    expect(r.notes.length).toBe(noteCount(file));
    expect(r.callbacks.filter(e=>e.message===144).length).toBe(noteCount(file));
    expect(r.callbacks.filter(e=>e.now===e.end).length).toBe(1);
    expect(r.notes.every(n=>n.at>=n.scheduledAt-.015)).toBe(true);
    expect(r.releases.every(n=>n.absolute)).toBe(true);
  });
  it('keeps dense batch boundaries on the audio timeline through delayed UI timers',()=>{
    const r=playerRuntime({start:200});
    const file=build(r.runtime,{frequency:16,steps:Array(8).fill(3)});
    r.player.replayer=new r.runtime.Replayer(file,1);
    r.player.loop(false);r.player.start();
    r.run(220,(_event,i)=>i%23===0?.08:0);
    expect(r.notes.length).toBe(noteCount(file));
    const expected=[];let ms=.5;
    for(const entry of r.player.data){ms+=entry[1];if(entry[0].event.subtype==='noteOn')expected.push(ms);}
    expect(r.notes.every((n,i)=>Math.abs(n.at-(r.batches[0].when+expected[i]/1000))<.000001)).toBe(true);
    expect(r.callbacks.filter(e=>e.now===e.end).length).toBe(1);
  });
  it('preserves every intended hit without bursting overdue notes after a longer stall',()=>{
    const r=playerRuntime({start:400});
    const file=build(r.runtime,{frequency:16,steps:Array(8).fill(3)});
    r.player.replayer=new r.runtime.Replayer(file,1);
    r.player.loop(false);r.player.start();
    // Jump over the next batch deadline as if the main thread were stalled.
    const queuedUntil=Math.max(...r.notes.map(n=>n.at));
    r.advance(queuedUntil-r.now()+.30);
    r.run(425);
    expect(r.notes.length).toBe(noteCount(file));
    expect(r.notes.every((n,i)=>i===0||n.at>=r.notes[i-1].at)).toBe(true);
    expect(r.notes.every(n=>n.at>=n.scheduledAt-.015)).toBe(true);
    // The metronome onsets may be separated by a gap, but never by a burst.
    let tick=.5; const expected=[];
    for(const entry of r.player.data){tick+=entry[1];if(entry[0].event.subtype==='noteOn')expected.push(tick);}
    expect(r.notes.every((n,i)=>i===0||n.at-r.notes[i-1].at>=(expected[i]-expected[i-1])/1000-.000001)).toBe(true);
    expect(r.callbacks.filter(e=>e.now===e.end).length).toBe(1);
  });
  it('plays exactly one complete set of drum and click events per repeat over a long session',()=>{
    const r=playerRuntime({start:500});
    const file=build(r.runtime,{frequency:16});
    r.player.replayer=new r.runtime.Replayer(file,1);
    let ends=0;
    r.player.addListener(e=>{
      r.callbacks.push(e);
      if(e.now===e.end && ++ends===60)r.player.stop();
    });
    r.player.loop(true);r.player.start();
    r.run(1000,(_event,i)=>i%113===0?.025:0);
    expect(ends).toBe(60);
    expect(r.notes.length).toBe(noteCount(file)*60);
    expect(r.callbacks.filter(e=>e.message===144).length).toBe(noteCount(file)*60);
    expect(r.queue.size).toBe(0);
  });
  it('does not deliver old callbacks or schedule an extra repeat when the count-in reloads the MIDI',()=>{
    const r=playerRuntime({start:150});
    const first=build(r.runtime,{frequency:4,steps:[12],solo:true});
    const following=build(r.runtime,{frequency:16,steps:[3,3]});
    let ends=0;
    r.player.replayer=new r.runtime.Replayer(first,1);
    r.player.loop(true);
    r.player.addListener(e=>{
      r.callbacks.push(e);
      if(e.now!==e.end)return;
      ends++;
      if(ends===1){
        r.player.stop();r.player.replayer=new r.runtime.Replayer(following,1);r.player.start();
      }else if(ends===2)r.player.stop();
    });
    r.player.start();r.run(170,(_event,i)=>i%7===0?.015:0);
    expect(ends).toBe(2);
    expect(r.notes.length).toBe(noteCount(first)+noteCount(following));
    expect(r.callbacks.filter(e=>e.message===144).length).toBe(r.notes.length);
    expect(r.queue.size).toBe(0);
    expect(r.player.currentTime).toBe(0);
  });
  it('cancels every queued or sounding drum sample on pause, even if an old timer still runs',()=>{
    const r=playerRuntime();
    const file=build(r.runtime,{frequency:16});
    r.player.replayer=new r.runtime.Replayer(file,1);
    r.player.loop(true);r.player.start();r.run(80.25);
    const oldTimers=[...r.queue.values()].map(item=>item.fn);
    const oldNotes=r.notes.slice(), oldCount=r.callbacks.length;
    r.player.pause();
    expect(oldNotes.every(n=>n.source.cancelled)).toBe(true);
    oldTimers.forEach(fn=>fn());
    expect(r.callbacks.length).toBe(oldCount);
    expect(r.queue.size).toBe(0);
    r.player.resume();
    oldTimers.forEach(fn=>fn());
    r.player.stop();
    expect(r.queue.size).toBe(0);
  });
  it('does not convert a late absolute WebAudio time into a second relative delay',()=>{
    let now=100;const starts=[], stops=[];
    class Context {
      get currentTime(){return now;}
      get destination(){return {};}
      decodeAudioData(_buffer,done){done({});}
      createGain(){return {connect(){},gain:{value:0,linearRampToValueAtTime(){}}};}
      createBufferSource(){return {connect(){},addEventListener(){},start(at){starts.push(at);},stop(at){stops.push(at);}};}
    }
    const MIDI={Player:{},channels:[{instrument:0}],keyToNote:{C4:60},
      GeneralMIDI:{byName:{test:{number:0}}},Soundfont:{test:{C4:'data:audio,AA=='}}};
    const runtime=vm.createContext({MIDI,window:{AudioContext:Context},Base64Binary:{decodeArrayBuffer(){return new ArrayBuffer(1);}},console});
    vm.runInContext(fs.readFileSync(new URL('../MIDI.js/js/MIDI/Plugin.js',import.meta.url),'utf8'),runtime);
    MIDI.keyToNote={C4:60}; MIDI.GeneralMIDI.byName.test={number:0};
    MIDI.WebAudio.connect({callback(){}});
    MIDI.noteOn(0,60,127,99.99,true);
    MIDI.noteOff(0,60,99.99,true);
    MIDI.noteOn(0,60,127,100.5,true);
    MIDI.noteOn(0,60,127,0);
    expect(starts).toEqual([100,100.5,100]);
    expect(stops).toEqual([100.3]);
  });
});

describe('practice boundary and scrolling clock', () => {
  it('provides continuous progress between note events and resets on the groove wrap', () => {
    const r=playerRuntime({start:200});
    const file=build(r.runtime,{frequency:0,steps:[48,48,48,48]});
    r.player.replayer=new r.runtime.Replayer(file,1);
    r.player.loop(true);r.player.start();
    expect(r.player.getPlaybackProgress()).toBe(0);
    const origin=r.batches[0].when, duration=r.player.endTime/1000;
    r.run(origin+duration*.5);
    r.advance(origin+duration*.5-r.now());
    expect(r.player.getPlaybackProgress()).toBeCloseTo(.5,5);
    r.run(origin+duration+.01);
    expect(r.player.getPlaybackProgress()).toBeLessThan(.02);
    r.player.stop();
    expect(r.player.getPlaybackProgress()).toBe(0);
  });
});
