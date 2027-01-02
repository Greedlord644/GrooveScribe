// A regular editable GrooveScribe groove: 48 ticks per 4/4 bar support
// straight quarters/eighths/sixteenths and eighth-note triplets together.
import { ladderPageQuery, isLadderPage, LADDER_PAGE, LADDER_RETURN_KEY } from './subdivision_ladder.js?v=1';
export const subdivisionLadderQuery = ladderPageQuery;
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
    utils.showContextMenu(menu);
    menu.style.left=Math.max(4,Math.min(rect.right-menu.offsetWidth,window.innerWidth-menu.offsetWidth-4))+'px';
  });
  for (const id of ['stickControlAnchor','akcentyAnchor','akcenty16Anchor']) document.getElementById(id)?.addEventListener('click',()=>{
    try{sessionStorage.setItem('groovescribe.returnQuery.v1',window.location.search);}catch{}
    close();
  });
  document.getElementById('subdivisionLadder').addEventListener('click',()=>{
    close();
    if(isLadderPage(window.location.search)) return;
    if(globalThis.MIDI?.Player)utils.stopMIDI_playback();
    const tempo=utils.getTempo(),frequency=writer.getMetronomeFrequency();
    try { sessionStorage.setItem(LADDER_RETURN_KEY, window.location.search); } catch {}
    window.location.href='./index.html'+subdivisionLadderQuery(tempo,frequency)+'&Exercise='+LADDER_PAGE+'&Mode=view';
  });
  menu.addEventListener('keydown',event=>{
    event.stopPropagation();
    if(event.key==='Escape'){event.preventDefault();close();anchor.focus();}
  });
}
