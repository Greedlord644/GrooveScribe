// The selected boundaries are zero-based bar indices. The right boundary is
// exclusive; e.g. UI bars 8 to 17 contain nine complete bars.
export const barSeconds = bpm => 240 / bpm;
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const boundarySeconds = (bar, firstBeat, bpm) => firstBeat + bar * barSeconds(bpm);
export const snapBar = (seconds, firstBeat, bpm, total) =>
  clamp(Math.round((seconds - firstBeat) / barSeconds(bpm)), 0, total);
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
export function describeRange(range) {
  return 'Bar ' + (range.start + 1) + ' · Beat 1 → Bar ' + (range.end + 1) +
    ' · Beat 1 · ' + (range.end - range.start) + (range.end - range.start === 1 ? ' bar' : ' bars');
}

// This is deliberately conservative. Time signatures, pickups, fades and
// accents do not uniquely identify musical downbeats. Only propose a nonzero
// offset when a clear stretch of leading silence precedes an audible onset;
// otherwise preserve the export's time zero. Manual alignment is available.
export function estimateFirstBeat(buffer) {
  const rate = buffer.sampleRate;
  const channels = Array.from({length: Math.min(2, buffer.numberOfChannels)}, (_, i) => buffer.getChannelData(i));
  const size = Math.max(1, Math.round(rate * .01));
  const frames = Math.min(Math.floor(buffer.length / size), 800);
  const peaks = new Float32Array(frames);
  let largest = 0;
  for (let i = 0; i < frames; i++) {
    let peak = 0;
    for (const data of channels) {
      for (let j = i * size; j < (i + 1) * size; j++) peak = Math.max(peak, Math.abs(data[j]));
    }
    peaks[i] = peak;
    largest = Math.max(largest, peak);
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
  // Avoid treating quiet/fading-in musical intros as silence.
  for (let i = 0; i < first - 2; i++) {
    if (peaks[i] > Math.max(.0005, threshold * .15)) return { seconds: 0, detected: false };
  }
  const pos = Math.max(0, first - 1) * size;
  let sample = first * size;
  for (let i = pos; i < (first + 1) * size; i++) {
    if (channels.some(c => Math.abs(c[i]) >= threshold)) { sample = i; break; }
  }
  return { seconds: Math.round(sample / rate * 1000) / 1000, detected: true };
}

// Copy only the selected musical period. A partial final bar is zero-padded
// so the next repetition remains aligned with the shared metronome clock.
export function makeLoopBuffer(ctx, source, firstBeat, bpm, range, fadeEnds = true) {
  const rate = source.sampleRate;
  const start = Math.round(boundarySeconds(range.start, firstBeat, bpm) * rate);
  const length = Math.round((range.end - range.start) * barSeconds(bpm) * rate);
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

// One scan of the decoded PCM produces reusable peaks, avoiding repeated
// multi-million-sample scans on every zoom / redraw.
export function waveformPeaks(source, bins = 8192) {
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
