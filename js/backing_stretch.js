// Pitch-preserving waveform-similarity overlap/add for practice loops.
// Pure function used in a Worker so changing BPM cannot block drum playback.
export function stretchLoop(channels, sampleRate, outputLength) {
  const size = channels[0].length;
  outputLength = Math.max(1, Math.round(outputLength));
  if (outputLength === size) return channels;
  const ratio = size / outputLength;
  const hop = Math.max(64, Math.round(sampleRate * .020));
  const radius = Math.max(8, Math.round(sampleRate * .009));
  const stride = Math.max(2, Math.round(sampleRate / 8000));
  const input = channels[0];
  const out = channels.map(() => new Float32Array(outputLength));
  const wrap = n => ((n % size) + size) % size;
  // Fixed output hop; select the most similar nearby input waveform. The
  // nominal analysis position is absolute, so local adjustments cannot drift.
  let previous = 0;
  for (let pos = 0; pos < outputLength; pos += hop) {
    const nominal = Math.round(pos * ratio);
    let chosen = nominal;
    if (pos > 0) {
      let best = -Infinity;
      for (let shift = -radius; shift <= radius; shift += stride) {
        const candidate = nominal + shift;
        let dot = 0, aa = 1e-8, bb = 1e-8;
        for (let j = 0; j < hop; j += stride * 2) {
          const a = input[wrap(previous + hop + j)], b = input[wrap(candidate + j)];
          dot += a * b; aa += a * a; bb += b * b;
        }
        const score = dot / Math.sqrt(aa * bb) - .025 * Math.abs(shift) / radius;
        if (score > best) { best = score; chosen = candidate; }
      }
    }
    const length = Math.min(hop, outputLength - pos);
    for (let c = 0; c < channels.length; c++) {
      const source = channels[c], dest = out[c];
      for (let j = 0; j < length; j++) {
        const w = pos === 0 ? 1 : .5 - .5 * Math.cos(Math.PI * j / hop);
        const a = source[wrap(previous + hop + j)], b = source[wrap(chosen + j)];
        dest[pos + j] = a * (1 - w) + b * w;
      }
    }
    previous = chosen;
  }
  // Suppress a possible waveform discontinuity at the repeat seam.
  const fade = Math.min(Math.round(sampleRate * .004), Math.floor(outputLength / 2));
  for (const dest of out) for (let j = 0; j < fade; j++) {
    const w = j / fade;
    dest[j] *= w; dest[outputLength - 1 - j] *= w;
  }
  return out;
}
