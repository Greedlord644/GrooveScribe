import { automaticLoopBars, loopLength } from './backing_audio.js?v=4';
import { clamp, barSeconds, boundarySeconds, snapBar, normalizeRange,
  moveRange, resizeRange, describeRange, estimateFirstBeat, makeLoopBuffer, waveformPeaks } from './backing_range.js?v=1';

const secs = n => Number(n).toFixed(3);
const timeText = n => Math.floor(n / 60) + ':' + (n % 60).toFixed(2).padStart(5, '0');

export function createLoopEditor({ controller, onSave }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'backing-dialog backing-loop-dialog';
  dialog.setAttribute('aria-labelledby', 'loop-title');
  dialog.innerHTML = `
    <div class="backing-heading"><h2 id="loop-title">Loop editor</h2><button type="button" class="backing-close" aria-label="Close">✕</button></div>
    <div class="loop-track-title"><strong data-loop="name"></strong><span data-loop="track-info"></span></div>
    <div class="loop-wave-toolbar">
      <span data-loop="cursor" class="loop-cursor">0:00.00</span>
      <label>Zoom <select data-loop="zoom"><option value="1">Fit</option><option value="2">2×</option><option value="4">4×</option><option value="8">8×</option><option value="16">16×</option></select></label>
    </div>
    <div class="loop-wave-scroll" data-loop="scroll">
      <div class="loop-wave-content" data-loop="wave" role="group" aria-label="Audio waveform, drag to select or move loop">
        <canvas data-loop="canvas" aria-hidden="true"></canvas>
        <div class="loop-selection" data-loop="selection" data-drag="move">
          <div class="loop-range-label" aria-hidden="true">LOOP</div>
          <div class="loop-handle loop-handle-start" data-drag="start" title="Drag start boundary"></div>
          <div class="loop-handle loop-handle-end" data-drag="end" title="Drag end boundary"></div>
        </div>
        <div class="loop-playhead" data-loop="playhead"></div>
      </div>
    </div>
    <p class="loop-hint">Click to seek. Drag outside the range to select, inside to move, or drag either edge. Snaps to beat 1.</p>
    <div class="loop-preview-controls">
      <button type="button" data-loop="play">▶ Play from cursor</button>
      <button type="button" data-loop="preview">↻ Preview loop</button>
      <button type="button" data-loop="stop" disabled>■ Stop</button>
      <label><input type="checkbox" data-loop="click"> Preview metronome</label>
    </div>
    <div class="loop-range-heading"><strong data-loop="range-label"></strong><button type="button" data-loop="whole">Whole track</button></div>
    <div class="loop-fields">
      <div><label>Start bar · Beat 1 <input data-loop="start-bar" type="number" min="1" step="1"></label>
      <label>Start time (s) <input data-loop="start-seconds" type="number" min="0" step="0.001"></label></div>
      <div><label>End bar · Beat 1 <input data-loop="end-bar" type="number" min="2" step="1"></label>
      <label>End time (s) <input data-loop="end-seconds" type="number" min="0" step="0.001"></label></div>
      <div><label>Loop duration (s) <input data-loop="duration" type="number" min="0" step="0.001"></label>
      <span class="loop-bar-count" data-loop="count"></span></div>
    </div>
    <details class="loop-alignment" data-loop="alignment">
      <summary>First beat alignment <span data-loop="alignment-summary"></span></summary>
      <div class="loop-alignment-controls">
        <label>First beat (s) <input data-loop="first-beat" type="number" min="0" step="0.001"></label>
        <button type="button" data-loop="detect">Auto-detect</button>
        <button type="button" data-loop="set-cursor">Use cursor</button>
        <button type="button" data-loop="zero">Reset to 0</button>
      </div>
      <p class="backing-help" data-loop="alignment-help">Automatic detection checks for clear leading silence. Use the preview metronome to verify the downbeat.</p>
    </details>
    <p class="backing-status" data-loop="error" data-error="true" role="status"></p>
    <div class="backing-actions"><button type="button" data-loop="cancel">Cancel</button><button type="button" class="backing-done" data-loop="save">Save loop</button></div>`;
  document.body.append(dialog);
  const el = key => dialog.querySelector('[data-loop="' + key + '"]');
  const wave = el('wave'), canvas = el('canvas'), scroll = el('scroll'), selection = el('selection');
  let track, source, peaks, bpm, firstBeat, method, total, range, timeline, cursor = 0;
  let drag = null, preview = null, previewToken = 0, frame = 0, ticker = 0, saving = false;
  const clickNodes = new Set();
  const barTime = bar => boundarySeconds(bar, firstBeat, bpm);
  function setError(msg) { el('error').textContent = msg; }
  function updateCursor(value, follow = false) {
    if (!source) return;
    cursor = clamp(value, 0, timeline);
    el('cursor').textContent = timeText(cursor) + ' / ' + timeText(timeline);
    el('playhead').style.left = (cursor / timeline * 100) + '%';
    if (follow && Number(el('zoom').value) > 1) {
      const px = cursor / timeline * wave.clientWidth;
      if (px > scroll.scrollLeft + scroll.clientWidth - 24 || px < scroll.scrollLeft) {
        scroll.scrollLeft = px - scroll.clientWidth * .25;
      }
    }
  }
  function drawWave() {
    if (!source || !dialog.open) return;
    const width = Math.max(1, wave.clientWidth), height = 156;
    const ratio = Math.min(2, window.devicePixelRatio || 1, 15000 / width);
    canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#f2f5f7'; ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#e3e9ed'; ctx.fillRect(0, 0, width, 23);
    const waveMid = 89, half = 54;
    ctx.strokeStyle = '#c9d3d9'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, waveMid + .5); ctx.lineTo(width, waveMid + .5); ctx.stroke();
    if (peaks) {
      const audioWidth = width * source.duration / timeline;
      ctx.fillStyle = '#52758b';
      for (let x = 0; x < Math.min(width, Math.ceil(audioWidth)); x++) {
        const from = Math.min(peaks.positive.length - 1, Math.floor(x / audioWidth * peaks.positive.length));
        const end = Math.min(peaks.positive.length, Math.max(from + 1, Math.ceil((x + 1) / audioWidth * peaks.positive.length)));
        let lo = 0, hi = 0;
        for (let i = from; i < end; i++) { lo = Math.min(lo, peaks.negative[i]); hi = Math.max(hi, peaks.positive[i]); }
        ctx.fillRect(x, waveMid - hi * half, 1, Math.max(1, (hi - lo) * half));
      }
    }
    const spacing = barSeconds(bpm) / timeline * width;
    const stride = Math.max(1, Math.ceil(37 / spacing));
    ctx.font = '11px Arial, sans-serif';
    for (let bar = 0; bar <= total; bar++) {
      const x = barTime(bar) / timeline * width;
      if (bar % stride === 0 || bar === total) {
        ctx.fillStyle = '#53646f'; ctx.fillText(String(bar + 1), clamp(x + 3, 1, width - 27), 15);
      }
      ctx.strokeStyle = bar % stride === 0 ? '#a4b1b8aa' : '#acb9c433';
      ctx.beginPath(); ctx.moveTo(x + .5, 23); ctx.lineTo(x + .5, height); ctx.stroke();
    }
  }
  function renderRange() {
    const start = barTime(range.start), end = barTime(range.end);
    selection.querySelector('.loop-range-label').hidden = (end - start) / timeline * wave.clientWidth < 44;
    selection.style.left = (start / timeline * 100) + '%';
    selection.style.width = ((end - start) / timeline * 100) + '%';
    el('start-bar').value = range.start + 1; el('start-bar').max = total;
    el('end-bar').value = range.end + 1; el('end-bar').max = total + 1;
    el('start-seconds').value = secs(start); el('end-seconds').value = secs(end);
    el('duration').value = secs(end - start);
    el('range-label').textContent = describeRange(range);
    el('count').textContent = (range.end - range.start) + ' bars · ' + timeText(end - start);
    el('whole').disabled = range.start === 0 && range.end === total;
    el('first-beat').value = secs(firstBeat);
    el('first-beat').max = Math.max(0, source.duration - .001).toFixed(3);
    el('alignment-summary').textContent = ' · ' + secs(firstBeat) + ' s' + (method === 'auto' ? ' (auto)' : '');
    el('track-info').textContent = bpm + ' BPM · ' + total + ' bars';
    updateCursor(cursor);
  }
  function updateGrid() {
    const wasWhole = range.start === 0 && range.end === total;
    total = automaticLoopBars(source.duration, bpm, firstBeat);
    range = normalizeRange(wasWhole ? null : range, total);
    timeline = Math.max(source.duration, barTime(total));
    drawWave(); renderRange();
  }
  function setRange(next, keepPreview = false) {
    const normalized = normalizeRange(next, total);
    if (normalized.start !== range.start || normalized.end !== range.end) {
      if (!keepPreview) stopPreview();
      range = normalized;
    }
    renderRange(); setError('');
  }
  function setFirstBeat(value, nextMethod = 'manual') {
    stopPreview();
    if (!Number.isFinite(value) || value < 0 || value >= source.duration) {
      setError('First beat must be inside the audio file.'); renderRange(); return;
    }
    firstBeat = Math.round(value * 1000) / 1000;
    if (firstBeat >= source.duration) firstBeat = Math.max(0, Math.floor((source.duration - .001) * 1000) / 1000);
    method = nextMethod; setError('');
    updateGrid();
  }
  function stopPreview(keepCursor = true) {
    previewToken++;
    if (preview) {
      if (keepCursor) updateCursor(previewPosition());
      try { preview.node.stop(); } catch {}
      preview.node.disconnect(); preview.gain.disconnect();
      preview = null;
    }
    for (const n of clickNodes) { try { n.stop(); } catch {} }
    clickNodes.clear();
    clearInterval(ticker); cancelAnimationFrame(frame);
    ticker = frame = 0;
    el('play').textContent = '▶ Play from cursor';
    el('preview').textContent = '↻ Preview loop';
    el('stop').disabled = true;
  }
  function previewPosition() {
    if (!preview) return cursor;
    const elapsed = Math.max(0, preview.ctx.currentTime - preview.at);
    return preview.loop
      ? preview.from + (elapsed % preview.length)
      : Math.min(source.duration, preview.from + elapsed);
  }
  function tickPreview() {
    if (!preview) return;
    updateCursor(previewPosition(), true);
    frame = requestAnimationFrame(tickPreview);
  }
  function scheduleClick() {
    const p = preview;
    if (!p || !el('click').checked) return;
    const ctx = p.ctx, beatDuration = 60 / bpm;
    while (p.nextClick < ctx.currentTime + .12) {
      const when = p.nextClick, beat = p.nextBeat;
      p.nextClick += beatDuration; p.nextBeat++;
      if (when < ctx.currentTime || (!p.loop && when >= p.at + p.length)) continue;
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.value = beat % 4 === 0 ? 1450 : 930;
      gain.gain.setValueAtTime(.14, when); gain.gain.exponentialRampToValueAtTime(.0001, when + .035);
      osc.connect(gain); gain.connect(controller.mixer(ctx).click);
      clickNodes.add(osc);
      osc.onended = () => { clickNodes.delete(osc); osc.disconnect(); gain.disconnect(); };
      osc.start(when); osc.stop(when + .036);
    }
  }
  function resetClickSchedule() {
    const p = preview; if (!p) return;
    const t = Math.max(p.at, p.ctx.currentTime + .008), beatDuration = 60 / bpm;
    const index = Math.max(0, Math.ceil((p.from + t - p.at - firstBeat) / beatDuration - 1e-6));
    p.nextBeat = index;
    p.nextClick = p.at + firstBeat + index * beatDuration - p.from;
    scheduleClick();
  }
  async function startPreview(loop) {
    if (preview?.loop === loop) { stopPreview(); return; }
    stopPreview();
    const token = previewToken;
    const ctx = controller.context();
    if (!ctx?.createBufferSource) { setError('Audio preview is unavailable.'); return; }
    try {
      await ctx.resume();
      if (token !== previewToken || !dialog.open) return;
      const from = loop ? barTime(range.start) : cursor >= source.duration - .001 ? 0 : cursor;
      const buffer = loop ? makeLoopBuffer(ctx, source, firstBeat, bpm, range, true) : source;
      const node = ctx.createBufferSource(), gain = ctx.createGain();
      node.buffer = buffer; node.loop = loop; gain.gain.value = 1;
      node.connect(gain); gain.connect(controller.mixer(ctx).music);
      const length = loop ? buffer.duration : source.duration - from;
      const at = ctx.currentTime + .03;
      preview = { ctx, node, gain, loop, from, length, at, nextBeat: 0, nextClick: at };
      node.onended = () => { if (preview?.node === node) stopPreview(); };
      node.start(at, loop ? 0 : from);
      el(loop ? 'preview' : 'play').textContent = '❚❚ Pause preview';
      el('stop').disabled = false;
      resetClickSchedule(); ticker = setInterval(scheduleClick, 30);
      tickPreview(); setError('');
    } catch (e) { stopPreview(); setError('Could not preview audio: ' + e.message); }
  }
  function point(e) {
    const rect = wave.getBoundingClientRect();
    return clamp((e.clientX - rect.left) / rect.width * timeline, 0, timeline);
  }
  wave.addEventListener('pointerdown', e => {
    if (e.button !== 0 || saving) return;
    e.preventDefault();
    const t = point(e), raw = e.target.closest('[data-drag]')?.dataset.drag || 'new';
    const full = range.start === 0 && range.end === total;
    drag = { id: e.pointerId, mode: raw === 'move' && full ? 'new' : raw,
      initial: {...range}, origin: snapBar(t, firstBeat, bpm, total), x: e.clientX, moved: false };
    wave.setPointerCapture(e.pointerId);
  });
  wave.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    if (!drag.moved && Math.abs(e.clientX - drag.x) < 3) return;
    drag.moved = true;
    const b = snapBar(point(e), firstBeat, bpm, total);
    if (drag.mode === 'move') setRange(moveRange(drag.initial, b - drag.origin, total));
    else if (drag.mode === 'start' || drag.mode === 'end') setRange(resizeRange(drag.initial, drag.mode, b, total));
    else {
      const a = Math.min(b, drag.origin), z = Math.max(b, drag.origin);
      setRange({start: Math.min(a, total - 1), end: Math.max(z, Math.min(a + 1, total))});
    }
  });
  function endDrag(e) {
    if (drag?.id !== e.pointerId) return;
    if (!drag.moved && e.type === 'pointerup') {
      const playing = preview && !preview.loop;
      stopPreview(); updateCursor(point(e));
      if (playing) void startPreview(false);
    }
    drag = null;
    if (wave.hasPointerCapture(e.pointerId)) wave.releasePointerCapture(e.pointerId);
  }
  wave.addEventListener('pointerup', endDrag); wave.addEventListener('pointercancel', endDrag);
  const changeFields = {
    'start-bar': v => setRange(resizeRange(range, 'start', v - 1, total)),
    'end-bar': v => setRange(resizeRange(range, 'end', v - 1, total)),
    'start-seconds': v => setRange(resizeRange(range, 'start', snapBar(v, firstBeat, bpm, total), total)),
    'end-seconds': v => setRange(resizeRange(range, 'end', snapBar(v, firstBeat, bpm, total), total)),
    'duration': v => setRange(resizeRange(range, 'end', range.start + Math.round(v / barSeconds(bpm)), total)),
    'first-beat': v => setFirstBeat(v),
  };
  for (const [key, apply] of Object.entries(changeFields)) {
    const field = el(key);
    field.addEventListener('change', () => {
      if (field.value === '' || !Number.isFinite(field.valueAsNumber)) renderRange();
      else apply(field.valueAsNumber);
    });
    field.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); field.blur(); } });
  }
  el('zoom').addEventListener('change', () => {
    const center = cursor / timeline;
    wave.style.width = (Number(el('zoom').value) * 100) + '%';
    drawWave(); renderRange();
    scroll.scrollLeft = center * wave.clientWidth - scroll.clientWidth / 2;
  });
  el('whole').addEventListener('click', () => setRange({start:0,end:total}));
  el('play').addEventListener('click', () => void startPreview(false));
  el('preview').addEventListener('click', () => void startPreview(true));
  el('stop').addEventListener('click', () => stopPreview());
  el('click').addEventListener('change', () => {
    if (el('click').checked) resetClickSchedule();
    else { for (const n of clickNodes) { try { n.stop(); } catch {} } clickNodes.clear(); }
  });
  el('detect').addEventListener('click', () => {
    const estimate = estimateFirstBeat(source);
    setFirstBeat(estimate.seconds, 'auto');
    el('alignment-help').textContent = estimate.detected
      ? 'Clear leading silence detected. Estimated onset; verify with the preview metronome.'
      : 'No clear leading silence detected. Kept first beat at 0.000 s; verify with the preview metronome.';
  });
  el('zero').addEventListener('click', () => setFirstBeat(0));
  el('set-cursor').addEventListener('click', () => { const position = previewPosition(); setFirstBeat(position); });
  el('save').addEventListener('click', async () => {
    if (saving || !track) return;
    stopPreview(); setError('');
    const bars = range.end - range.start;
    if (bars > 512 || loopLength(bars, bpm) > 480) { setError('Choose a loop of at most 8 minutes (and 512 bars).'); return; }
    saving = true; el('save').disabled = true;
    try {
      const next = {...track, start:firstBeat, firstBeatMethod:method, autoLoop:true,
        loopRange: range.start === 0 && range.end === total ? null : {...range}, bars};
      await onSave(next);
      dialog.close();
    } catch (e) { setError('Could not save loop: ' + e.message); }
    finally { saving = false; el('save').disabled = false; }
  });
  const close = () => { if (!saving) dialog.close(); };
  el('cancel').addEventListener('click', close);
  dialog.querySelector('.backing-close').addEventListener('click', close);
  dialog.addEventListener('cancel', e => { if (saving) e.preventDefault(); });
  dialog.addEventListener('keydown', e => e.stopPropagation());
  dialog.addEventListener('close', () => { stopPreview(false); track = source = peaks = null; drag = null; });
  window.addEventListener('pagehide', () => stopPreview(false));
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(drawWave).observe(scroll);

  return { dialog, open() {
    if (!controller.source || !controller.track || !controller.selection) return false;
    track = controller.track; source = controller.source; bpm = track.bpm;
    firstBeat = track.start; method = track.firstBeatMethod || 'manual';
    range = {...controller.selection}; total = controller.totalBars;
    cursor = boundarySeconds(range.start, firstBeat, bpm);
    el('name').textContent = track.name; el('zoom').value = '1'; wave.style.width = '100%';
    el('alignment').open = false; el('click').checked = false;
    el('alignment-help').textContent = 'Automatic detection checks for clear leading silence. Use the preview metronome to verify the downbeat.';
    setError(''); peaks = waveformPeaks(source);
    dialog.showModal(); updateGrid(); scroll.scrollLeft = 0;
    return true;
  }};
}
