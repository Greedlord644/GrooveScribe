// The picker is presentation-only: opening a group never selects audio.
// Native buttons and disclosure elements support keyboard and touch operation.
export function trackPickerLabel(track, achievement) {
  return track.name + (track.genre ? ' — ' + track.genre : '') + ' · ' + track.bpm + ' BPM' + (achievement?.perfect ? ' - perfect time' : '');
}
export function initialExpandedSection(sections,id) {
  if(sections.length===1)return 0;
  return sections.findIndex(([,members])=>members.some(t=>t.id===id));
}
export function createTrackPicker({root,trigger,panel,label,onSelect,getAchievement=()=>null}) {
  let sections=[],selected='',emptyLabel='Loading tracks…';
  let disabled=true;
  const close=(focus=false)=>{
    panel.hidden=true;trigger.setAttribute('aria-expanded','false');
    if(focus&&!trigger.disabled)trigger.focus();
  };
  function updateSelection(id) {
    selected=id;
    const track=sections.flatMap(([,members])=>members).find(t=>t.id===id);
    const achievement=track&&getAchievement(track.id);
    label.textContent=track?trackPickerLabel(track,achievement):emptyLabel;
    trigger.classList.toggle('backing-picker-cleared',!!achievement);
    const tracks=new Map(sections.flatMap(([,members])=>members).map(t=>[t.id,t]));
    for(const choice of panel.querySelectorAll('[data-track-id]')){
      const item=tracks.get(choice.dataset.trackId),record=getAchievement(choice.dataset.trackId);
      if(item)choice.textContent=trackPickerLabel(item,record);
      choice.classList.toggle('backing-picker-cleared',!!record);
      if(choice.dataset.trackId===selected)choice.setAttribute('aria-current','true');
      else choice.removeAttribute('aria-current');
    }
  }
  function render(next,id,placeholder) {
    sections=next.filter(([,members])=>members.length);
    emptyLabel=placeholder;
    panel.replaceChildren();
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
      for(const track of members){
        const choice=document.createElement('button');choice.type='button';choice.className='backing-picker-option';
        choice.dataset.trackId=track.id;choice.textContent=trackPickerLabel(track);
        choice.addEventListener('click',()=>{
          if(disabled)return;
          close(true);
          // Reselecting a track can enable music without changing tempo.
          onSelect(track.id);
        });
        list.append(choice);
      }
      group.append(list);panel.append(group);
    });
    updateSelection(id);
  }
  trigger.addEventListener('click',()=>{
    if(disabled)return;
    if(!panel.hidden){close();return;}
    panel.hidden=false;trigger.setAttribute('aria-expanded','true');
  });
  root.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!panel.hidden){e.preventDefault();e.stopPropagation();close(true);}
  });
  root.addEventListener('focusout',e=>{
    if(e.relatedTarget&&!root.contains(e.relatedTarget))close();
  });
  root.closest('dialog')?.addEventListener('pointerdown',e=>{
    if(!root.contains(e.target))close();
  });
  root.closest('dialog')?.addEventListener('close',()=>close());
  return {
    render,updateSelection,close,
    setDisabled(value){disabled=!!value;trigger.disabled=disabled;if(disabled)close();}
  };
}
