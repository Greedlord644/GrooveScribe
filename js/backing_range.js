// Quarter-note boundaries are zero based, end exclusive. Older stored loops
// used bars; migrate them once so existing recordings retain their selection.
export const beatSeconds = bpm => 60 / bpm;
export const barSeconds = bpm => 240 / bpm;
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const boundarySeconds = (beat, firstBeat, bpm) => firstBeat + beat * beatSeconds(bpm);
export const snapBeat = (seconds, firstBeat, bpm, total) =>
  clamp(Math.round((seconds - firstBeat) / beatSeconds(bpm)), 0, total);
// Snap range edits on the musical grid, independent of pixel zoom. The
// actual final boundary remains reachable when the track ends mid-bar.
export function snapGridBeat(beat, total, step = 4) {
  const b = clamp(beat, 0, total);
  const grid = clamp(Math.round(b / step) * step, 0, Math.floor(total / step) * step);
  return Math.abs(total - b) < Math.abs(grid - b) ? total : grid;
}
export function resizeSnapped(range, side, beat, total, step = 4) {
  const grid = snapGridBeat(beat, total, step);
  if (side === 'start') {
    const max = Math.floor((range.end - 1) / step) * step;
    return {start: Math.min(grid, max), end: range.end};
  }
  const min = (Math.floor(range.start / step) + 1) * step;
  return {start: range.start, end: Math.min(total, Math.max(grid, min))};
}
export function moveSnapped(range, beat, total, step = 4) {
  const size = range.end - range.start;
  const max = Math.floor((total - size) / step) * step;
  const start = clamp(Math.round(beat / step) * step, 0, max);
  return {start, end: start + size};
}
export function nearestBoundary(range, beat) {
  return Math.abs(beat - range.start) <= Math.abs(beat - range.end) ? 'start' : 'end';
}
export function selectSnapped(a, b, total, step = 4) {
  const start = Math.min(a,b), end = Math.max(a,b);
  if (end > start) return {start,end};
  if (start === total) return {start: Math.floor((total - 1) / step) * step, end: total};
  return {start, end: Math.min(total, start + step)};
}
export function beatLabel(beat) {
  const b = Math.floor(Math.max(0,beat));
  return Math.floor(b/4)+1 + '.' + (b%4+1);
}
export function normalizeRange(range, total) {
  const start = clamp(Math.round(Number.isFinite(range?.start) ? range.start : 0), 0, total - 1);
  const end = clamp(Math.round(Number.isFinite(range?.end) ? range.end : total), start + 1, total);
  return { start, end };
}
export function moveRange(range, delta, total) {
  const size = range.end - range.start;
  const start = clamp(range.start + Math.round(delta), 0, total - size);
  return { start, end: start + size };
}
export function resizeRange(range, side, boundary, total) {
  const n = Math.round(boundary);
  return side === 'start'
    ? { start: clamp(n, 0, range.end - 1), end: range.end }
    : { start: range.start, end: clamp(n, range.start + 1, total) };
}
export function durationLabel(beats) {
  const bars = Math.floor(beats/4), rest = beats%4;
  return [bars ? bars+' '+(bars===1?'bar':'bars') : '', rest ? rest+' '+(rest===1?'beat':'beats') : ''].filter(Boolean).join(' + ') || '0 beats';
}
export const describeRange = r => beatLabel(r.start)+' → '+beatLabel(r.end)+' · '+durationLabel(r.end-r.start);
export function migrateRange(track) {
  if (track.rangeVersion === 2) return track;
  const previous = track.loopRange || (track.autoLoop !== true && Number.isFinite(track.bars) ? {start:0,end:track.bars} : null);
  return {...track, rangeVersion:2, autoLoop:true,
    loopRange:previous ? {start:previous.start*4,end:previous.end*4}:null,
    presets:Array.isArray(track.presets)?track.presets:[], cuts:Array.isArray(track.cuts)?track.cuts:[]};
}
// Keep the preceding measure inside the currently selected range.
export function previousBarPhase(selection, phase) {
  const absolute = selection.start + phase;
  return clamp((Math.floor((absolute+1e-7)/4)-1)*4-selection.start,0,selection.end-selection.start-1);
}
export function remapAfterCut(range, cut, newTotal) {
  if (!range) return null;
  const map = b => b <= cut.start ? b : b >= cut.end ? b-(cut.end-cut.start) : cut.start;
  const start=map(range.start),end=map(range.end);
  return end>start ? normalizeRange({start,end},newTotal) : null;
}

// Cut from the working audio, preserving its original uploaded file. Store
// seconds so successive edits replay identically across decode sample rates.
export function cutAudio(ctx, source, cut) {
  const rate=source.sampleRate;
  const a=clamp(Math.round(cut.from*rate),0,source.length);
  const b=clamp(Math.round(cut.to*rate),a,source.length);
  if (b<=a || source.length-(b-a)<1) throw Error('Cannot remove the entire recording.');
  const result=ctx.createBuffer(Math.min(2,source.numberOfChannels),source.length-(b-a),rate);
  for(let c=0;c<result.numberOfChannels;c++){
    const src=source.getChannelData(c),dst=result.getChannelData(c);
    dst.set(src.subarray(0,a)); dst.set(src.subarray(b),a);
    const fade=Math.min(Math.round(rate*.004),a,result.length-a);
    if (b<source.length && a>0) for(let j=0;j<fade;j++){
      const w=j/fade; dst[a-1-j]*=w; dst[a+j]*=w;
    }
  }
  return result;
}
export function applyCuts(ctx, source, cuts=[]) {
  return cuts.reduce((s,cut)=>cutAudio(ctx,s,cut),source);
}

// Conservative first-beat estimation; a clear onset after leading silence.
export function estimateFirstBeat(buffer) {
  const rate = buffer.sampleRate;
  const channels = Array.from({length: Math.min(2, buffer.numberOfChannels)}, (_, i) => buffer.getChannelData(i));
  const size = Math.max(1, Math.round(rate * .01));
  const frames = Math.min(Math.floor(buffer.length / size), 800);
  const peaks = new Float32Array(frames);
  let largest = 0;
  for (let i = 0; i < frames; i++) {
    let peak = 0;
    for (const data of channels) for (let j = i * size; j < (i + 1) * size; j++) peak = Math.max(peak, Math.abs(data[j]));
    peaks[i] = peak; largest = Math.max(largest, peak);
  }
  if (largest < .005) return { seconds: 0, detected: false };
  const threshold = Math.max(.0015, largest * .025);
  let first = -1;
  for (let i = 0; i + 4 < frames; i++) {
    if (peaks[i] < threshold) continue;
    let hits = 0;
    for (let j = i; j < i + 5; j++) if (peaks[j] >= threshold) hits++;
    if (hits >= 3) { first = i; break; }
  }
  if (first < 12 || first >= frames - 5) return { seconds: 0, detected: false };
  for (let i = 0; i < first - 2; i++) if (peaks[i] > Math.max(.0005, threshold * .15)) return { seconds: 0, detected: false };
  const pos = Math.max(0, first - 1) * size;
  let sample = first * size;
  for (let i = pos; i < (first + 1) * size; i++) {
    if (channels.some(c => Math.abs(c[i]) >= threshold)) { sample = i; break; }
  }
  return { seconds: Math.round(sample / rate * 1000) / 1000, detected: true };
}

export function makeLoopBuffer(ctx, source, firstBeat, bpm, range, fadeEnds = true) {
  const rate = source.sampleRate;
  const start = Math.round(boundarySeconds(range.start, firstBeat, bpm) * rate);
  const length = Math.round((range.end - range.start) * beatSeconds(bpm) * rate);
  if (start < 0 || start >= source.length || length < 1) throw Error('The selected loop is outside the audio file.');
  const buffer = ctx.createBuffer(Math.min(2, source.numberOfChannels), length, rate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const dst = buffer.getChannelData(c);
    dst.set(source.getChannelData(c).subarray(start, start + length));
    if (fadeEnds) {
      const audible = Math.min(length, source.length - start);
      const fade = Math.min(Math.round(rate * .004), audible >> 1);
      for (let j = 0; j < fade; j++) {
        const w = j / fade;
        dst[j] *= w; dst[audible - 1 - j] *= w;
      }
    }
  }
  return buffer;
}

export function waveformPeaks(source, bins = 32768) {
  const count = Math.min(bins, source.length);
  const positive = new Float32Array(count), negative = new Float32Array(count);
  const channelCount = Math.min(2, source.numberOfChannels);
  for (let c = 0; c < channelCount; c++) {
    const data = source.getChannelData(c);
    for (let i = 0; i < count; i++) {
      const from = Math.floor(i * data.length / count);
      const to = Math.floor((i + 1) * data.length / count);
      let hi = positive[i], lo = negative[i];
      for (let j = from; j < to; j++) {
        const v = data[j];
        if (v > hi) hi = v;
        if (v < lo) lo = v;
      }
      positive[i] = hi; negative[i] = lo;
    }
  }
  return { positive, negative };
}
