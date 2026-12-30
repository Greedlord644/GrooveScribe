import { describe, expect, it } from 'vitest';
import { BUILTIN_TRACKS, GrooveBackingClock, mod, trackBeats, loopLength, BackingAudio, clampVolume, automaticLoopBars } from '../js/backing_audio.js';
import { normalizeRange, snapBar, boundarySeconds, moveRange, resizeRange, estimateFirstBeat } from '../js/backing_range.js';
import { stretchLoop } from '../js/backing_stretch.js';

describe('backing track beat clock', () => {
  const batch = (bpm, requestedMs = 0, offsetMs = 0, countIn = false) => ({
    bpm, requestedMs, offsetMs, countIn, durationMs: 4 * 60 / bpm * 1000 + .5
  });
  it('starts on the first beat after count-in and carries music beyond a one-bar groove', () => {
    const clock = new GrooveBackingClock();
    clock.begin(true);
    expect(clock.batch(batch(145, 0, 0, true))).toBe(null);
    expect(clock.batch(batch(145))).toBe(0);
    for (let i = 1; i < 16; i++) expect(clock.batch(batch(145))).toBe(i * 4);
    expect(mod(clock.batch(batch(145)), 64)).toBe(0);
  });
  it('tracks continued MIDI batches, tempo changes and resume without jumping a bar', () => {
    const clock = new GrooveBackingClock(); clock.begin(true);
    expect(clock.batch(batch(145))).toBe(0);
    expect(clock.batch(batch(145, 410, 60 / 145 * 1000))).toBeCloseTo(1);
    expect(clock.batch(batch(150))).toBe(4);
    clock.begin(false);
    expect(clock.batch(batch(150, 0, 0))).toBe(4);
    clock.begin(true);
    expect(clock.batch(batch(120))).toBe(0);
    expect(trackBeats(8 * 60 / 145 * 1000 + .5, 145)).toBe(8);
  });
  it('has no unapproved bundled tracks, and supports arbitrary musical loop lengths', () => {
    expect(BUILTIN_TRACKS.length).toBe(0);
    expect(loopLength(16, 145)).toBeCloseTo(26.48275862);
    expect(loopLength(97, 145)).toBeCloseTo(160.551724);
  });
  it('calculates the full 125-bar track at 145 BPM, tolerating tiny padding', () => {
    expect(automaticLoopBars(206.896542, 145)).toBe(125);
    expect(automaticLoopBars(206.928, 145)).toBe(125);
    expect(automaticLoopBars(loopLength(8, 120) + .75, 120)).toBe(9);
    expect(automaticLoopBars(17, 120, 1)).toBe(8);
    expect(automaticLoopBars(.7, 120)).toBe(1);
    expect(() => automaticLoopBars(1, 120, 1)).toThrow();
  });
  it('imports a full recording with a silent pad to the next downbeat, without changing manual loops', async () => {
    const sampleRate = 1000, input = Float32Array.from({ length: 2700 }, () => .5);
    const ctx = {
      decodeAudioData: async () => ({ duration: 2.7, length: 2700, sampleRate, numberOfChannels: 1, getChannelData: () => input }),
      createBuffer: (channels, length, rate) => {
        const data = new Float32Array(length);
        return { numberOfChannels: channels, length, sampleRate: rate, getChannelData: () => data };
      }
    };
    const audio = new BackingAudio({ context: () => ctx, status: () => {}, volumes: {} });
    const track = { file: { arrayBuffer: async () => new ArrayBuffer(1) }, name: 'Test', start: 0, bpm: 120, autoLoop: true, bars: null };
    expect(await audio.load(track)).toBe(true);
    expect(track.bars).toBe(2);
    expect(audio.buffer.length).toBe(4000);
    expect(audio.buffer.getChannelData(0)[2500]).toBe(.5);
    expect(audio.buffer.getChannelData(0)[3000]).toBe(0);
    expect(await audio.load({...track, autoLoop: false, bars: 1})).toBe(true);
    expect(audio.buffer.length).toBe(2000);
    expect(await audio.load({...track, autoLoop: false, bars: 2})).toBe(false);
  });
  it('allows extra gain on music but keeps drum and click volumes in the original range', () => {
    expect(clampVolume('music', 4)).toBe(4);
    expect(clampVolume('music', 5)).toBe(4);
    expect(clampVolume('music', -1)).toBe(0);
    expect(clampVolume('click', 4)).toBe(1);
    expect(clampVolume('drums', 0.4)).toBe(0.4);
  });
  it('stretching changes duration while retaining the pitch of a stationary tone', () => {
    const sr = 8000, length = sr * 2;
    const source = Float32Array.from({ length }, (_, i) => .5 * Math.sin(2 * Math.PI * 220 * i / sr));
    const [slower] = stretchLoop([source], sr, sr * 3);
    expect(slower.length).toBe(sr * 3);
    let crossings = 0;
    for (let i = sr; i < sr * 2; i++) if (slower[i - 1] < 0 && slower[i] >= 0) crossings++;
    expect(Math.abs(crossings - 220) < 4).toBe(true);
    expect(slower.every(Number.isFinite)).toBe(true);
  });
  it('schedules a source on the shared clock, avoids needless restart, stops on pause', () => {
    const mockParam = () => ({ value: 0, setValueAtTime(){}, linearRampToValueAtTime(){}, cancelScheduledValues(){}, setTargetAtTime(){} });
    let started = [], stopped = [];
    const ctx = { currentTime: 0, destination: {}, createGain: () => ({ gain: mockParam(), connect(){}, disconnect(){} }),
      createBufferSource: () => ({ playbackRate: mockParam(), connect(){}, disconnect(){},
        start: (when, offset) => started.push([when, offset]), stop: when => stopped.push(when) }) };
    const audio = new BackingAudio({ context: () => ctx, status: () => {}, volumes: { music: .5, drums: 1, click: 1 } });
    audio.enabled = true; audio.track = {name: 'Fixture', bpm: 145, bars: 16}; audio.buffer = { duration: loopLength(16, 145) };
    audio.sync(ctx, .05, 0, 145);
    expect(started).toEqual([[.05, 0]]);
    ctx.currentTime = .05 + 4 * 60/145;
    audio.sync(ctx, ctx.currentTime, 4, 145);
    expect(started.length).toBe(1);
    audio.stop();
    expect(stopped.length).toBe(1);
    expect(audio.lastClock).toBe(null);
    audio.clearTrack();
    expect(audio.track).toBe(null);
    expect(audio.buffer).toBe(null);
  });
});

describe('editable backing track range', () => {
  it('uses exclusive measure boundaries, including the requested bars 8 to 17', () => {
    const total = 125, bpm = 145, firstBeat = .4;
    const selected = normalizeRange({start:7,end:16}, total);
    expect(selected.end - selected.start).toBe(9);
    expect(snapBar(boundarySeconds(7, firstBeat, bpm) + .1, firstBeat, bpm, total)).toBe(7);
    expect(moveRange(selected, 4, total)).toEqual({start:11,end:20});
    expect(moveRange(selected, -99, total)).toEqual({start:0,end:9});
    expect(moveRange(selected, 999, total)).toEqual({start:116,end:125});
    expect(resizeRange(selected, 'start', 99, total)).toEqual({start:15,end:16});
    expect(resizeRange(selected, 'end', -1, total)).toEqual({start:7,end:8});
    expect(resizeRange(selected, 'end', 999, total)).toEqual({start:7,end:125});
  });
  it('estimates clear leading silence but keeps zero for sound already at the beginning', () => {
    const sampleRate = 1000;
    const make = offset => {
      const input = Float32Array.from({length:4000}, (_, i) => i < offset ? 0 : .3 * Math.sin((i-offset) * .5));
      return {duration:4,length:input.length,sampleRate,numberOfChannels:1,getChannelData:()=>input};
    };
    expect(estimateFirstBeat(make(400)).detected).toBe(true);
    expect(estimateFirstBeat(make(400)).seconds).toBeCloseTo(.4, 2);
    expect(estimateFirstBeat(make(0)).seconds).toBe(0);
  });
  it('crops to the exact selected audio, restores whole track, and reloads a saved range', async () => {
    const sampleRate = 1000;
    // Values encode source bar number (fixture, not music).
    const input = Float32Array.from({length:40000}, (_, i) => Math.floor(i / 2000) / 20);
    const decoded = {duration:40, length:40000, sampleRate, numberOfChannels:1, getChannelData:()=>input};
    const ctx = {decodeAudioData:async()=>decoded,createBuffer:(channels,length,rate)=>{
      const data = new Float32Array(length);
      return {numberOfChannels:channels,length,sampleRate:rate,duration:length/rate,getChannelData:()=>data};
    }};
    const backing = new BackingAudio({context:()=>ctx,status:()=>{},volumes:{}});
    const old = {name:'Old',file:{arrayBuffer:async()=>new ArrayBuffer(1)},bpm:120,start:0,bars:16,autoLoop:false};
    expect(await backing.load(old)).toBe(true);
    expect(backing.totalBars).toBe(20);
    expect(backing.selection).toEqual({start:0,end:16});
    const next = {...old,autoLoop:true,loopRange:{start:7,end:16}};
    backing.configureRange(next);
    expect(backing.track.bars).toBe(9);
    expect(backing.buffer.duration).toBe(18);
    expect(backing.buffer.getChannelData(0)[100]).toBeCloseTo(.35);
    expect(backing.buffer.getChannelData(0)[16100]).toBeCloseTo(.75);
    expect(await backing.load({...next})).toBe(true);
    expect(backing.selection).toEqual({start:7,end:16});
    backing.configureRange({...next,loopRange:null});
    expect(backing.selection).toEqual({start:0,end:20});
    expect(backing.buffer.duration).toBe(40);
    expect(backing.source).toBe(decoded);
  });
});
