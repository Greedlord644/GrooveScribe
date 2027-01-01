import { detectAudioTempo,tempoDetectionMessage } from './backing_tempo_client.js?v=2';
import { automaticLoopBeats } from './backing_audio.js?v=15';
import { clamp, beatSeconds, barSeconds, boundarySeconds, beatLabel, durationLabel, normalizeRange, downbeatOrigin, validGridOrigin, GridAlignmentHistory,
  snapGridBeat, normalizeSnapped, normalizeFree, isOffGrid, resizeSnapped, moveSnapped, nearestBoundary, selectSnapped, previewPlan, previewLeadAudio, previewPositionAt, nextPreviewClick, describeRange, estimateFirstBeat, makeLoopBuffer, waveformPeaks, cutAudio, planTimelineCut, remapTempoRange, remapAfterCut } from './backing_range.js?v=10';
import { savedGrooves } from './backing_links.js?v=1';
import { constant_OUR_MIDI_METRONOME_1, constant_OUR_MIDI_METRONOME_NORMAL, constant_OUR_MIDI_VELOCITY_NORMAL } from './constants.js';

const secs = n => Number(n).toFixed(3);
const timeText = n => (n<0?'−':'')+Math.floor(Math.abs(n)/60)+':'+(Math.abs(n)%60).toFixed(2).padStart(5,'0');
const alignmentHelp='Shift the grid by whole beats. Click any downbeat and choose Make cursor beat 1 to align the entire track. Set Snap to Off for precise cursor positioning. Negative offsets add a silent pickup without changing the audio file.';

// At 16× and above every quarter-note label must fit, including on long tracks.
export function beatGridLayout(zoom, timeline, bpm, total, fullWidth=0) {
  const font=Math.min(15,Math.max(10,10+Math.log2(zoom)));
  const labelLength=String(Math.floor(total/4)+1).length+2;
  const minSpacing=Math.ceil(font*.7*labelLength+8);
  const minWidth=zoom>=16?Math.ceil(timeline/beatSeconds(bpm)*minSpacing*zoom/16):0;
  const spacing=beatSeconds(bpm)/timeline*Math.max(fullWidth,minWidth);
  return {font,minWidth,showAllBeats:zoom>=16||spacing>=font*3};
}

// The selected snap mode alone controls pointer seeks. Opening Align grid
// must not silently disable snapping.
export function snapCursorTime(seconds,firstBeat,bpm,total,step){
  if(step===0)return seconds;
  const beat=snapGridBeat((seconds-firstBeat)/beatSeconds(bpm),total,step);
  return boundarySeconds(beat,firstBeat,bpm);
}

export function createLoopEditor({ controller, onSave, onClose = () => {} }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'backing-dialog backing-loop-dialog';
  dialog.setAttribute('aria-labelledby', 'loop-title');
  dialog.innerHTML = `
    <div class="backing-heading"><h2 id="loop-title">Loop editor</h2><button type="button" class="backing-close" aria-label="Close">✕</button></div>
    <div class="loop-track-title"><strong data-loop="name"></strong>
      <div class="loop-tempo">
        <label>BPM <input data-loop="bpm" type="number" min="20" max="300" step="0.01" aria-label="Original BPM"></label>
        <button type="button" data-loop="detect-bpm">Detect BPM</button>
        <span data-loop="track-info"></span>
      </div>
    </div>
    <p class="backing-tempo-status" data-loop="tempo-status" role="status"></p>
    <div class="loop-wave-toolbar">
      <span data-loop="cursor" class="loop-cursor">0:00.00</span>
      <label>Snap <select data-loop="snap"><option value="4">Bar</option><option value="1">Quarter note</option><option value="0">Off</option></select></label>
      <label>Zoom <select data-loop="zoom"><option value="1">Fit</option><option value="2">2×</option><option value="4">4×</option><option value="8">8×</option><option value="16">16×</option><option value="32">32×</option><option value="64">64×</option><option value="128">128×</option><option value="256">256×</option></select></label>
      <button type="button" data-loop="align-toggle" aria-expanded="false">Align grid</button>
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
    <p class="loop-hint">Click to seek. Double-click to move the nearest loop boundary. Drag to select, move or resize.</p>
    <details class="loop-alignment" data-loop="alignment">
      <summary>Grid alignment <span data-loop="alignment-summary"></span></summary>
      <div class="loop-alignment-controls loop-grid-shift">
        <span class="loop-shift-label">Shift grid</span>
        <button type="button" data-loop="beat-left" title="Move all grid lines one quarter note earlier">← 1 beat</button>
        <button type="button" data-loop="beat-right" title="Move all grid lines one quarter note later">1 beat →</button>
        <button type="button" data-loop="undo-grid" title="Undo the last grid adjustment" disabled>Undo</button>
        <button type="button" data-loop="phase-cursor">Make cursor beat 1</button>
      </div>
      <div class="loop-alignment-controls">
        <label>Bar 1 offset (s) <input data-loop="first-beat" type="number" step="0.001"></label>
        <button type="button" data-loop="detect">Auto-detect onset</button>
        <button type="button" data-loop="set-cursor">Set bar 1 at cursor</button>
        <button type="button" data-loop="zero">Reset to 0</button>
      </div>
      <p class="backing-help" data-loop="alignment-help"></p>
    </details>
    <div class="loop-preview-controls">
      <button type="button" data-loop="play-start">↤ Play from start</button>
      <button type="button" data-loop="play-loop" title="Start at the loop boundary. Use Space to play or pause from the cursor.">▶ Play from Loop</button>
      <label><input type="checkbox" data-loop="click" checked> Preview metronome</label>
    </div>
    <div class="loop-range-heading"><strong data-loop="range-label"></strong><button type="button" data-loop="whole">Whole track</button></div>
    <div class="loop-fields" data-loop="beat-fields">
      <div class="loop-boundary"><label>Start bar <input data-loop="start-bar" type="number" min="1" step="1"></label>
      <label>Beat <select data-loop="start-beat"><option>1</option><option>2</option><option>3</option><option>4</option></select></label></div>
      <div class="loop-boundary"><label>End bar <input data-loop="end-bar" type="number" min="1" step="1"></label>
      <label>Beat <select data-loop="end-beat"><option>1</option><option>2</option><option>3</option><option>4</option></select></label></div>
    </div>
    <div class="loop-fields" data-loop="time-fields" hidden>
      <label>Start time (s) <input data-loop="start-time" type="number" step="0.001" min="0"></label>
      <label>End time (s) <input data-loop="end-time" type="number" step="0.001" min="0"></label>
    </div>
    <p class="backing-help" data-loop="off-grid-warning" hidden>Off-grid loops may not stay aligned with the groove on every repeat. For rhythmic practice, align the first beat and use Bar or Quarter note snap.</p>
    <div class="loop-edit-actions"><button type="button" class="loop-cut" data-loop="cut">Delete selected audio</button><button type="button" data-loop="undo-cut" disabled>Undo cut</button><span data-loop="cut-info"></span></div>
    <div class="loop-preset-fields">
      <label>Loop name (optional) <input data-loop="preset-name" type="text" maxlength="80" placeholder="e.g. Chorus fill"></label>
      <label>Link to saved groove <select data-loop="link-groove"><option value="">No new link</option></select></label>
    </div>
    <p class="backing-status" data-loop="error" data-error="true" role="status"></p>
    <div class="backing-actions"><button type="button" data-loop="cancel">Cancel</button><button type="button" class="backing-done" data-loop="save">Save loop</button></div>`;
  document.body.append(dialog);
  const el = key => dialog.querySelector('[data-loop="' + key + '"]');
  const wave = el('wave'), canvas = el('canvas'), scroll = el('scroll'), selection = el('selection');
  let track, source, peaks, bpm, firstBeat, method, total, range, timeline, cursor = 0;
  let presets=[],cuts=[],activePreset=null,undoCut=null,saved=false,gridHistory=new GridAlignmentHistory();
  let lastClick = null, tempoDetector=null;
  let drag = null, preview = null, previewStarting=false, previewToken = 0, frame = 0, ticker = 0, saving = false;
  const clickNodes = new Set();
  const beatTime = beat => boundarySeconds(beat, firstBeat, bpm);
  // Audio coordinates remain absolute. Only the displayed axis is extended
  // to the left when the aligned bar 1 needs a virtual silent pickup.
  const axisStart=()=>Math.min(0,firstBeat);
  const axisSpan=()=>timeline-axisStart();
  const axisFraction=t=>(t-axisStart())/axisSpan();
  const axisTime=f=>axisStart()+f*axisSpan();
  wave.tabIndex=0;
  const focusEditor=()=>wave.focus({preventScroll:true});
  function setError(msg) { el('error').textContent = msg; }
  function updateCursor(value, follow = false) {
    if (!source) return;
    cursor = clamp(value, axisStart(), timeline);
    const beat=Math.max(0,Math.floor((cursor-firstBeat)/beatSeconds(bpm)+1e-7));
    el('cursor').textContent = (cursor < firstBeat-.001 ? 'Before 1.1' : 'Bar '+(Math.floor(beat/4)+1)+' · Beat '+(beat%4+1)) + '  ·  ' + timeText(cursor) + ' / ' + timeText(timeline);
    el('playhead').style.left = (axisFraction(cursor)*100) + '%';
    if (follow && Number(el('zoom').value) > 1) {
      const px = axisFraction(cursor)*wave.getBoundingClientRect().width;
      if (px > scroll.scrollLeft + scroll.clientWidth - 24 || px < scroll.scrollLeft) {
        scroll.scrollLeft = px - scroll.clientWidth * .25;
      }
    }
  }
  function updateWaveWidth() {
    const zoom=Number(el('zoom').value);
    const {minWidth}=beatGridLayout(zoom,axisSpan(),bpm,total);
    wave.style.width=(zoom*100)+'%';
    wave.style.minWidth=minWidth?minWidth+'px':'';
  }
  function drawWave() {
    if(!source||!dialog.open)return;
    const fullWidth=Math.max(1,wave.getBoundingClientRect().width);
    const offset=scroll.scrollLeft,width=Math.max(1,Math.min(scroll.clientWidth,fullWidth-offset)),height=156;
    const ratio=Math.min(2,window.devicePixelRatio||1);
    // Only the visible portion is drawn. At large zoom a huge canvas would
    // be blurry or exceed the browser's maximum bitmap size.
    canvas.style.left=offset+'px';canvas.style.width=width+'px';
    canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
    const ctx=canvas.getContext('2d');if(!ctx)return;
    ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
    ctx.fillStyle='#f2f5f7';ctx.fillRect(0,0,width,height);
    ctx.fillStyle='#e3e9ed';ctx.fillRect(0,0,width,23);
    const waveMid=89,half=54;
    ctx.strokeStyle='#c9d3d9';ctx.beginPath();ctx.moveTo(0,waveMid+.5);ctx.lineTo(width,waveMid+.5);ctx.stroke();
    if(peaks){
      const audioStart=axisFraction(0)*fullWidth,audioWidth=fullWidth*source.duration/axisSpan();
      if(audioStart>0){
        ctx.fillStyle='#d5dee4';
        ctx.fillRect(Math.max(0,-offset),23,Math.max(0,Math.min(width,audioStart-offset)),height-23);
      }
      ctx.fillStyle='#52758b';
      for(let x=Math.max(0,Math.floor(audioStart-offset));x<width&&offset+x<audioStart+audioWidth;x++){
        const from=clamp(Math.floor((offset+x-audioStart)/audioWidth*peaks.positive.length),0,peaks.positive.length-1);
        const end=Math.min(peaks.positive.length,Math.max(from+1,Math.ceil((offset+x+1-audioStart)/audioWidth*peaks.positive.length)));
        let lo=0,hi=0;
        for(let i=from;i<end;i++){lo=Math.min(lo,peaks.negative[i]);hi=Math.max(hi,peaks.positive[i]);}
        ctx.fillRect(x,waveMid-hi*half,1,Math.max(1,(hi-lo)*half));
      }
    }
    const spacing=beatSeconds(bpm)/axisSpan()*fullWidth;
    const {font,showAllBeats:beatLabels}=beatGridLayout(Number(el('zoom').value),axisSpan(),bpm,total,fullWidth);
    const barStride=Math.max(1,Math.ceil(43/(spacing*4)));
    ctx.font=font+'px Arial, sans-serif';
    const first=Math.max(0,Math.floor((axisTime(offset/fullWidth)-firstBeat)/beatSeconds(bpm)));
    const last=Math.min(total,Math.ceil((axisTime((offset+width)/fullWidth)-firstBeat)/beatSeconds(bpm)));
    for(let beat=first;beat<=last;beat++){
      const x=axisFraction(beatTime(beat))*fullWidth-offset,bar=beat%4===0;
      if(beatLabels||(bar&&(beat/4)%barStride===0)){
        ctx.fillStyle=bar?'#385361':'#71838e';ctx.fillText(beatLabel(beat),x+3,17);
      }
      ctx.strokeStyle=bar?'#8297a5bc':'#b4c3cd70';
      ctx.beginPath();ctx.moveTo(x,23);ctx.lineTo(x,height);ctx.stroke();
    }
  }
  function renderRange() {
    const start = beatTime(range.start), end = beatTime(range.end);
    selection.querySelector('.loop-range-label').hidden = (end - start) / axisSpan() * wave.clientWidth < 44;
    selection.style.left = (axisFraction(start)*100) + '%';
    selection.style.width = ((end - start) / axisSpan() * 100) + '%';
    for(const side of ['start','end']){
      const beat=range[side];
      el(side+'-bar').value=Math.floor(beat/4)+1;
      el(side+'-bar').max=Math.floor(total/4)+1;
      el(side+'-beat').value=String(Math.floor(beat)%4+1);
      el(side+'-time').value=secs(beatTime(beat));
      el(side+'-time').min=secs(firstBeat);
      el(side+'-time').max=secs(beatTime(total));
      el(side+'-beat').disabled=snapStep()===4;
    }
    el('range-label').textContent=describeRange(range);
    el('beat-fields').hidden=snapStep()===0;
    el('time-fields').hidden=snapStep()!==0;
    el('off-grid-warning').hidden=!isOffGrid(range);
    el('whole').disabled=range.start===0&&range.end===total;
    el('cut').disabled=range.end-range.start>=total;
    el('undo-cut').disabled=!undoCut;
    el('cut-info').textContent=cuts.length ? cuts.length+' '+(cuts.length===1?'cut':'cuts')+' applied' : '';
    el('first-beat').value = secs(firstBeat);
    el('first-beat').min = (-barSeconds(bpm)).toFixed(6);
    el('first-beat').max = Math.max(0, source.duration - .001).toFixed(3);
    el('undo-grid').disabled=!gridHistory.available;
    for(const [key,delta] of [['beat-left',-beatSeconds(bpm)],['beat-right',beatSeconds(bpm)]]){
      el(key).disabled=!validGridOrigin(firstBeat+delta,source.duration,bpm);
    }
    el('alignment-summary').textContent = ' · ' + secs(firstBeat) + ' s' + (firstBeat<0?' (silent pickup)':method==='auto'?' (auto)':'');
    el('bpm').value=String(bpm);
    el('track-info').textContent = durationLabel(total);
    updateCursor(cursor);
  }
  function updateGrid() {
    const wasWhole = range.start === 0 && range.end === total;
    total = automaticLoopBeats(source.duration, bpm, firstBeat);
    range = normalizeRange(wasWhole ? null : range, total);
    el('snap').options[0].disabled=total<4;
    if(total<4&&snapStep()===4)el('snap').value='1';
    if(!wasWhole&&snapStep()>0)range=normalizeSnapped(range,total,snapStep());
    timeline = Math.max(source.duration, beatTime(total));
    updateWaveWidth(); drawWave(); renderRange();
  }
  function setRange(next, keepPreview = false) {
    const step=snapStep();
    const whole=next.start===0&&next.end===total;
    const normalized=step===0?normalizeFree(next,total):whole?{start:0,end:total}:normalizeSnapped(next,total,step);
    if (normalized.start !== range.start || normalized.end !== range.end) {
      if (!keepPreview) stopPreview();
      range = normalized;
    }
    renderRange(); setError('');
  }
  function setFirstBeat(value, nextMethod = 'manual', keepPosition = false) {
    if(saving)return;
    if (!validGridOrigin(value,source.duration,bpm)) {
      setError('Bar 1 must be inside the audio file or up to one bar before it.'); renderRange(); return;
    }
    const playing=!!preview||previewStarting;
    stopPreview();
    const position=cursor;
    const nextOrigin=Math.abs(value)<1e-7?0:value;
    if(Math.abs(nextOrigin-firstBeat)>1e-9)gridHistory.record({firstBeat,method,total,range,presets,bpm,snap:el('snap').value});
    firstBeat=nextOrigin;
    method=nextMethod;setError('');
    updateGrid();presets=presets.map(p=>({...p,range:normalizeRange(p.range,total)}));
    updateCursor(keepPosition?(playing?position:snappedCursor(position)):firstBeat,true);
    lastClick=null;
    if(playing&&keepPosition)void startPreview();
  }
  function undoGrid(){
    if(saving||!gridHistory.available)return;
    stopTempoDetection(true);
    const playing=!!preview||previewStarting;
    stopPreview();
    const position=cursor;
    const old=gridHistory.undo();
    ({firstBeat,method,total,range,presets}=old);
    if(Number.isFinite(old.bpm))bpm=old.bpm;
    el('snap').value=old.snap;
    updateGrid();
    updateCursor(playing?position:snappedCursor(position),true);
    lastClick=null;setError('');
    el('alignment-help').textContent=alignmentHelp;
    focusEditor();
    if(playing)void startPreview();
  }
  function updateTempoButtons(){
    el('detect-bpm').disabled=saving||!!tempoDetector;
    el('save').disabled=saving||!!tempoDetector;
  }
  function stopTempoDetection(clear=false){
    if(tempoDetector){tempoDetector.abort();tempoDetector=null;}
    if(clear)el('tempo-status').textContent='';
    updateTempoButtons();
  }
  function setBpm(value){
    if(saving||!source)return false;
    const next=Math.round(Number(value)*100)/100;
    if(!Number.isFinite(next)||next<20||next>300){
      setError('Enter BPM between 20 and 300.');el('bpm').value=String(bpm);return false;
    }
    if(next===bpm){el('bpm').value=String(bpm);return true;}
    const playing=!!preview||previewStarting;
    stopPreview();
    const position=cursor,oldBpm=bpm,oldOrigin=firstBeat,oldTotal=total;
    gridHistory.record({firstBeat,method,total,range,presets,bpm,snap:el('snap').value});
    const nextOrigin=Math.max(firstBeat,-barSeconds(next));
    const nextTotal=automaticLoopBeats(source.duration,next,nextOrigin);
    range=remapTempoRange(range,oldBpm,next,oldOrigin,nextOrigin,oldTotal,nextTotal,snapStep());
    presets=presets.map(p=>({...p,range:remapTempoRange(p.range,oldBpm,next,oldOrigin,nextOrigin,oldTotal,nextTotal)}));
    bpm=next;firstBeat=nextOrigin;total=nextTotal;
    updateGrid();
    updateCursor(playing?position:snappedCursor(position),true);lastClick=null;setError('');
    if(playing)void startPreview();
    return true;
  }
  async function detectEditorBpm(){
    if(saving||!source)return;
    stopTempoDetection();
    const task=new AbortController(),workingSource=source;
    tempoDetector=task;updateTempoButtons();
    el('tempo-status').textContent='Detecting BPM…';
    try{
      const result=await detectAudioTempo(workingSource,task.signal);
      if(tempoDetector!==task||workingSource!==source||!dialog.open)return;
      if(Number.isFinite(result.bpm))setBpm(result.bpm);
      el('tempo-status').textContent=tempoDetectionMessage(result);
    }catch(error){
      if(tempoDetector===task)el('tempo-status').textContent='Could not detect BPM. Enter BPM manually.';
    }finally{
      if(tempoDetector===task){tempoDetector=null;updateTempoButtons();}
    }
  }
  function shiftGrid(delta){
    setFirstBeat(firstBeat+delta,'manual',true);
    el('alignment-help').textContent=alignmentHelp;
    focusEditor();
  }
  function stopPreview(keepCursor = true) {
    previewToken++;previewStarting=false;
    if (preview) {
      if (keepCursor) updateCursor(previewPosition());
      for(const node of preview.nodes){try{node.stop();}catch{} node.disconnect();}
      preview.gain.disconnect();
      preview = null;
    }
    for (const n of clickNodes) { try { n.stop(); } catch {} }
    clickNodes.clear();
    clearInterval(ticker); cancelAnimationFrame(frame);
    ticker = frame = 0;
  }
  function previewPosition() {
    if (!preview) return cursor;
    return previewPositionAt(preview,preview.ctx.currentTime-preview.at);
  }
  function tickPreview() {
    if (!preview) return;
    updateCursor(previewPosition(), true);
    frame = requestAnimationFrame(tickPreview);
  }
  function scheduleClick() {
    const p=preview;
    if(!p||!el('click').checked)return;
    const ctx=p.ctx;
    while(p.at+p.nextClick.elapsed<ctx.currentTime+.12){
      const when=p.at+p.nextClick.elapsed, beat=p.nextClick.beat;
      p.nextClick=nextPreviewClick(p,p.nextClick.elapsed+.0001,firstBeat,bpm,range);
      if(when<ctx.currentTime)continue;
      // Use exactly the same samples and velocity as GrooveScribe, routed
      // through the existing metronome volume bus.
      const midi=globalThis.MIDI;
      const note=beat%4===0?constant_OUR_MIDI_METRONOME_1:constant_OUR_MIDI_METRONOME_NORMAL;
      const sample=midi?.noteOn?.(9,note,constant_OUR_MIDI_VELOCITY_NORMAL,when,true);
      if(sample&&typeof sample.stop==='function'){
        clickNodes.add(sample);
        sample.addEventListener?.('ended',()=>clickNodes.delete(sample),{once:true});
      } else {
        const osc=ctx.createOscillator(),gain=ctx.createGain();
        osc.frequency.value=beat%4===0?1450:930;
        gain.gain.setValueAtTime(.8,when);gain.gain.exponentialRampToValueAtTime(.0001,when+.035);
        osc.connect(gain);gain.connect(controller.mixer(ctx).click);
        clickNodes.add(osc);osc.onended=()=>{clickNodes.delete(osc);osc.disconnect();gain.disconnect();};
        osc.start(when);osc.stop(when+.036);
      }
    }
  }
  function resetClickSchedule(){
    const p=preview;if(!p)return;
    p.nextClick=nextPreviewClick(p,Math.max(0,p.ctx.currentTime+.008-p.at),firstBeat,bpm,range);
    scheduleClick();
  }
  async function startPreview(){
    if(preview||previewStarting){stopPreview();return;}
    stopPreview();const token=previewToken,ctx=controller.context();
    if(!ctx?.createBufferSource){setError('Audio preview is unavailable.');return;}
    previewStarting=true;
    try{
      await ctx.resume();
      if(token!==previewToken||!dialog.open)return;
      previewStarting=false;
      const from=beatTime(range.start),end=beatTime(range.end);
      const buffer=makeLoopBuffer(ctx,source,firstBeat,bpm,range,true);
      const plan=previewPlan(cursor,from,end,source.duration,buffer.duration,axisStart());
      const node=ctx.createBufferSource(),gain=ctx.createGain(),at=ctx.currentTime+.035;
      node.buffer=buffer;node.loop=true;node.loopStart=0;node.loopEnd=buffer.duration;
      gain.gain.value=1;node.connect(gain);gain.connect(controller.mixer(ctx).music);
      const nodes=[node];preview={ctx,nodes,gain,...plan,at,nextClick:null};
      const leadPart=previewLeadAudio(plan,source.duration);
      if(leadPart){
        const lead=ctx.createBufferSource();lead.buffer=source;lead.connect(gain);nodes.push(lead);
        lead.start(at+leadPart.delay,leadPart.offset,leadPart.duration);
      }
      node.start(at+plan.leadDuration,plan.loopOffset);
      resetClickSchedule();ticker=setInterval(scheduleClick,30);tickPreview();setError('');
    }catch(e){if(token===previewToken){stopPreview();setError('Could not preview audio: '+e.message);}}
  }
  function point(e) {
    const rect = wave.getBoundingClientRect();
    return axisTime(clamp((e.clientX-rect.left)/rect.width,0,1));
  }
  const fractionalBeat=t=>(t-firstBeat)/beatSeconds(bpm);
  const snapStep=()=>Number(el('snap').value);
  const snapAt=t=>snapGridBeat(fractionalBeat(t),total,snapStep());
  const snappedCursor=t=>snapCursorTime(t,firstBeat,bpm,total,snapStep());
  wave.addEventListener('pointerdown', e=>{
    if(e.button!==0||saving)return;
    e.preventDefault();focusEditor();
    const t=point(e),raw=e.target.closest('[data-drag]')?.dataset.drag||'new';
    const full=range.start===0&&range.end===total;
    drag={id:e.pointerId,mode:raw==='move'&&full?'new':raw,initial:{...range},
      origin:snapAt(t),initialFloat:fractionalBeat(t),
      grab:raw==='start'||raw==='end'?range[raw]-fractionalBeat(t):0,x:e.clientX,moved:false};
    wave.setPointerCapture(e.pointerId);
  });
  function dragTo(e){
    if(drag?.id!==e.pointerId)return;
    if(!drag.moved&&Math.abs(e.clientX-drag.x)<2)return;
    drag.moved=true;
    const view=scroll.getBoundingClientRect();
    if(Number(el('zoom').value)>1){if(e.clientX>view.right-20)scroll.scrollLeft+=16;else if(e.clientX<view.left+20)scroll.scrollLeft-=16;}
    const f=fractionalBeat(point(e)),b=snapAt(point(e)),step=snapStep();
    if(drag.mode==='move')setRange(moveSnapped(drag.initial,drag.initial.start+f-drag.initialFloat,total,step));
    else if(drag.mode==='start'||drag.mode==='end')setRange(resizeSnapped(drag.initial,drag.mode,f+drag.grab,total,step));
    else setRange(selectSnapped(drag.origin,b,total,step));
  }
  wave.addEventListener('pointermove',dragTo);
  function endDrag(e){
    if(drag?.id!==e.pointerId)return;
    if(e.type==='pointerup'){
      dragTo(e);
      if(!drag.moved){
        const playing=!!preview||previewStarting;
        const t=point(e),now=performance.now();
        const double=lastClick && now-lastClick.at<420 && Math.abs(e.clientX-lastClick.x)<8 && Math.abs(e.clientY-lastClick.y)<8;
        stopPreview();
        if(double){
          lastClick=null;
          const side=nearestBoundary(range,fractionalBeat(t));
          setRange(resizeSnapped(range,side,fractionalBeat(t),total,snapStep()));
          updateCursor(beatTime(range[side]));
        }else{
          lastClick={at:now,x:e.clientX,y:e.clientY};
          updateCursor(snappedCursor(t));
        }
        if(playing)void startPreview();
      }else lastClick=null;
    }else lastClick=null;
    drag=null;
    if(wave.hasPointerCapture(e.pointerId))wave.releasePointerCapture(e.pointerId);
  }
  wave.addEventListener('pointerup', endDrag); wave.addEventListener('pointercancel', endDrag);
  for(const side of ['start','end']){
    const bar=el(side+'-bar'),beat=el(side+'-beat');
    const apply=()=>{if(!Number.isFinite(bar.valueAsNumber)){renderRange();return;}
      setRange(resizeSnapped(range,side,(Math.round(bar.valueAsNumber)-1)*4+Number(beat.value)-1,total,snapStep()));};
    bar.addEventListener('change',apply);beat.addEventListener('change',apply);
    bar.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();bar.blur();}});
  }
  for(const side of ['start','end']){
    const field=el(side+'-time');
    field.addEventListener('change',()=>{
      if(!Number.isFinite(field.valueAsNumber)){renderRange();return;}
      setRange(resizeSnapped(range,side,fractionalBeat(field.valueAsNumber),total,0));
    });
    field.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();field.blur();}});
  }
  const firstField=el('first-beat');
  firstField.addEventListener('change',()=>setFirstBeat(firstField.valueAsNumber));
  firstField.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();firstField.blur();}});
  const bpmField=el('bpm');
  bpmField.addEventListener('input',()=>stopTempoDetection(true));
  bpmField.addEventListener('change',()=>setBpm(bpmField.valueAsNumber));
  bpmField.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();bpmField.blur();focusEditor();}});
  el('detect-bpm').addEventListener('click',()=>void detectEditorBpm());
  el('zoom').addEventListener('change', () => {
    const center = axisFraction(cursor);
    updateWaveWidth();
    scroll.scrollLeft = center * wave.clientWidth - scroll.clientWidth / 2;
    drawWave(); renderRange(); focusEditor(); lastClick=null;
  });
  el('snap').addEventListener('change',()=>{
    if(snapStep()>0&&!(range.start===0&&range.end===total))setRange(normalizeSnapped(range,total,snapStep()));
    else renderRange();
    if(!preview&&!previewStarting)updateCursor(snappedCursor(cursor),true);
    focusEditor();lastClick=null;
  });
  el('whole').addEventListener('click', () => {setRange({start:0,end:total});focusEditor();});
  function playFrom(position,fromStart=false){
    if(saving)return;
    stopPreview(false);
    if(fromStart)scroll.scrollLeft=0;
    updateCursor(position,true);
    lastClick=null;focusEditor();
    void startPreview();
  }
  el('play-start').addEventListener('click',()=>playFrom(axisStart(),true));
  el('play-loop').addEventListener('click',()=>playFrom(beatTime(range.start)));
  el('click').addEventListener('change', () => {
    if (el('click').checked) resetClickSchedule();
    else { for (const n of clickNodes) { try { n.stop(); } catch {} } clickNodes.clear(); }
  });
  el('align-toggle').addEventListener('click',()=>{
    el('alignment').open=!el('alignment').open;
    focusEditor();
  });
  el('alignment').addEventListener('toggle',()=>el('align-toggle').setAttribute('aria-expanded',String(el('alignment').open)));
  el('detect').addEventListener('click', () => {
    const estimate = estimateFirstBeat(source);
    if(estimate.detected)setFirstBeat(estimate.seconds, 'auto');
    el('alignment-help').textContent = estimate.detected
      ? 'Clear leading silence detected. Estimated onset; verify with the preview metronome.'
      : 'No clear onset detected. Existing first beat kept; use the cursor to align manually.';
  });
  el('beat-left').addEventListener('click',()=>shiftGrid(-beatSeconds(bpm)));
  el('beat-right').addEventListener('click',()=>shiftGrid(beatSeconds(bpm)));
  el('undo-grid').addEventListener('click',undoGrid);
  el('phase-cursor').addEventListener('click',()=>{
    setFirstBeat(downbeatOrigin(previewPosition(),bpm),'manual',true);
    el('alignment-help').textContent=alignmentHelp;focusEditor();
  });
  el('zero').addEventListener('click', () => setFirstBeat(0));
  el('set-cursor').addEventListener('click', () => { const position = previewPosition(); setFirstBeat(position); });
  el('cut').addEventListener('click',()=>{
    if(saving||range.end-range.start>=total)return;
    if(!window.confirm('Delete '+describeRange(range)+' from this track? Saved loops will be adjusted; loops fully inside the cut will be removed. You can undo before saving.'+(isOffGrid({start:0,end:range.end-range.start})?' This cut is not a whole number of beats and will shift the following music off the grid.':'')))return;
    stopTempoDetection(true);stopPreview();
    try{
      const plan=planTimelineCut(firstBeat,bpm,range,source.duration);
      const nextSource=plan.audioCut?cutAudio(controller.context(),source,plan.audioCut):source;
      const nextTotal=automaticLoopBeats(nextSource.duration,bpm,plan.firstBeat);
      const nextPresets=presets.map(p=>({...p,range:remapAfterCut(p.range,range,nextTotal)})).filter(p=>p.range);
      // A cut creates a new timeline. Undo cut also restores the prior grid
      // history; grid-only undo must not apply pre-cut coordinates to new audio.
      undoCut={source,presets,cuts,range:{...range},activePreset,name:el('preset-name').value,
        cursor,firstBeat,method,bpm,gridHistory,snap:el('snap').value};
      gridHistory=new GridAlignmentHistory();
      source=nextSource;
      if(plan.audioCut)cuts=[...cuts,plan.audioCut];
      if(plan.virtual>0){firstBeat=plan.firstBeat;method='manual';}
      presets=nextPresets;
      activePreset=null;el('preset-name').value='';el('link-groove').value='';
      total=nextTotal;range={start:0,end:total};cursor=Math.min(plan.cursor,beatTime(total));
      peaks=waveformPeaks(source);updateGrid();setError('');
    }catch(e){setError(e.message);}
  });
  el('undo-cut').addEventListener('click',()=>{
    if(!undoCut||saving)return;stopTempoDetection(true);stopPreview();
    ({source,presets,cuts,range,activePreset,cursor,firstBeat,method,bpm,gridHistory}=undoCut);
    el('snap').value=undoCut.snap;
    el('preset-name').value=undoCut.name;undoCut=null;
    total=automaticLoopBeats(source.duration,bpm,firstBeat);
    peaks=waveformPeaks(source);updateGrid();setError('');
  });
  el('save').addEventListener('click', async () => {
    if(saving||tempoDetector||!track)return;
    stopPreview();setError('');
    const beats=range.end-range.start,name=el('preset-name').value.trim(),grooveId=el('link-groove').value;
    if(beats>2048||beats*60/bpm>480){setError('Choose a loop of at most 8 minutes (and 512 bars).');return;}
    if(isOffGrid(range)&&!window.confirm('This loop starts or ends off the beat grid. It may not stay aligned with the groove or metronome on repeat. Save it anyway?'))return;
    if(grooveId&&!name){setError('Enter a loop name before linking a groove.');return;}
    let selectedId=null,nextPresets=presets;
    if(name){
      const existing=presets.find(p=>p.name.toLocaleLowerCase()===name.toLocaleLowerCase());
      if(existing&&existing.id!==activePreset&&!window.confirm('Update saved loop "'+existing.name+'"?'))return;
      selectedId=existing?.id||crypto.randomUUID();
      const p={id:selectedId,name,range:{...range}};
      nextPresets=existing?presets.map(x=>x.id===p.id?p:x):[...presets,p];
    }
    saving=true;updateTempoButtons();
    try{
      const next={...track,bpm,start:firstBeat,firstBeatMethod:method,rangeVersion:2,autoLoop:true,snapMode:snapStep(),
        loopRange:range.start===0&&range.end===total?null:{...range},bars:beats/4,beats,
        presets:nextPresets,activeLoopId:selectedId,cuts};
      await onSave(next,source,grooveId);
      saved=true;dialog.close();
    }catch(e){setError('Could not save loop: '+e.message);}
    finally{saving=false;updateTempoButtons();}
  });
  const close = () => { if (!saving) dialog.close(); };
  el('cancel').addEventListener('click', close);
  dialog.querySelector('.backing-close').addEventListener('click', close);
  dialog.addEventListener('cancel', e => { if (saving) e.preventDefault(); });
  // Window capture runs even if a native select loses focus to the body.
  // Never send the preview shortcut to the background MIDI transport.
  window.addEventListener('keydown',e=>{
    if(!dialog.open || !(e.code==='Space'||e.key===' '))return;
    e.stopImmediatePropagation();
    const target=e.target;
    if(target instanceof Element && (target.matches('input:not([type=checkbox]):not([type=button]):not([type=range]):not([type=submit]),textarea')||target.isContentEditable))return;
    e.preventDefault();
    if(!e.repeat&&!saving)void startPreview();
  },true);
  el('preset-name').addEventListener('keydown',e=>{
    if(e.key==='Enter'){e.preventDefault();focusEditor();}
  });
  dialog.addEventListener('keydown', e=>e.stopPropagation());
  dialog.addEventListener('close', () => { stopTempoDetection(true);stopPreview(false); track = source = peaks = null; drag = undoCut = lastClick = null; gridHistory=new GridAlignmentHistory(); onClose(saved); });
  window.addEventListener('pagehide', () => {stopTempoDetection();stopPreview(false);});
  scroll.addEventListener('scroll',drawWave,{passive:true});
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(drawWave).observe(scroll);

  return { dialog, open({ importing=false }={}) {
    if (!controller.source || !controller.track || !controller.selection) return false;
    track = controller.track; source = controller.source; bpm = track.bpm;
    firstBeat = track.start; method = track.firstBeatMethod || 'manual';
    range = {...controller.selection}; total = controller.totalBeats;
    presets=(track.presets||[]).map(p=>({...p,range:{...p.range}}));
    cuts=(track.cuts||[]).slice();activePreset=track.activeLoopId||null;undoCut=null;saved=false;gridHistory=new GridAlignmentHistory();
    el('preset-name').value=presets.find(p=>p.id===activePreset)?.name||'';
    const picker=el('link-groove');picker.replaceChildren(new Option('No new link',''));
    for(const g of savedGrooves())picker.add(new Option(g.name,g.id));
    el('save').textContent=importing?'Save track':'Save loop';
    dialog.querySelector('#loop-title').textContent=importing?'Edit imported track':'Loop editor';
    cursor = boundarySeconds(range.start, firstBeat, bpm);
    el('name').textContent = track.name; el('zoom').value = '1'; el('snap').value = isOffGrid(range)||track.snapMode===0?'0':total<4||track.snapMode===1||(range.start%4!==0 || (range.end%4!==0 && !(range.start===0&&range.end===total)))?'1':'4'; lastClick=null; wave.style.width = '100%';
    el('alignment').open = false; el('click').checked = true;stopTempoDetection(true);
    el('alignment-help').textContent = alignmentHelp;
    setError(''); peaks = waveformPeaks(source);
    dialog.showModal(); updateGrid(); scroll.scrollLeft = 0; focusEditor();
    return true;
  }};
}
