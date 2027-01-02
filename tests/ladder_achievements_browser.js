import {installGrooveBacking} from '../js/backing_ui.js?v=34';
import {achievementKey} from '../js/song_achievements.js?v=5';

const $=id=>document.getElementById(id);
const assert=(condition,message)=>{if(!condition)throw Error(message);};
const memory=new Map();
Object.defineProperty(window,'localStorage',{value:{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)}});
localStorage.setItem('gsbackup.state.v1',JSON.stringify({base:'isolated test',last:'test backup'}));
// Four seconds of silence in a valid PCM WAV, no external audio or track library.
const rate=8000, samples=rate*4;
const wav=new ArrayBuffer(44+samples*2),view=new DataView(wav);
const tag=(offset,s)=>[...s].forEach((c,i)=>view.setUint8(offset+i,c.charCodeAt(0)));
tag(0,'RIFF');view.setUint32(4,wav.byteLength-8,true);tag(8,'WAVE');tag(12,'fmt ');
view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);
tag(36,'data');view.setUint32(40,samples*2,true);
const file=new Blob([wav],{type:'audio/wav'});
const tracks=[
  {id:'top',name:'Twenty One Pilots - Routines In The Night'},
  {id:'bo',name:'Bad Omens - Dying To Love'},
  {id:'fresh',name:'Synthetic test track'}
].map(t=>({...t,file,bpm:120,start:0}));
Object.defineProperty(window,'indexedDB',{value:{open(){
  const req={result:{close(){},transaction(){
    const tx={objectStore(){return {getAll(){const result={result:tracks};queueMicrotask(()=>tx.oncomplete?.());return result;}}}};
    return tx;
  }}};
  queueMicrotask(()=>req.onsuccess?.());
  return req;
}}});
window.MIDI={Player:{ctx:new AudioContext(),playing:false}};
const player=MIDI.Player;
let tempo=120;
const utils={grooveUtilsUniqueIndex:42,getTempo:()=>tempo,setTempo:n=>{tempo=n;},isPlaying:()=>player.playing,
  midiEventCallbacks:{playEvent(){},pauseEvent(){player.playing=false;},stopEvent(){player.playing=false;}},
  pauseMIDI_playback(){this.midiEventCallbacks.pauseEvent();},
  stopMIDI_playback(){this.midiEventCallbacks.stopEvent();}};
const backing=installGrooveBacking({myGrooveUtils:utils},{ladderClearSeconds:1.2});
const out=$('results'),passes=[];
const pass=text=>{passes.push('PASS '+text);out.textContent=passes.join('\n');};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const wait=async(test,timeout=5000)=>{const end=performance.now()+timeout;while(!test()){if(performance.now()>end)throw Error('Timed out waiting for expected state');await delay(20);}};
const key=achievementKey('ladder'), cleared=id=>JSON.parse(localStorage.getItem(key)||'{}')[id]?.cleared===true;
const row=id=>backing.dialog.querySelector('[data-track-id="'+id+'"]');
const toast=document.querySelector('.ladder-achievement-toast');
function batch(countIn) {
  utils.practiceCountIn=countIn;
  player.onBackingBatch({ctx:player.ctx,when:player.ctx.currentTime+.02,requestedMs:0,offsetMs:0,durationMs:8000,bpm:tempo});
}
function start(countIn=false,fresh=true) {
  utils.backingBegin(fresh);player.playing=true;batch(countIn);utils.midiEventCallbacks.playEvent();
}
$('run').addEventListener('click',async()=>{
  $('run').disabled=true;
  try {
    await player.ctx.resume();
    await wait(()=>!!row('fresh'));
    assert(cleared('top')&&cleared('bo')&&!cleared('fresh'),'Historical owner migration failed');
    assert(row('top').classList.contains('backing-picker-cleared')&&row('bo').classList.contains('backing-picker-cleared'),'Historical rows not colored');
    $('grooveMusic').click();$('backing-track').click();
    const filters=backing.dialog.querySelectorAll('[data-song-filter]');
    assert(filters.length===1&&filters[0].dataset.songFilter==='hideCompleted','Unexpected ladder filter');
    filters[0].closest('label').click();
    assert(filters[0].checked&&row('top').hidden&&row('bo').hidden&&!row('fresh').hidden,'Hide completed failed');
    filters[0].closest('label').click();
    assert(!row('top').hidden&&!row('bo').hidden,'Completed songs did not return');
    row('fresh').click();
    await wait(()=>backing.controller.track?.id==='fresh'&&!!backing.controller.buffer);
    backing.dialog.querySelector('.backing-done').click();
    assert(backing.controller.enabled,'Selecting a track did not enable music');
    pass('Historical tracks seeded and colored; exactly one working Hide completed filter');
    start(true);
    await delay(1450);
    assert(!cleared('fresh')&&toast.hidden,'Count-in incorrectly cleared the song');
    batch(false);
    await delay(750);
    utils.pauseMIDI_playback();
    await delay(450);
    assert(!cleared('fresh'),'Partial playback and pause incorrectly cleared the song');
    start(false,false);
    await delay(750);
    assert(!cleared('fresh'),'Time from before pause was carried over');
    await wait(()=>cleared('fresh'));
    assert(player.playing&&!toast.hidden&&toast.textContent.includes('Song cleared!'),'Achievement stopped playback or missed toast');
    assert(row('fresh').classList.contains('backing-picker-cleared'),'Newly cleared track not colored');
    assert(!localStorage.getItem(achievementKey('stick'))&&!localStorage.getItem(achievementKey('akcenty')),'Other exercise records changed');
    pass('Actual backing audio time only; count-in and pause excluded; notification does not interrupt playback');
    utils.stopMIDI_playback();
    toast.hidden=true;
    start(false);
    await delay(1500);
    assert(toast.hidden,'Repeated achievement notification');
    utils.stopMIDI_playback();
    pass('Cleared state persisted by track ID and toast appeared only on first completion');
    out.textContent='3/3 browser checks passed.\n'+passes.join('\n');
  }catch(error){utils.stopMIDI_playback();out.textContent=passes.join('\n')+'\nFAIL '+error.message;}
});
