import { describe, expect, it } from 'vitest';
import { BUILTIN_TRACKS, GrooveBackingClock, mod, trackBeats, loopLength, BackingAudio } from '../js/backing_audio.js';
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
  it('uses the exact musical duration of the bundled loops', () => {
    expect(BUILTIN_TRACKS.length).toBe(3);
    for (const track of BUILTIN_TRACKS) {
      expect(track.bpm).toBe(145);
      expect(track.bars).toBe(16);
      expect(loopLength(track.bars, track.bpm)).toBeCloseTo(26.48275862);
    }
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
    audio.enabled = true; audio.track = BUILTIN_TRACKS[0]; audio.buffer = { duration: loopLength(16, 145) };
    audio.sync(ctx, .05, 0, 145);
    expect(started).toEqual([[.05, 0]]);
    ctx.currentTime = .05 + 4 * 60/145;
    audio.sync(ctx, ctx.currentTime, 4, 145);
    expect(started.length).toBe(1);
    audio.stop();
    expect(stopped.length).toBe(1);
    expect(audio.lastClock).toBe(null);
  });
});
