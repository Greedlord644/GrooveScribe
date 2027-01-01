import { initialExpandedSection, trackPickerLabel } from '../js/backing_track_picker.js';
import { describe, expect, it } from 'vitest';
import { BUILTIN_TRACKS, GrooveBackingClock, mod, trackBeats, loopLength, BackingAudio, clampVolume, automaticLoopBeats, automaticLoopBars } from '../js/backing_audio.js';
import { downbeatOrigin, validGridOrigin, GridAlignmentHistory, remapTempoRange, planTimelineCut, makeLoopBuffer, previewLeadAudio, snapGridBeat, normalizeSnapped, normalizeFree, isOffGrid, previewPlan, previewPositionAt, nextPreviewClick, resizeSnapped, moveSnapped, selectSnapped, nearestBoundary, normalizeRange, snapBeat, boundarySeconds, moveRange, resizeRange, estimateFirstBeat, beatLabel, describeRange, migrateRange, previousOddBarPhase, cutAudio, applyCuts, remapAfterCut } from '../js/backing_range.js';
import { normalizeMusic, softPeak } from '../js/backing_normalize.js';
import { readBackingLinks, linkBacking, unlinkBacking, updateBackingLinkNames, removeBackingLinks } from '../js/backing_links.js';
import { stretchLoop } from '../js/backing_stretch.js';
import { startCursor, advanceCursor, resumeCursor, EXERCISES } from '../js/stick_control_data.js';
import { ACCENT_EXERCISES } from '../js/akcenty_data.js';

function audioFixture(length, sampleRate=1000, fn=()=>.5) {
  const pcm=Float32Array.from({length},(_,i)=>fn(i));
  return {duration:length/sampleRate,length,sampleRate,numberOfChannels:1,getChannelData:()=>pcm};
}
function fakeContext(decoded) {
  return {
    decodeAudioData:async()=>decoded,
    createBuffer:(channels,length,rate)=>{const data=Array.from({length:channels},()=>new Float32Array(length));
      return {duration:length/rate,length,sampleRate:rate,numberOfChannels:channels,getChannelData:c=>data[c]};}
  };
}
const file={arrayBuffer:async()=>new ArrayBuffer(1)};
const noNormalization=buffer=>({buffer,gainDb:0});

describe('backing track beat clock',()=>{
  const batch=(bpm,requestedMs=0,offsetMs=0,countIn=false)=>({bpm,requestedMs,offsetMs,countIn,durationMs:4*60/bpm*1000+.5});
  it('starts on the first beat after count-in and carries music beyond a one-bar groove',()=>{
    const clock=new GrooveBackingClock(); clock.begin(true);
    expect(clock.batch(batch(145,0,0,true))).toBe(null);
    expect(clock.batch(batch(145))).toBe(0);
    for(let i=1;i<16;i++)expect(clock.batch(batch(145))).toBe(i*4);
    expect(mod(clock.batch(batch(145)),64)).toBe(0);
  });
  it('tracks continued MIDI batches, tempo changes and resume',()=>{
    const clock=new GrooveBackingClock();clock.begin(true);
    expect(clock.batch(batch(145))).toBe(0);
    expect(clock.batch(batch(145,410,60/145*1000))).toBeCloseTo(1);
    expect(clock.batch(batch(150))).toBe(4);
    clock.begin(false);expect(clock.batch(batch(150))).toBe(4);
    clock.begin(true);expect(clock.batch(batch(120))).toBe(0);
    expect(trackBeats(8*60/145*1000+.5,145)).toBe(8);
  });
  it('supports arbitrary lengths and no bundled music',()=>{
    expect(BUILTIN_TRACKS.length).toBe(0);
    expect(loopLength(16,145)).toBeCloseTo(26.48275862);
    expect(loopLength(97,145)).toBeCloseTo(160.551724);
    expect(automaticLoopBars(206.928,145)).toBe(125);
    expect(automaticLoopBeats(206.896542,145)).toBe(500);
    expect(automaticLoopBeats(206.928,145)).toBe(500);
    expect(automaticLoopBeats(16.75,120)).toBe(34);
    expect(automaticLoopBeats(17,120,1)).toBe(32);
    expect(()=>automaticLoopBeats(1,120,1)).toThrow();
  });
  it('limits music to 150%, clamps old saved settings and keeps drum/click range',()=>{
    expect(clampVolume('music',4)).toBe(1.5);
    expect(clampVolume('music',1.25)).toBe(1.25);
    expect(clampVolume('music',-1)).toBe(0);
    expect(clampVolume('click',4)).toBe(1);
    expect(clampVolume('snareAccent',4)).toBe(1);
    expect(clampVolume('snareGhost',4)).toBe(1.5);
    expect(clampVolume('snareGhost',1.25)).toBe(1.25);
    expect(clampVolume('snareGhost',-1)).toBe(0);
    expect(clampVolume('drums',.4)).toBe(.4);
  });
  it('stretching changes duration while retaining pitch of a stationary tone',()=>{
    const sr=8000,length=sr*2,source=Float32Array.from({length},(_,i)=>.5*Math.sin(2*Math.PI*220*i/sr));
    const [slower]=stretchLoop([source],sr,sr*3);
    expect(slower.length).toBe(sr*3);
    let crossings=0;
    for(let i=sr;i<sr*2;i++)if(slower[i-1]<0&&slower[i]>=0)crossings++;
    expect(Math.abs(crossings-220)<4).toBe(true);
    expect(slower.every(Number.isFinite)).toBe(true);
  });
  it('schedules a source on shared clock, rewinds to the preceding odd source measure on pause and preserves resume through count-in',()=>{
    const mockParam=()=>({value:0,setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){},setTargetAtTime(){}});
    const started=[],stopped=[];
    const ctx={currentTime:0,destination:{},createGain:()=>({gain:mockParam(),connect(){},disconnect(){}}),
      createBufferSource:()=>({playbackRate:mockParam(),connect(){},disconnect(){},start:(when,offset)=>started.push([when,offset]),stop:when=>stopped.push(when)})};
    const audio=new BackingAudio({context:()=>ctx,status:()=>{},volumes:{music:.5,drums:1,click:1}});
    audio.enabled=true;audio.track={name:'Fixture',bpm:145,bars:125,beats:500};audio.selection={start:0,end:500};audio.buffer={duration:loopLength(125,145)};
    audio.sync(ctx,.05,0,145);expect(started).toEqual([[.05,0]]);
    ctx.currentTime=.05+4*60/145;audio.sync(ctx,ctx.currentTime,4,145);expect(started.length).toBe(1);
    // Pause on bar 120, beat 3. Resume from completed bar 119, beat 1.
    ctx.currentTime=.05+478*60/145;audio.pause();
    expect(audio.resumePhase).toBe(472);expect(stopped.length).toBe(1);
    audio.waitForCountIn();expect(audio.resumePhase).toBe(472);
    audio.sync(ctx,ctx.currentTime+.05,0,145);
    expect(started[1][1]).toBeCloseTo(472*60/145);
    ctx.currentTime+=.05+4*60/145;audio.sync(ctx,ctx.currentTime,4,145);expect(started.length).toBe(2);
    audio.stop();expect(audio.resumePhase).toBe(null);expect(audio.phaseOffset).toBe(0);
    audio.clearTrack();expect(audio.track).toBe(null);expect(audio.buffer).toBe(null);
    expect(previousOddBarPhase({start:29,end:50},2)).toBe(0);
    expect(previousOddBarPhase({start:29,end:50},12)).toBe(3);
  });
});
describe('quarter-note loop selection and local editing',()=>{
  it('migrates existing bar-based saved ranges without changing their musical content',()=>{
    const old=migrateRange({autoLoop:true,loopRange:{start:7,end:16}});
    expect(old.loopRange).toEqual({start:28,end:64});
    expect(migrateRange(old).loopRange).toEqual(old.loopRange);
    expect(migrateRange({autoLoop:false,bars:16}).loopRange).toEqual({start:0,end:64});
    expect(migrateRange({autoLoop:true,bars:125,loopRange:null}).loopRange).toBe(null);
  });
  it('snaps quarter-note boundaries, moves and resizes, including arbitrary beats',()=>{
    const total=500,bpm=145,first=.4,selected=normalizeRange({start:17,end:31},total);
    expect(beatLabel(17)).toBe('5.2');expect(beatLabel(31)).toBe('8.4');
    expect(describeRange(selected)).toBe('5.2 → 8.4 · 3 bars + 2 beats');
    expect(snapBeat(boundarySeconds(17,first,bpm)+.08,first,bpm,total)).toBe(17);
    expect(snapBeat(boundarySeconds(17,first,bpm)+.3,first,bpm,total)).toBe(18);
    expect(moveRange(selected,4,total)).toEqual({start:21,end:35});
    expect(moveRange(selected,-99,total)).toEqual({start:0,end:14});
    expect(moveRange(selected,999,total)).toEqual({start:486,end:500});
    expect(resizeRange(selected,'start',99,total)).toEqual({start:30,end:31});
    expect(resizeRange(selected,'end',-1,total)).toEqual({start:17,end:18});
  });
  it('estimates silence conservatively',()=>{
    const make=offset=>audioFixture(4000,1000,i=>i<offset?0:.3*Math.sin((i-offset)*.5));
    expect(estimateFirstBeat(make(400)).detected).toBe(true);
    expect(estimateFirstBeat(make(400)).seconds).toBeCloseTo(.4,2);
    expect(estimateFirstBeat(make(0)).seconds).toBe(0);
  });
  it('pads partial final quarter note and selects exact PCM on arbitrary beat boundaries',async()=>{
    const decoded=audioFixture(2700),ctx=fakeContext(decoded);
    const audio=new BackingAudio({context:()=>ctx,status:()=>{},volumes:{},normalize:noNormalization});
    expect(await audio.load({name:'Test',file,bpm:120,start:0,autoLoop:true})).toBe(true);
    expect(audio.totalBeats).toBe(6);expect(audio.buffer.length).toBe(3000);
    expect(audio.buffer.getChannelData(0)[2500]).toBe(.5);expect(audio.buffer.getChannelData(0)[2800]).toBe(0);
    const next={...audio.track,loopRange:{start:1,end:3}};
    audio.configureRange(next);expect(audio.track.beats).toBe(2);expect(audio.buffer.duration).toBe(1);
    expect(await audio.load({...next})).toBe(true);expect(audio.selection).toEqual({start:1,end:3});
    audio.configureRange({...next,loopRange:null});expect(audio.selection).toEqual({start:0,end:6});
  });
  it('removes selected PCM without altering source, applies cuts on reload and remaps named loops',async()=>{
    const decoded=audioFixture(40000,1000,i=>Math.floor(i/500)/100),ctx=fakeContext(decoded);
    const cut={from:5,to:7};
    const result=cutAudio(ctx,decoded,cut);
    expect(result.length).toBe(38000);expect(decoded.length).toBe(40000);
    expect(result.getChannelData(0)[5500]).toBeCloseTo(.15);
    expect(applyCuts(ctx,decoded,[cut]).getChannelData(0)[5500]).toBeCloseTo(.15);
    expect(remapAfterCut({start:12,end:20},{start:10,end:14},76)).toEqual({start:10,end:16});
    expect(remapAfterCut({start:11,end:13},{start:10,end:14},76)).toBe(null);
    expect(()=>cutAudio(ctx,decoded,{from:0,to:40})).toThrow();
    const audio=new BackingAudio({context:()=>ctx,status:()=>{},volumes:{},normalize:noNormalization});
    const track={name:'Test',file,bpm:120,start:0,rangeVersion:2,autoLoop:true,cuts:[cut],
      loopRange:{start:11,end:20},presets:[{id:'p',name:'Fill',range:{start:11,end:20}}],activeLoopId:'p'};
    expect(await audio.load(track)).toBe(true);
    expect(audio.source.duration).toBe(38);expect(audio.buffer.duration).toBe(4.5);
    expect(audio.selection).toEqual({start:11,end:20});expect(audio.track.presets[0].name).toBe('Fill');
    expect(audio.buffer.getChannelData(0)[100]).toBeCloseTo(.15);
  });
});
describe('music leveling and groove links',()=>{
  it('brings quiet and loud recordings closer, reduces contrast and limits peaks',()=>{
    const make=level=>audioFixture(8000,1000,i=>level*Math.sin(i*.3));
    const quiet=make(.02),loud=make(.8);
    const rms=(a,start=0,end=a.length)=>Math.sqrt(a.getChannelData(0).subarray(start,end).reduce((s,x)=>s+x*x,0)/(end-start));
    normalizeMusic(quiet);normalizeMusic(loud);
    expect(rms(quiet)>0.08).toBe(true);expect(rms(loud)<.24).toBe(true);
    expect(Math.abs(20*Math.log10(rms(quiet)/rms(loud)))<4).toBe(true);
    const section=audioFixture(16000,1000,i=>(i<8000?.08:.8)*Math.sin(i*.3));
    const ratio=rms(section,11000,15000)/rms(section,2000,6000);
    normalizeMusic(section);
    expect(rms(section,11000,15000)/rms(section,2000,6000)<ratio).toBe(true);
    expect(section.getChannelData(0).every(v=>Math.abs(v)<.92)).toBe(true);
    expect(Math.abs(softPeak(4))<.92).toBe(true);
  });
  it('saves and updates a groove link and removes deleted loops',()=>{
    const storage=new Map();
    const original=globalThis.localStorage;
    globalThis.localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)};
    try{
      const track={id:'t',name:'Song'},preset={id:'p',name:'Fill'};
      linkBacking('g',track,preset);expect(readBackingLinks().g.loopId).toBe('p');
      updateBackingLinkNames(track,[{...preset,name:'Verse'}]);expect(readBackingLinks().g.loopName).toBe('Verse');
      linkBacking('other',track,preset);unlinkBacking('other');expect(readBackingLinks().other).toBe(undefined);
      removeBackingLinks('t','p');expect(readBackingLinks()).toEqual({});
    }finally{if(original===undefined)delete globalThis.localStorage;else globalThis.localStorage=original;}
  });
});

describe('loop editor snapping',()=>{
  it('snaps pointer seeks to the selected grid regardless of panel state, zoom or alignment',()=>{
    const bpm=103.15,total=420,period=60/bpm;
    for(const firstBeat of [-1.008,.054,0]){
      const raw=boundarySeconds(97,firstBeat,bpm)+period*.29;
      // Convert the visual x coordinate back to audio time at several zooms.
      const axisStart=Math.min(0,firstBeat),span=total*period+Math.max(0,firstBeat);
      for(const width of [400,6400,25600,102400]){
        const left=-width*.2;
        const x=left+(raw-axisStart)/span*width;
        const time=axisStart+(x-left)/width*span;
        expect(snapCursorTime(time,firstBeat,bpm,total,1)).toBeCloseTo(boundarySeconds(97,firstBeat,bpm),8);
        expect(snapCursorTime(time,firstBeat,bpm,total,4)).toBeCloseTo(boundarySeconds(96,firstBeat,bpm),8);
        expect(snapCursorTime(time,firstBeat,bpm,total,0)).toBeCloseTo(raw,8);
      }
    }
  });
  it('snaps to downbeats or quarters, independent of zoom, excluding incomplete bars in Bar mode',()=>{
    for(const width of [400,800,4000,25600]){
      const raw=(13.1/100*width)/width*100;
      expect(snapGridBeat(raw,100,4)).toBe(12);
      expect(snapGridBeat(raw,100,1)).toBe(13);
    }
    expect(snapGridBeat(18.9,19,4)).toBe(16);
    expect(snapGridBeat(18.9,19,1)).toBe(19);
    expect(selectSnapped(12,12,100,4)).toEqual({start:12,end:16});
    expect(selectSnapped(19,19,19,4)).toEqual({start:12,end:16});
  });
  it('keeps snapped handles separated and moves a loop without changing its duration',()=>{
    expect(resizeSnapped({start:8,end:16},'start',15.8,100,4)).toEqual({start:12,end:16});
    expect(resizeSnapped({start:8,end:16},'end',8.4,100,4)).toEqual({start:8,end:12});
    expect(resizeSnapped({start:8,end:16},'end',10.2,100,1)).toEqual({start:8,end:10});
    expect(moveSnapped({start:8,end:16},22.1,100,4)).toEqual({start:24,end:32});
    expect(moveSnapped({start:8,end:16},99,100,4)).toEqual({start:92,end:100});
  });
  it('normalizes both ends when dragging or resizing an earlier quarter-note or partial whole-track selection',()=>{
    for(const range of [{start:1,end:19},{start:7,end:14},{start:0,end:19}]){
      for(const point of [-2,1.3,5.7,16.9,40]){
        for(const next of [normalizeSnapped(range,19,4),resizeSnapped(range,'start',point,19,4),resizeSnapped(range,'end',point,19,4),moveSnapped(range,point,19,4)]){
          expect(next.start%4).toBe(0);
          expect(next.end%4).toBe(0);
          expect(next.end-next.start).toBeGreaterThan(0);
          expect(next.end).toBeLessThan(20);
        }
      }
    }
  });
  it('moves the boundary closest to each double-click, including outside the loop',()=>{
    const r={start:16,end:32};
    expect(nearestBoundary(r,13)).toBe('start');
    expect(nearestBoundary(r,19)).toBe('start');
    expect(nearestBoundary(r,29)).toBe('end');
    expect(nearestBoundary(r,37)).toBe('end');
    const next=resizeSnapped(r,nearestBoundary(r,29),29,100,4);
    expect(next).toEqual({start:16,end:28});
    expect(nearestBoundary(next,12)).toBe('start');
  });
});

import { normalizePreferences, selectedMusicVolume, rememberMusicVolume } from '../js/backing_ui.js';
describe('per-track music volume',()=>{
  it('migrates the old selected track and stores independent settings for each track and practice view',()=>{
    const groove=normalizePreferences({track:'A',volumes:{music:.7,drums:.4,click:.8}});
    const stick=normalizePreferences({track:'A',volumes:{music:.9}});
    expect(selectedMusicVolume(groove)).toBe(.7);
    groove.track='B';
    expect(selectedMusicVolume(groove)).toBe(1);
    rememberMusicVolume(groove,1.3);
    groove.track='A';
    expect(selectedMusicVolume(groove)).toBe(.7);
    expect(selectedMusicVolume(stick)).toBe(.9);
    rememberMusicVolume(groove,0);
    const restored=normalizePreferences(JSON.parse(JSON.stringify(groove)));
    expect(selectedMusicVolume(restored)).toBe(0);
    restored.track='B';
    expect(selectedMusicVolume(restored)).toBe(1.3);
    expect(restored.volumes.drums).toBe(.4);
    expect(restored.volumes.click).toBe(.8);
  });
});

describe('preview from cursor',()=>{
  it('plays the music preceding the loop before repeating it',()=>{
    const p=previewPlan(2,8,12,30);
    expect(p.leadDuration).toBe(6);
    expect(previewPositionAt(p,0)).toBe(2);
    expect(previewPositionAt(p,5.5)).toBe(7.5);
    expect(previewPositionAt(p,6)).toBe(8);
    expect(previewPositionAt(p,10.5)).toBe(8.5);
  });
  it('resumes inside the loop and plays to track end if after it',()=>{
    let p=previewPlan(10,8,12,30);
    expect(previewPositionAt(p,0)).toBe(10);
    expect(previewPositionAt(p,2)).toBe(8);
    p=previewPlan(26,8,12,30);
    expect(previewPositionAt(p,0)).toBe(26);
    expect(previewPositionAt(p,3.5)).toBe(29.5);
    expect(previewPositionAt(p,4)).toBe(8);
    expect(previewPositionAt(p,8)).toBe(8);
  });
  it('aligns preview metronome before, within and after the loop including each wrap',()=>{
    const range={start:16,end:24},p=previewPlan(2.2,8,12,30);
    let next=nextPreviewClick(p,0,0,120,range);
    expect(next.elapsed).toBeCloseTo(.3);expect(next.beat).toBe(5);
    next=nextPreviewClick(p,5.7,0,120,range);
    expect(next.elapsed).toBeCloseTo(5.8);expect(next.beat).toBe(16);
    next=nextPreviewClick(p,9.7,0,120,range);
    expect(next.elapsed).toBeCloseTo(9.8);expect(next.beat).toBe(16);
    const q=previewPlan(29.8,8,12,30);
    next=nextPreviewClick(q,0,0,120,range);
    expect(next.elapsed).toBeCloseTo(.2);expect(next.beat).toBe(16);
    const r=previewPlan(9.2,8,12,30);
    next=nextPreviewClick(r,0,0,120,range);
    expect(next.elapsed).toBeCloseTo(.3);expect(next.beat).toBe(19);
  });
});

import { normalizeTrackGroups,trackGroupsForPicker,resolveImportGroup,assignImportedTrackGroup,importGroupSelection } from '../js/backing_ui.js';
import { beatGridLayout, snapCursorTime } from '../js/backing_loop_editor.js';
describe('waveform zoom grid',()=>{
  it('shows every quarter note at 16× or higher, even on very long tracks',()=>{
    let previousWidth=0;
    for(const zoom of [16,32,64,128,256]){
      const layout=beatGridLayout(zoom,600,180,1800,800*zoom);
      expect(layout.showAllBeats).toBe(true);
      expect(layout.minWidth/1800).toBeGreaterThan(layout.font*3);
      expect(layout.minWidth).toBeGreaterThan(previousWidth);
      previousWidth=layout.minWidth;
    }
    const fit=beatGridLayout(8,600,180,1800,6400);
    expect(fit.showAllBeats).toBe(false);
    expect(fit.minWidth).toBe(0);
    expect(beatGridLayout(16,60,120,120,12800).showAllBeats).toBe(true);
  });
  it('can play from the true audio start before an aligned first beat and then repeat the chosen loop',()=>{
    const firstBeat=.15,bpm=120,from=boundarySeconds(8,firstBeat,bpm),end=boundarySeconds(16,firstBeat,bpm);
    const plan=previewPlan(0,from,end,30);
    expect(previewPositionAt(plan,0)).toBe(0);
    expect(previewPositionAt(plan,from)).toBeCloseTo(from);
    expect(previewPositionAt(plan,end)).toBeCloseTo(from);
    expect(nextPreviewClick(plan,0,firstBeat,bpm,{start:8,end:16}).elapsed).toBeCloseTo(firstBeat);
  });
});
describe('backing track groups',()=>{
  it('can select or create a group at import without changing groups before a successful save',()=>{
    const groups=[{id:'one',name:'Band',members:['a']}];
    const existing=resolveImportGroup(groups,'one');
    const fresh=resolveImportGroup(groups,'__new__','  Practice  ');
    expect(existing).toEqual({id:'one'});
    expect(fresh).toEqual({name:'Practice'});
    expect(assignImportedTrackGroup(groups,existing,'b','new')).toEqual([{id:'one',name:'Band',members:['a','b']}]);
    expect(assignImportedTrackGroup(groups,fresh,'b','new')).toEqual([...groups,{id:'new',name:'Practice',members:['b']}]);
    expect(assignImportedTrackGroup(groups,resolveImportGroup(groups,''),'b','new')).toBe(groups);
    expect(groups).toEqual([{id:'one',name:'Band',members:['a']}]);
    expect(()=>resolveImportGroup(groups,'__new__','')).toThrow();
    expect(()=>resolveImportGroup(groups,'__new__','band')).toThrow();
    expect(()=>resolveImportGroup(groups,'missing')).toThrow();
  });
  it('preserves multiple memberships, existing IDs and ungrouped tracks',()=>{
    const tracks=[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}];
    const groups=normalizeTrackGroups([{id:'1',name:'Band',members:['a','a','b']},{id:'2',name:'Warmup',members:['a','missing']}]);
    expect(trackGroupsForPicker(groups,tracks)).toEqual([['Band',[tracks[0],tracks[1]]],['Warmup',[tracks[0]]],['Ungrouped tracks',[tracks[2]]]]);
    expect(trackGroupsForPicker(groups,[{...tracks[0],name:'Renamed'},tracks[1],tracks[2]])[1][1][0].name).toBe('Renamed');
    expect(trackGroupsForPicker([],tracks)).toEqual([['My Backing Tracks',tracks]]);
  });
  it('sorts tracks within every picker group by descending original BPM, preserving ties and memberships',()=>{
    const slow={id:'a',name:'Slow',bpm:72.5},fast={id:'b',name:'Fast',bpm:140},same={id:'c',name:'Same',bpm:140},mid={id:'d',name:'Mid',bpm:120},other={id:'e',name:'Other',bpm:145};
    const tracks=[slow,fast,same,mid,other];
    const groups=[{id:'one',name:'Random',members:['a','b','c']},{id:'two',name:'Band',members:['a','b']}];
    expect(trackGroupsForPicker(groups,tracks)).toEqual([['Random',[fast,same,slow]],['Band',[fast,slow]],['Ungrouped tracks',[other,mid]]]);
    expect(trackGroupsForPicker([],tracks)).toEqual([['My Backing Tracks',[other,fast,same,mid,slow]]]);
    expect(tracks).toEqual([slow,fast,same,mid,other]);
    expect(groups[0].members).toEqual(['a','b','c']);
  });
});

describe('Akcenty snare mix', () => {
  it('keeps individual settings only in Akcenty and preserves them across reloads', () => {
    const defaults = normalizePreferences({}, 'akcenty');
    expect(defaults.volumes.snareAccent).toBe(1);
    expect(defaults.volumes.snareGhost).toBe(1);
    const saved = normalizePreferences({volumes:{drums:.8, click:.9, snareAccent:.35, snareGhost:1.5}}, 'akcenty');
    const restored = normalizePreferences(JSON.parse(JSON.stringify(saved)), 'akcenty');
    expect(restored.volumes).toEqual({music:1, drums:.8, click:.9, snareAccent:.35, snareGhost:1.5});
    expect(normalizePreferences(saved,'stick').volumes.snareAccent).toBeUndefined();
    expect(normalizePreferences(saved,'groove').volumes.snareGhost).toBeUndefined();
    expect(normalizePreferences({volumes:{snareAccent:2,snareGhost:-1}},'akcenty').volumes).toEqual({music:1,drums:1,click:1,snareAccent:1,snareGhost:0});
  });
  it('routes each snare sample to its independent gain under the same Drums master', async () => {
    const {constant_OUR_MIDI_SNARE_ACCENT, constant_OUR_MIDI_SNARE_GHOST, constant_OUR_MIDI_SNARE_NORMAL, constant_OUR_MIDI_METRONOME_1} = await import('../js/constants.js');
    const ctx = {currentTime:0,destination:{},createGain:()=>({
      gain:{value:0,cancelScheduledValues(){},setTargetAtTime(value){this.value=value;}},
      connect(target){this.target=target;}
    })};
    const settings=normalizePreferences({volumes:{drums:.8,snareAccent:.3,snareGhost:.7}},'akcenty');
    const mixer = new BackingAudio({context:()=>ctx,status:()=>{},volumes:settings.volumes});
    const accent=mixer.destinationFor(constant_OUR_MIDI_SNARE_ACCENT,ctx);
    const ghost=mixer.destinationFor(constant_OUR_MIDI_SNARE_GHOST,ctx);
    const drums=mixer.destinationFor(constant_OUR_MIDI_SNARE_NORMAL,ctx);
    const click=mixer.destinationFor(constant_OUR_MIDI_METRONOME_1,ctx);
    expect(accent.target).toBe(drums);
    expect(ghost.target).toBe(drums);
    expect(accent.gain.value).toBe(.3);
    expect(ghost.gain.value).toBe(.7);
    mixer.setVolume('snareAccent',0);
    expect(accent.gain.value).toBe(0);
    expect(ghost.gain.value).toBe(.7);
    mixer.setVolume('snareGhost', 1.5);
    expect(ghost.gain.value).toBe(1.5);
    mixer.setVolume('snareGhost', 2);
    expect(ghost.gain.value).toBe(1.5);
    expect(accent.gain.value).toBe(0);
    expect(drums.gain.value).toBe(.8);
    expect(click.gain.value).toBe(1);
    mixer.setVolume('snareAccent',1);
    expect(accent.gain.value).toBe(1);
    const regular = new BackingAudio({context:()=>ctx,status:()=>{},volumes:normalizePreferences().volumes});
    expect(regular.destinationFor(constant_OUR_MIDI_SNARE_ACCENT,ctx)).toBe(regular.destinationFor(constant_OUR_MIDI_SNARE_NORMAL,ctx));
    expect(regular.destinationFor(constant_OUR_MIDI_SNARE_GHOST,ctx)).toBe(regular.destinationFor(constant_OUR_MIDI_SNARE_NORMAL,ctx));
  });
});

describe('free loop editing and first-beat alignment',()=>{
  it('detects an early onset even after very quiet encoder noise, but leaves a soft musical introduction intact',()=>{
    const noise=audioFixture(4000,1000,i=>i<297?.0015*Math.sin(i):.65*Math.sin(i*.9));
    const early=audioFixture(4000,1000,i=>i<47?0:.65*Math.sin(i*.9));
    const softIntro=audioFixture(4000,1000,i=>i<297?.015*Math.sin(i):.65*Math.sin(i*.9));
    expect(estimateFirstBeat(noise).seconds).toBeCloseTo(.297,2);
    expect(estimateFirstBeat(early).seconds).toBeCloseTo(.047,2);
    expect(estimateFirstBeat(softIntro).detected).toBe(false);
  });
  it('keeps unsnapped fractional boundaries when moving, resizing, serializing and reloading',async()=>{
    const r=selectSnapped(1.25,4.75,20,0);
    expect(r).toEqual({start:1.25,end:4.75});
    expect(snapGridBeat(3.125,20,0)).toBe(3.125);
    expect(normalizeFree(r,20)).toEqual(r);
    expect(isOffGrid(r)).toBe(true);
    expect(moveSnapped(r,7.125,20,0)).toEqual({start:7.125,end:10.625});
    expect(resizeSnapped(r,'end',5.375,20,0)).toEqual({start:1.25,end:5.375});
    expect(normalizeSnapped(r,20,1)).toEqual({start:1,end:5});
    expect(normalizeSnapped(r,20,4)).toEqual({start:0,end:4});
    const decoded=audioFixture(11000),ctx=fakeContext(decoded);
    const audio=new BackingAudio({context:()=>ctx,status:()=>{},volumes:{},normalize:noNormalization});
    expect(await audio.load({name:'Free loop',file,bpm:120,start:.297,rangeVersion:2,snapMode:0,loopRange:r})).toBe(true);
    expect(audio.selection).toEqual(r);
    expect(audio.buffer.duration).toBe(1.75);
    expect(audio.track.start).toBe(.297);
    expect(audio.track.snapMode).toBe(0);
    expect(audio.track.beats).toBe(3.5);
    expect(normalizeRange(JSON.parse(JSON.stringify(r)),20)).toEqual(r);
  });
  it('uses the corrected first beat as the exact playback origin',async()=>{
    const decoded=audioFixture(4297,1000,i=>i<297?0:.5),ctx=fakeContext(decoded);
    const audio=new BackingAudio({context:()=>ctx,status:()=>{},volumes:{},normalize:noNormalization});
    expect(await audio.load({name:'Aligned',file,bpm:120,start:null,autoLoop:true})).toBe(true);
    expect(audio.track.start).toBe(.297);
    expect(audio.totalBeats).toBe(8);
    expect(boundarySeconds(4,audio.track.start,120)).toBeCloseTo(2.297);
    expect(audio.buffer.duration).toBe(4);
    expect(audio.buffer.getChannelData(0)[10]).toBe(.5);
  });
  it('keeps preview clicks on actual integer beats, not arbitrary free loop boundaries',()=>{
    const r={start:1.25,end:4.75},p=previewPlan(.625,.625,2.375,10);
    const a=nextPreviewClick(p,0,0,120,r);
    expect(a.beat).toBe(2); expect(a.elapsed).toBeCloseTo(.375);
    const b=nextPreviewClick(p,1.5,0,120,r);
    expect(b.beat).toBe(2); expect(b.elapsed).toBeCloseTo(2.125);
    const tiny=previewPlan(.6,.6,.7,10);
    expect(nextPreviewClick(tiny,0,0,120,{start:1.2,end:1.4}).elapsed).toBe(Infinity);
  });
});

describe('non-destructive track grid alignment',()=>{
  it('moves an old beat 3 onto a downbeat at 119 BPM without changing tempo',()=>{
    const bpm=119,beat=60/bpm;
    const oldBeat3=2*beat,origin=-2*beat;
    expect((oldBeat3-origin)/beat).toBeCloseTo(4,8);
    expect(beatLabel(Math.round((oldBeat3-origin)/beat))).toBe('2.1');
    expect(downbeatOrigin(oldBeat3,bpm)).toBeCloseTo(origin,8);
    expect(downbeatOrigin(oldBeat3+17*4*beat,bpm)).toBeCloseTo(origin,8);
    expect(downbeatOrigin(4*beat,bpm)).toBe(0);
    expect(validGridOrigin(origin,300,bpm)).toBe(true);
    expect(validGridOrigin(-5*beat,300,bpm)).toBe(false);
  });
  it('preserves the full recording with a silent pickup in the loop buffer',()=>{
    const audio=audioFixture(4000,1000,i=>.1+i/10000);
    const ctx=fakeContext(audio);
    const origin=-1,bpm=120;
    const total=automaticLoopBeats(audio.duration,bpm,origin);
    expect(total).toBe(10);
    expect(automaticLoopBars(audio.duration,bpm,origin)).toBe(3);
    const loop=makeLoopBuffer(ctx,audio,origin,bpm,{start:0,end:total},false);
    expect(loop.duration).toBe(5);
    expect(loop.getChannelData(0).slice(0,1000).every(v=>v===0)).toBe(true);
    expect(loop.getChannelData(0).slice(1000)).toEqual(audio.getChannelData(0));
    const later=makeLoopBuffer(ctx,audio,origin,bpm,{start:4,end:8},false);
    expect(later.getChannelData(0)).toEqual(audio.getChannelData(0).slice(1000,3000));
    expect(()=>makeLoopBuffer(ctx,audio,origin,bpm,{start:0,end:1},false)).toThrow();
  });
  it('previews from the virtual pickup and schedules only real audio before a later loop',()=>{
    const plan=previewPlan(-1,3,5,10,2,-1);
    expect(plan.initialStart).toBe(-1);
    expect(plan.leadDuration).toBe(4);
    expect(previewLeadAudio(plan,10)).toEqual({delay:1,offset:0,duration:3});
    expect(previewPositionAt(plan,0)).toBe(-1);
    expect(previewPositionAt(plan,4)).toBe(3);
    expect(previewPositionAt(plan,6)).toBe(3);
    expect(nextPreviewClick(plan,0,-1,120,{start:8,end:12})).toEqual({elapsed:0,beat:0});
    const whole=previewPlan(-1,-1,9,9,10,-1);
    expect(previewLeadAudio(whole,9)).toBe(null);
    expect(previewPositionAt(whole,1)).toBe(0);
    expect(previewPositionAt(whole,10)).toBe(-1);
  });
});

describe('grid undo and virtual pickup cuts',()=>{
  it('undoes multiple grid adjustments in reverse order including clipped loop boundaries',()=>{
    const history=new GridAlignmentHistory();
    const before={firstBeat:0,method:'auto',total:8,range:{start:0,end:8},
      presets:[{id:'p',range:{start:4,end:8}}],snap:'4'};
    history.record(before);
    history.record({...before,firstBeat:-.5,method:'manual',total:9,range:{start:0,end:9}});
    before.range.end=4;before.presets[0].range.end=5;
    expect(history.available).toBe(true);
    const second=history.undo();
    expect(second.firstBeat).toBe(-.5);
    expect(second.range).toEqual({start:0,end:9});
    const first=history.undo();
    expect(first).toEqual({firstBeat:0,method:'auto',total:8,range:{start:0,end:8},
      presets:[{id:'p',range:{start:4,end:8}}],snap:'4'});
    expect(history.available).toBe(false);
    expect(history.undo()).toBe(null);
  });
  it('removes just virtual silence without modifying the uploaded audio or recording a physical cut',()=>{
    const plan=planTimelineCut(-1,120,{start:0,end:1},4);
    expect(plan).toEqual({firstBeat:-.5,audioCut:null,virtual:.5,cursor:-.5});
    expect(automaticLoopBeats(4,120,plan.firstBeat)).toBe(9);
    const source=audioFixture(4000,1000,i=>.1+i/10000);
    const ctx=fakeContext(source);
    const loop=makeLoopBuffer(ctx,source,plan.firstBeat,120,{start:0,end:9},false);
    expect(loop.getChannelData(0).slice(500)).toEqual(source.getChannelData(0));
    expect(planTimelineCut(-1,120,{start:0,end:2},4).firstBeat).toBe(0);
  });
  it('deletes a selection crossing virtual silence and audio, then reloads the same cut and aligned grid',async()=>{
    const source=audioFixture(4000,1000,i=>.1+i/10000),ctx=fakeContext(source);
    const range={start:0,end:4};
    const plan=planTimelineCut(-1,120,range,source.duration);
    expect(plan).toEqual({firstBeat:0,audioCut:{from:0,to:1},virtual:1,cursor:0});
    const next=cutAudio(ctx,source,plan.audioCut);
    expect(next.duration).toBe(3);
    expect(next.getChannelData(0)).toEqual(source.getChannelData(0).slice(1000));
    const total=automaticLoopBeats(next.duration,120,plan.firstBeat);
    expect(total).toBe(6);
    expect(remapAfterCut({start:4,end:8},range,total)).toEqual({start:0,end:4});
    const audio=new BackingAudio({context:()=>ctx,status:()=>{},volumes:{},normalize:noNormalization});
    expect(await audio.load({name:'Cut pickup',file,bpm:120,start:plan.firstBeat,rangeVersion:2,cuts:[plan.audioCut]})).toBe(true);
    expect(audio.source.getChannelData(0)).toEqual(next.getChannelData(0));
    expect(audio.track.start).toBe(0);
    expect(audio.totalBeats).toBe(total);
  });
  it('preserves any unselected virtual lead-in and handles ordinary audio cuts unchanged',()=>{
    const crossing=planTimelineCut(-1,120,{start:1,end:3},4);
    expect(crossing).toEqual({firstBeat:-.5,audioCut:{from:0,to:.5},virtual:.5,cursor:0});
    expect(planTimelineCut(-1,120,{start:4,end:6},4)).toEqual({
      firstBeat:-1,audioCut:{from:1,to:2},virtual:0,cursor:1});
  });
  it('starts directly at the selected loop boundary without any lead audio and repeats',()=>{
    for(const [origin,range] of [[-.5,{start:0,end:8}],[0,{start:8,end:16}]]){
      const from=boundarySeconds(range.start,origin,120),end=boundarySeconds(range.end,origin,120);
      const plan=previewPlan(from,from,end,20,end-from,Math.min(0,origin));
      expect(plan.leadDuration).toBe(0);
      expect(plan.loopOffset).toBe(0);
      expect(previewPositionAt(plan,0)).toBe(from);
      expect(previewPositionAt(plan,end-from)).toBe(from);
    }
  });
});

describe('editing a backing track original tempo',()=>{
  it('keeps the correct bar and quarter-note identities when correcting tiny tempo drift',()=>{
    const r={start:396,end:412};
    expect(remapTempoRange(r,103,103.15,0,0,420,421,1)).toEqual(r);
    expect(remapTempoRange(r,103,103.15,0,0,420,421,4)).toEqual(r);
    expect(remapTempoRange({start:0,end:420},103,103.15,0,0,420,421,4)).toEqual({start:0,end:421});
  });
  it('keeps approximately the same audio section for half or double tempo reinterpretations',()=>{
    expect(remapTempoRange({start:32,end:48},145,72.5,0,0,400,200,4)).toEqual({start:16,end:24});
    expect(remapTempoRange({start:16,end:24},72.5,145,0,0,200,400,4)).toEqual({start:32,end:48});
    const free=remapTempoRange({start:1.25,end:3.75},120,150,-.2,-.2,100,125,0);
    expect(boundarySeconds(free.start,-.2,150)).toBeCloseTo(boundarySeconds(1.25,-.2,120),6);
  });
  it('undoes a tempo change together with its grid adjustment',()=>{
    const history=new GridAlignmentHistory();
    history.record({firstBeat:-1,method:'manual',total:100,range:{start:0,end:100},presets:[],snap:'4',bpm:103});
    expect(history.undo().bpm).toBe(103);
  });
  it('uses the updated original BPM after saving and reloading the same audio file',async()=>{
    const decoded=audioFixture(10000),ctx=fakeContext(decoded);
    const audio=new BackingAudio({context:()=>ctx,status:()=>{},volumes:{},normalize:noNormalization});
    expect(await audio.load({name:'Tempo fix',file,bpm:103.15,start:0,rangeVersion:2,loopRange:{start:4,end:8}})).toBe(true);
    expect(audio.track.bpm).toBe(103.15);
    expect(audio.buffer.duration).toBeCloseTo(240/103.15,3);
  });
});

describe('collapsible backing track picker',()=>{
  it('only expands the first group containing the current track by default',()=>{
    const track={id:'a',name:'A',bpm:145},other={id:'b',name:'B',bpm:103};
    const sections=[['Band',[other]],['Practice',[track]],['Favorites',[track]]];
    expect(initialExpandedSection(sections,'a')).toBe(1);
    expect(initialExpandedSection(sections,'b')).toBe(0);
    expect(initialExpandedSection(sections,'missing')).toBe(-1);
    expect(initialExpandedSection([sections[0]],'missing')).toBe(0);
    expect(initialExpandedSection([],'')).toBe(-1);
  });
  it('preserves the current label including fractional BPM and optional genre',()=>{
    expect(trackPickerLabel({name:'Track A',bpm:72.5})).toBe('Track A · 72.5 BPM');
    expect(trackPickerLabel({name:'Track B',bpm:145,genre:'Rock'})).toBe('Track B — Rock · 145 BPM');
  });
});

describe('resume at previous odd-numbered source bar',()=>{
  it('rewinds one or two measures based on the printed one-based bar number',()=>{
    const track={start:0,end:500};
    expect(previousOddBarPhase(track,478)).toBe(472); // 120.3 -> 119.1
    expect(previousOddBarPhase(track,482)).toBe(472); // 121.3 -> 119.1
    expect(previousOddBarPhase(track,484)).toBe(480); // 122.1 -> 121.1
    expect(previousOddBarPhase(track,0)).toBe(0);
    expect(previousOddBarPhase(track,5)).toBe(0); // 2.2 -> 1.1
    expect(previousOddBarPhase(track,8)).toBe(0); // 3.1 -> 1.1
  });
  it('uses the track grid rather than loop-relative bar numbers and never leaves the loop',()=>{
    const range={start:32,end:56}; // begins on 9.1
    expect(previousOddBarPhase(range,2)).toBe(0); // no earlier odd inside range
    expect(previousOddBarPhase(range,7)).toBe(0); // 10.4 -> 9.1
    expect(previousOddBarPhase(range,8)).toBe(0); // 11.1 -> 9.1
    expect(previousOddBarPhase(range,17)).toBe(8); // 13.2 -> 11.1
    expect(previousOddBarPhase({start:29.5,end:50},12)).toBe(2.5); // 11.2+ -> 9.1
    expect(previousOddBarPhase({start:33,end:34},.5)).toBe(0);
    expect(previousOddBarPhase({start:28,end:50},5)).toBe(4); // 9.2 -> 9.1 if 7.1 is outside selection
  });
});

describe('default backing track import group',()=>{
  const groups=[{id:'band',name:'Kapela',members:[]},{id:'r',name:'Random',members:[]}];
  it('preselects Random for every new import without creating duplicate groups',()=>{
    expect(importGroupSelection(groups,'')).toBe('r');
    expect(importGroupSelection(groups,'band',false)).toBe('r');
    expect(importGroupSelection([{id:'r',name:'random'}],'')).toBe('r');
    expect(importGroupSelection([groups[0]],'')).toBe('');
    expect(groups.length).toBe(2);
  });
  it('preserves explicit choices, including no group and a new group, during the current import',()=>{
    expect(importGroupSelection(groups,'band',true)).toBe('band');
    expect(importGroupSelection(groups,'',true)).toBe('');
    expect(importGroupSelection(groups,'__new__',true)).toBe('__new__');
    expect(importGroupSelection(groups,'removed',true)).toBe('r');
  });
});

describe('Pause and resume from the actual audible position',()=>{
  function fixture({start=0,end=500,bpm=145}={}){
    const createParam=()=>({value:0,setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){},setTargetAtTime(){}});
    const nodes=[];
    const ctx={currentTime:0,destination:{},createGain:()=>({gain:createParam(),connect(){},disconnect(){}}),
      createBufferSource:()=>{
        const node={playbackRate:createParam(),connect(){},disconnect(){},starts:[],stops:[],
          start(when,offset){this.starts.push([when,offset]);},stop(when){this.stops.push(when);}};
        nodes.push(node);return node;
      }};
    const audio=new BackingAudio({context:()=>ctx,status:()=>{},volumes:{music:.5,drums:1,click:1}});
    audio.enabled=true;audio.track={name:'Fixture',bpm,bars:(end-start)/4,beats:end-start};
    audio.selection={start,end};audio.buffer={duration:(end-start)*60/bpm};
    return {audio,ctx,nodes,bpm};
  }
  it('uses the audible source, not a future crossfade across a bar boundary, and cancels both',()=>{
    const {audio,ctx,nodes,bpm}=fixture();
    const firstAt=.06;
    audio.sync(ctx,firstAt,0,bpm);
    const boundary=firstAt+480*60/bpm; // 121.1
    ctx.currentTime=boundary-.05; // still on bar 120
    audio.sync(ctx,boundary,480,150); // new tempo scheduled 50 ms ahead
    expect(nodes).toHaveLength(2);
    audio.pause(ctx.currentTime);
    expect(audio.resumePhase).toBe(472); // 119.1, not 121.1
    expect(nodes[0].stops.at(-1)).toBe(ctx.currentTime);
    expect(nodes[1].stops.at(-1)).toBe(ctx.currentTime);
    expect(audio.playingSources.size).toBe(0);
    expect(audio.active).toBe(null);
    const restartAt=ctx.currentTime+4*60/150+.06;
    ctx.currentTime=restartAt-.05;audio.sync(ctx,restartAt,0,150);
    expect(nodes[2].starts[0][0]).toBe(restartAt);
    expect(nodes[2].starts[0][1]).toBeCloseTo(472*60/bpm,7);
    expect(beatLabel(audio.active.beat)).toBe('119.1');
    ctx.currentTime=restartAt+.5*60/150;audio.sync(ctx,ctx.currentTime,.5,150);
    expect(nodes).toHaveLength(3); // no extra start or phase shift after resume
  });
  it('does not rewind twice when paused during the count-in or before the queued resume begins',()=>{
    const {audio,ctx,nodes,bpm}=fixture();
    audio.sync(ctx,.06,0,bpm);
    ctx.currentTime=.06+478*60/bpm;audio.pause();
    expect(audio.resumePhase).toBe(472);
    audio.waitForCountIn();audio.pause();
    expect(audio.resumePhase).toBe(472);
    const scheduled=ctx.currentTime+.06;audio.sync(ctx,scheduled,0,bpm);
    ctx.currentTime=scheduled-.02;audio.pause();
    expect(audio.resumePhase).toBe(472);
    const restart=ctx.currentTime+.06;audio.sync(ctx,restart,0,bpm);
    expect(nodes[2].starts[0][1]).toBeCloseTo(472*60/bpm,7);
  });
  it('keeps the paused music anchor when selecting a different exercise, even repeatedly',()=>{
    for (const patterns of [ACCENT_EXERCISES,EXERCISES]) {
      const {audio,ctx,nodes,bpm}=fixture();
      audio.sync(ctx,.06,0,bpm);
      ctx.currentTime=.06+478*60/bpm;
      audio.pause(ctx.currentTime);
      expect(audio.resumePhase).toBe(472);
      // The manual selection path pauses rather than stopping the backing
      // controller. A new pattern starts at repetition one, with count-in.
      let cursor;
      for (const exercise of [3,7,patterns.length-1]) {
        audio.pause();
        cursor=startCursor('all',exercise,false);
        expect(audio.resumePhase).toBe(472);
        expect(audio.active).toBe(null);
        expect(nodes).toHaveLength(1);
      }
      cursor=resumeCursor(cursor,true);
      for(let i=0;i<4;i++)cursor=advanceCursor(cursor,'all',patterns.length);
      expect(cursor).toEqual({exercise:patterns.length-1,repetition:1,note:0,countIn:0});
      const restart=ctx.currentTime+4*60/bpm+.06;
      audio.sync(ctx,restart,0,bpm);
      expect(nodes[1].starts[0][1]).toBeCloseTo(472*60/bpm,7);
      expect(beatLabel(audio.selection.start+audio.active.beat)).toBe('119.1');
      audio.stop();
      audio.sync(ctx,restart+1,0,bpm);
      expect(nodes[2].starts[0][1]).toBe(0); // intentional Reset still starts over
    }
  });
  it('uses the original song grid with a saved loop, including a non-bar-aligned start',()=>{
    const {audio,ctx,nodes,bpm}=fixture({start:29.5,end:50});
    audio.sync(ctx,.06,0,bpm);
    ctx.currentTime=.06+12*60/bpm;audio.pause();
    expect(audio.resumePhase).toBe(2.5);
    const restart=ctx.currentTime+.06;audio.sync(ctx,restart,0,bpm);
    expect(nodes[1].starts[0][1]).toBeCloseTo(2.5*60/bpm,7);
    expect(beatLabel(audio.selection.start+audio.active.beat)).toBe('9.1');
  });
  it('tests the same restart cursor and four-click count-in used by Akcenty and Stick Control',()=>{
    for(const patterns of [ACCENT_EXERCISES,EXERCISES]){
      const {audio,ctx,nodes,bpm}=fixture();
      let cursor=startCursor('all',0,false);
      const firstAt=.06;
      // Use the actual eighth-note cursor with backingBeat increments of .5.
      for(let i=0;i<957;i++){
        const when=firstAt+i*30/bpm;
        ctx.currentTime=Math.max(0,when-.04);
        audio.sync(ctx,when,i*.5,bpm);
        cursor=advanceCursor(cursor,'all',patterns.length);
      }
      ctx.currentTime=firstAt+478.1*60/bpm;audio.pause(ctx.currentTime);
      expect(audio.resumePhase).toBe(472);
      const exercise=cursor.exercise;
      cursor=resumeCursor(cursor,true);
      let when=ctx.currentTime+.06;
      for(let i=0;i<4;i++){
        expect(cursor.countIn).toBe(4-i);
        expect(audio.active).toBe(null);
        ctx.currentTime=when;
        cursor=advanceCursor(cursor,'all',patterns.length);
        when+=60/bpm;
      }
      expect(cursor).toEqual({exercise,repetition:1,note:0,countIn:0});
      ctx.currentTime=when-.04;
      audio.sync(ctx,when,0,bpm);
      expect(nodes.at(-1).starts[0][0]).toBe(when);
      expect(nodes.at(-1).starts[0][1]).toBeCloseTo(472*60/bpm,7);
      expect(beatLabel(audio.selection.start+audio.active.beat)).toBe('119.1');
    }
  });
});
