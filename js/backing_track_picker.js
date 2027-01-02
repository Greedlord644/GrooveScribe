import { isSongCleared } from './song_achievements.js?v=4';

// The picker is presentation-only: opening a group or changing a song filter
// must never select, start, stop, or alter the tempo of any audio.
export function isSongInProgress(achievement) {
  return !isSongCleared(achievement) && achievement?.completedCount > 0 && achievement.completedCount < achievement.total;
}
function progressLabel(achievement) {
  return isSongInProgress(achievement)
    ? ' (' + achievement.completedCount + '/' + achievement.total + ')' : '';
}
function trackDetail(track, achievement) {
  return (track.genre ? ' — ' + track.genre : '') + ' · ' + track.bpm + ' BPM' + (achievement?.perfect ? ' - perfect time' : '');
}
export function trackPickerLabel(track, achievement) {
  return track.name + trackDetail(track, achievement) + progressLabel(achievement);
}
function setTrackLabel(element, track, achievement) {
  const progress = progressLabel(achievement);
  if (!progress) {
    element.textContent = trackPickerLabel(track, achievement);
    return;
  }
  const count = document.createElement('span');
  count.className = 'backing-picker-progress';
  count.textContent = progress;
  element.replaceChildren(document.createTextNode(track.name + trackDetail(track, achievement)), count);
}
export function initialExpandedSection(sections,id) {
  if(sections.length===1)return 0;
  return sections.findIndex(([,members])=>members.some(t=>t.id===id));
}
export function normalizeSongFilters(filters) {
  return {hideCompleted: filters?.hideCompleted === true, hidePerfect: filters?.hidePerfect === true, showInProgress: filters?.showInProgress === true};
}
export function trackMatchesSongFilters(achievement, filters) {
  return !(filters?.hideCompleted && isSongCleared(achievement)) &&
    !(filters?.hidePerfect && achievement?.perfect === true) &&
    (!filters?.showInProgress || isSongInProgress(achievement));
}
const songFilterOptions = [['hideCompleted','Hide completed songs'],['hidePerfect','Hide songs with perfect time'],['showInProgress','Show songs in progress']];
export function createTrackPicker({root,trigger,panel,label,onSelect,getAchievement=()=>null,songFilters=null,filterKeys=null,onFiltersChanged=()=>{}}) {
  let sections=[],groups=[],selected='',emptyLabel='Loading tracks…';
  let disabled=true,emptyMessage=null;
  const hasFilters=songFilters!==null;
  const filterOptions = songFilterOptions.filter(([key]) => !filterKeys || filterKeys.includes(key));
  let filters=normalizeSongFilters(songFilters);
  for (const [key] of songFilterOptions) if (!filterOptions.some(([allowed]) => allowed === key)) filters[key]=false;
  const close=(focus=false)=>{
    panel.hidden=true;trigger.setAttribute('aria-expanded','false');
    if(focus&&!trigger.disabled)trigger.focus();
  };
  function updateSelection(id,revealFirst=false) {
    selected=id;
    const track=sections.flatMap(([,members])=>members).find(t=>t.id===id);
    const achievement=track&&getAchievement(track.id);
    if(track)setTrackLabel(label,track,achievement);
    else label.textContent=emptyLabel;
    trigger.classList.toggle('backing-picker-cleared',isSongCleared(achievement));

    const previouslyOpen=groups.some(({group})=>group.open&&!group.hidden);
    let visibleCount=0;
    for(const {group,count,items} of groups){
      let visible=0;
      for(const {track:item,choice} of items){
        const record=getAchievement(item.id);
        setTrackLabel(choice,item,record);
        choice.classList.toggle('backing-picker-cleared',isSongCleared(record));
        choice.hidden=hasFilters&&!trackMatchesSongFilters(record,filters);
        if(!choice.hidden)visible++;
        if(item.id===selected)choice.setAttribute('aria-current','true');
        else choice.removeAttribute('aria-current');
      }
      group.hidden=visible===0;
      count.textContent=String(visible);
      visibleCount+=visible;
    }
    if(hasFilters&&(revealFirst||previouslyOpen)&&!groups.some(({group})=>group.open&&!group.hidden)){
      const first=groups.find(({group})=>!group.hidden);
      if(first)first.group.open=true;
    }
    if(emptyMessage)emptyMessage.hidden=visibleCount>0||sections.length===0;
  }
  function render(next,id,placeholder) {
    sections=next.filter(([,members])=>members.length);
    emptyLabel=placeholder;
    groups=[];
    panel.replaceChildren();
    emptyMessage=null;
    if(hasFilters){
      const controls=document.createElement('div');controls.className='backing-picker-filters';
      controls.setAttribute('role','group');controls.setAttribute('aria-label','Song filters');
      for(const [key,text] of filterOptions){
        const row=document.createElement('label');
        const input=document.createElement('input');input.type='checkbox';input.checked=filters[key];
        input.dataset.songFilter=key;
        input.addEventListener('change',()=>{
          filters={...filters,[key]:input.checked};
          onFiltersChanged({...filters});
          updateSelection(selected,true);
        });
        row.append(input,document.createTextNode(text));controls.append(row);
      }
      panel.append(controls);
    }
    // Keep the familiar single-group view expanded. With several groups,
    // start with the first group containing the current track expanded.
    const expanded=initialExpandedSection(sections,id);
    sections.forEach(([name,members],index)=>{
      const group=document.createElement('details');group.className='backing-picker-group';group.open=index===expanded;
      const heading=document.createElement('summary');
      const groupName=document.createElement('span');groupName.textContent=name;
      const count=document.createElement('span');count.className='backing-picker-count';count.textContent=String(members.length);
      heading.append(groupName,count);group.append(heading);
      const list=document.createElement('div');list.className='backing-picker-options';
      const items=[];
      for(const track of members){
        const choice=document.createElement('button');choice.type='button';choice.className='backing-picker-option';
        choice.dataset.trackId=track.id;
        choice.addEventListener('click',()=>{
          if(disabled||choice.hidden)return;
          close(true);
          // Reselecting a track can enable music without changing tempo.
          onSelect(track.id);
        });
        list.append(choice);items.push({track,choice});
      }
      group.append(list);panel.append(group);groups.push({group,count,items});
    });
    if(hasFilters){
      emptyMessage=document.createElement('div');emptyMessage.className='backing-picker-empty';emptyMessage.setAttribute('role','status');
      emptyMessage.textContent='No songs match these filters.';emptyMessage.hidden=true;
      panel.append(emptyMessage);
    }
    updateSelection(id,hasFilters&&(filters.hideCompleted||filters.hidePerfect||filters.showInProgress));
  }
  trigger.addEventListener('click',()=>{
    if(disabled)return;
    if(!panel.hidden){close();return;}
    panel.hidden=false;trigger.setAttribute('aria-expanded','true');
  });
  root.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!panel.hidden){e.preventDefault();e.stopPropagation();close(true);}
  });
  // Wait until an outside click is delivered. Closing on pointer-down or
  // its focusout can resize/recenter the modal and move the clicked label
  // or button away from the mouse before pointer-up.
  const dialog=root.closest('dialog');
  let pointerPressed=false;
  dialog?.addEventListener('pointerdown',()=>{pointerPressed=true;},true);
  dialog?.addEventListener('pointerup',()=>{pointerPressed=false;},true);
  dialog?.addEventListener('pointercancel',()=>{pointerPressed=false;},true);
  root.addEventListener('focusout',e=>{
    if(!pointerPressed&&e.relatedTarget&&!root.contains(e.relatedTarget))close();
  });
  dialog?.addEventListener('click',e=>{
    pointerPressed=false;
    if(!root.contains(e.target))close();
  });
  dialog?.addEventListener('close',()=>{pointerPressed=false;close();});
  return {
    render,updateSelection,close,
    setDisabled(value){disabled=!!value;trigger.disabled=disabled;if(disabled)close();}
  };
}
