// A regular editable GrooveScribe groove: 48 ticks per 4/4 bar support
// straight quarters/eighths/sixteenths and eighth-note triplets together.
export function subdivisionLadderQuery(tempo, metronomeFrequency) {
  const pattern=[12,6,4,3].map(step=>Array.from({length:48},(_,i)=>i%step===0?'o':'-').join('')).join('|');
  const empty=Array(4).fill('-'.repeat(48)).join('|');
  return '?TimeSig=4/4&Div=48&measures=4&Tempo='+encodeURIComponent(tempo)+'&Swing=0&MetronomeFreq='+encodeURIComponent(metronomeFrequency)+'&title=Subdivision%20ladder&S='+encodeURIComponent(pattern)+'&H='+encodeURIComponent(empty)+'&K='+encodeURIComponent(empty);
}
export function installExercises(writer) {
  const utils=writer.myGrooveUtils;
  const anchor=document.getElementById('exercisesAnchor');
  const menu=document.getElementById('exercisesContextMenu');
  const close=()=>utils.hideContextMenu(menu);
  anchor.addEventListener('click',event=>{
    event.stopPropagation();
    if(utils.visible_context_menu===menu){close();return;}
    const rect=anchor.getBoundingClientRect();
    menu.style.top=rect.bottom+'px';
    menu.style.left=Math.max(4,Math.min(rect.right-190,window.innerWidth-194))+'px';
    utils.showContextMenu(menu);
  });
  const stick=document.getElementById('stickControlAnchor');
  stick.addEventListener('click',()=>{
    try{sessionStorage.setItem('groovescribe.returnQuery.v1',window.location.search);}catch{}
    close();
  });
  document.getElementById('subdivisionLadder').addEventListener('click',()=>{
    close();
    if(globalThis.MIDI?.Player)utils.stopMIDI_playback();
    const tempo=utils.getTempo(),frequency=writer.getMetronomeFrequency();
    writer.permutationPopupClick('none');
    writer.loadNewGroove(subdivisionLadderQuery(tempo,frequency));
    if(!utils.shouldMIDIRepeat)utils.repeatMIDI_playback();
    window.dispatchEvent(new CustomEvent('gs:exercise-loaded'));
    window.scrollTo(0,0);
  });
  menu.addEventListener('keydown',event=>{
    event.stopPropagation();
    if(event.key==='Escape'){event.preventDefault();close();anchor.focus();}
  });
}
