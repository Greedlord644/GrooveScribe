// Quarter-note boundaries are zero based, end exclusive. Older stored loops
// used bars; migrate them once so existing recordings retain their selection.
export const beatSeconds = bpm => 60 / bpm;
export const barSeconds = bpm => 240 / bpm;
// A downbeat chosen anywhere in the song defines a repeating four-beat
// grid. Extrapolate backwards to bar 1 at or before audio time zero.
export function downbeatOrigin(seconds,bpm) {
  const bar=barSeconds(bpm);
  if(!Number.isFinite(seconds)||!Number.isFinite(bar)||bar<=0)throw Error('Choose a valid downbeat.');
  const origin=seconds-Math.ceil(seconds/bar-1e-9)*bar;
  return Math.abs(origin)<1e-7?0:origin;
}
export function validGridOrigin(seconds,duration,bpm) {
  return Number.isFinite(seconds)&&seconds>=-barSeconds(bpm)-1e-7&&seconds<duration;
}
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
// Independent, session-local history of grid edits. Include affected loop
// boundaries so undo also restores a selection that was clamped by a shift.
export class GridAlignmentHistory {
  constructor(){this.entries=[];}
  get available(){return this.entries.length>0;}
  record({firstBeat,method,total,range,presets,snap,bpm}){
    this.entries.push({firstBeat,method,total,range:{...range},...(Number.isFinite(bpm)?{bpm}:{}),
      presets:presets.map(p=>({...p,range:{...p.range}})),snap});
  }
  undo(){return this.entries.pop()||null;}
}
export const boundarySeconds = (beat, firstBeat, bpm) => firstBeat + beat * beatSeconds(bpm);
export const snapBeat = (seconds, firstBeat, bpm, total) =>
  clamp(Math.round((seconds - firstBeat) / beatSeconds(bpm)), 0, total);
// A Bar snap has exactly one legal boundary per measure. A partial final
// bar is only selectable using Quarter note or the explicit Whole track action.
const gridEnd = (total, step) => Math.floor(total / step) * step;
// Off mode uses fractional quarter-note coordinates. Maintain sub-millisecond
// precision without floating-point noise in saved loop selections.
const FREE_STEP = .001;
const precise = n => Math.round(n * 1e6) / 1e6;
export const isOffGrid = r => [r.start,r.end].some(n => Math.abs(n-Math.round(n))>1e-6);
export function normalizeFree(range,total) {
  const start = clamp(precise(Number.isFinite(range?.start) ? range.start : 0),0,Math.max(0,total-FREE_STEP));
  const end = clamp(precise(Number.isFinite(range?.end) ? range.end : total),start+FREE_STEP,total);
  return {start:precise(start),end:precise(end)};
}
export function snapGridBeat(beat, total, step = 4) {
  return step===0 ? clamp(precise(beat),0,total) : clamp(Math.round(beat / step) * step, 0, gridEnd(total, step));
}
export function normalizeSnapped(range, total, step = 4) {
  if(step===0)return normalizeFree(range,total);
  const max = gridEnd(total, step);
  if (max < step) return normalizeRange(range, total);
  const start = Math.min(snapGridBeat(range.start,total,step),max-step);
  const end = clamp(snapGridBeat(range.end,total,step),start+step,max);
  return {start,end};
}
export function resizeSnapped(range, side, beat, total, step = 4) {
  const current = normalizeSnapped(range,total,step);
  if(step===0)return side==='start'
    ? {start:precise(clamp(beat,0,current.end-FREE_STEP)),end:current.end}
    : {start:current.start,end:precise(clamp(beat,current.start+FREE_STEP,total))};
  if (gridEnd(total,step)<step) return resizeRange(current,side,beat,total);
  const grid = snapGridBeat(beat,total,step);
  return side==='start'
    ? {start:Math.min(grid,current.end-step),end:current.end}
    : {start:current.start,end:Math.max(grid,current.start+step)};
}
export function moveSnapped(range, beat, total, step = 4) {
  const current = normalizeSnapped(range,total,step), size=current.end-current.start;
  const start=clamp(snapGridBeat(beat,total,step),0,(step===0?total:gridEnd(total,step))-size);
  return {start:precise(start),end:precise(start+size)};
}
export function nearestBoundary(range, beat) {
  return Math.abs(beat - range.start) <= Math.abs(beat - range.end) ? 'start' : 'end';
}
export function selectSnapped(a, b, total, step = 4) {
  return normalizeSnapped({start:Math.min(a,b),end:Math.max(a,b)},total,step);
}

// The one-shot prelude plays from the cursor to the loop (or to EOF when
// the cursor is beyond it). Then the separate loop source repeats on-grid.
export function previewPlan(cursor, from, end, duration, length=end-from, earliest=0) {
  const initialStart=clamp(cursor,earliest,duration);
  const leadDuration=initialStart<from ? from-initialStart
    : initialStart>=end ? Math.max(0,duration-initialStart) : 0;
  const loopOffset=initialStart>=from && initialStart<end && initialStart<duration
    ? clamp(initialStart-from,0,Math.max(0,length-1e-7)) : 0;
  return {initialStart,leadDuration,from,length,loopOffset};
}
// The prelude may start in a virtual silent pickup. Only schedule the
// portion backed by real audio; the loop still enters at the planned time.
export function previewLeadAudio(p,duration) {
  const offset=Math.max(0,p.initialStart);
  const end=Math.min(duration,p.initialStart+p.leadDuration);
  return end>offset?{delay:offset-p.initialStart,offset,duration:end-offset}:null;
}
export function previewPositionAt(p,elapsed) {
  const t=Math.max(0,elapsed);
  return t<p.leadDuration ? p.initialStart+t
    : p.from+(p.loopOffset+t-p.leadDuration)%p.length;
}
// Return the next click on the absolute track's quarter-note grid. Reset
// the musical phase at the transition into the loop and at every repeat.
export function nextPreviewClick(p, elapsed, firstBeat, bpm, range) {
  const interval=beatSeconds(bpm),t=Math.max(0,elapsed);
  if(t<p.leadDuration){
    const beat=Math.max(0,Math.ceil((p.initialStart+t-firstBeat)/interval-1e-7));
    const at=firstBeat+beat*interval-p.initialStart;
    if(at<p.leadDuration-1e-7)return {elapsed:at,beat};
  }
  const pos=p.loopOffset+Math.max(0,t-p.leadDuration), cycles=Math.floor(pos/p.length);
  const phase=pos-cycles*p.length;
  const firstInLoop=Math.ceil(range.start-1e-7);
  if(firstInLoop>=range.end-1e-7)return {elapsed:Infinity,beat:firstInLoop};
  const nextBeat=Math.max(firstInLoop,Math.ceil(range.start+phase/interval-1e-7));
  const base=p.leadDuration+cycles*p.length-p.loopOffset;
  if(nextBeat>=range.end-1e-7)return {elapsed:base+p.length+(firstInLoop-range.start)*interval,beat:firstInLoop};
  return {elapsed:base+(nextBeat-range.start)*interval,beat:nextBeat};
}
export function beatLabel(beat) {
  const b = Math.floor(Math.max(0,beat));
  return Math.floor(b/4)+1 + '.' + (b%4+1);
}
export function normalizeRange(range, total) {
  if(range && isOffGrid(range) && Number.isFinite(range.start) && Number.isFinite(range.end))return normalizeFree(range,total);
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
  const bars = Math.floor(beats/4), rest = Number((beats%4).toFixed(3));
  return [bars ? bars+' '+(bars===1?'bar':'bars') : '', rest ? rest+' '+(rest===1?'beat':'beats') : ''].filter(Boolean).join(' + ') || '0 beats';
}
const boundaryLabel=b=>{
  const offset=Number((b-Math.floor(b)).toFixed(3));
  return beatLabel(b)+(offset?' +'+offset:'');
};
export const describeRange = r => boundaryLabel(r.start)+' → '+boundaryLabel(r.end)+' · '+durationLabel(r.end-r.start);
export function migrateRange(track) {
  if (track.rangeVersion === 2) return track;
  const previous = track.loopRange || (track.autoLoop !== true && Number.isFinite(track.bars) ? {start:0,end:track.bars} : null);
  return {...track, rangeVersion:2, autoLoop:true,
    loopRange:previous ? {start:previous.start*4,end:previous.end*4}:null,
    presets:Array.isArray(track.presets)?track.presets:[], cuts:Array.isArray(track.cuts)?track.cuts:[]};
}
// Rewind to the last completed even-numbered source measure (2, 4, 6…).
// Bar numbers are one-based; selection phases are zero-based quarter notes.
// If the previous even measure lies before the loop, prefer the current even
// measure's downbeat when it is available. Otherwise stay inside the range.
export function previousEvenBarPhase(selection, phase) {
  const absolute = selection.start + phase;
  const currentBar = Math.floor((absolute+1e-7)/4)+1;
  const previousEvenBar = 2*Math.floor((currentBar-1)/2);
  const target = (previousEvenBar-1)*4;
  if (target >= selection.start && target < selection.end) return target-selection.start;
  const currentDownbeat=(currentBar-1)*4;
  if (currentBar%2===0 && currentDownbeat>=selection.start && currentDownbeat<selection.end && currentDownbeat<=absolute+1e-7) {
    return currentDownbeat-selection.start;
  }
  return 0;
}
// Small BPM corrections keep musical bar/beat identities. A materially
// different pulse (e.g. correcting a half/double interpretation) instead
// maps the previous audio times to the nearest legal new grid boundaries.
export function remapTempoRange(range,oldBpm,newBpm,oldOrigin,newOrigin,oldTotal,newTotal,snap) {
  if(range.start===0&&range.end===oldTotal)return {start:0,end:newTotal};
  const step=snap??(isOffGrid(range)?0:range.start%4===0&&range.end%4===0?4:1);
  const close=Math.abs(newBpm/oldBpm-1)<=.02;
  const convert=b=>(boundarySeconds(b,oldOrigin,oldBpm)-newOrigin)/beatSeconds(newBpm);
  const next=close&&step>0?range:{start:convert(range.start),end:convert(range.end)};
  return step===0?normalizeFree(next,newTotal):normalizeSnapped(next,newTotal,step);
}
export function remapAfterCut(range, cut, newTotal) {
  if (!range) return null;
  const map = b => b <= cut.start ? b : b >= cut.end ? b-(cut.end-cut.start) : cut.start;
  const start=map(range.start),end=map(range.end);
  return end>start ? normalizeRange({start,end},newTotal) : null;
}

// A selection can include both the virtual pickup before time zero and
// real samples. Removing virtual silence changes the origin, not the file.
export function planTimelineCut(firstBeat,bpm,range,duration) {
  const from=boundarySeconds(range.start,firstBeat,bpm);
  const to=boundarySeconds(range.end,firstBeat,bpm);
  const virtual=Math.max(0,Math.min(0,to)-Math.min(0,from));
  const audioFrom=clamp(from,0,duration),audioTo=clamp(to,0,duration);
  const audioCut=audioTo-audioFrom>1e-9?{from:audioFrom,to:audioTo}:null;
  if(!audioCut&&virtual<=1e-9)throw Error('Select audio or leading silence to delete.');
  const nextOrigin=firstBeat<0?Math.min(0,firstBeat+virtual):firstBeat;
  return {firstBeat:Math.abs(nextOrigin)<1e-9?0:nextOrigin,audioCut,virtual,
    cursor:from<0?Math.min(0,to):from};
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
  if (first < 3 || first >= frames - 5) return { seconds: 0, detected: false };
  for (let i = 0; i < first - 2; i++) if (peaks[i] > Math.max(.0005, threshold * .25)) return { seconds: 0, detected: false };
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
  const sourceStart=Math.max(0,start),pickup=Math.max(0,-start);
  const audible=Math.min(length-pickup,source.length-sourceStart);
  if (length<1||audible<=0) throw Error('The selected loop is outside the audio file.');
  const buffer = ctx.createBuffer(Math.min(2, source.numberOfChannels), length, rate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const dst = buffer.getChannelData(c);
    // Negative grid origin is virtual silence, not a destructive audio edit.
    dst.set(source.getChannelData(c).subarray(sourceStart,sourceStart+audible),pickup);
    if (fadeEnds) {
      const fade = Math.min(Math.round(rate * .004), audible >> 1);
      for (let j = 0; j < fade; j++) {
        const w = j / fade;
        dst[pickup+j] *= w; dst[pickup+audible - 1 - j] *= w;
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
