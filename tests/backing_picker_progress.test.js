import {describe,it,expect} from 'vitest';
import {createTrackPicker, normalizeSongFilters, trackMatchesSongFilters, trackPickerLabel,isSongInProgress} from '../js/backing_track_picker.js';
import {completedExerciseIndices,songAchievementProgress} from '../js/song_achievements.js';

// Small DOM contract test: the picker uses only ordinary element methods and
// native click/change events. No browser, audio context or stored audio needed.
class Element extends EventTarget {
  constructor(tag){
    super();this.tag=tag;this.children=[];this.dataset={};this.attributes={};this.hidden=false;this.disabled=false;this.open=false;
    this.value='';this.checked=false;this._text='';const classes=new Set();
    this.classList={toggle:(name,on)=>on?classes.add(name):classes.delete(name),contains:name=>classes.has(name)};
  }
  set textContent(value){this._text=String(value);this.children=[];}
  get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this._text='';this.children=nodes;}
  setAttribute(name,value){this.attributes[name]=String(value);}
  removeAttribute(name){delete this.attributes[name];}
  focus(){}
  closest(){return null;}
  contains(node){return this===node||this.children.some(child=>child.contains?.(node));}
  findAll(predicate){return this.children.flatMap(child=>[...(predicate(child)?[child]:[]),...(child.findAll?.(predicate)||[])]);}
}
function withPicker(fn,filterSettings={},filterKeys=null) {
  const prior=globalThis.document;
  globalThis.document={createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})};
  try{
    const root=new Element('root'), trigger=new Element('button'), panel=new Element('div'), label=new Element('span');
    const dialog=new Element('dialog');
    root.closest=selector=>selector==='dialog'?dialog:null;
    panel.hidden=true;root.append(trigger,panel);dialog.append(root);
    const chosen=[],filterChanges=[];
    const achievements={
      a:{completed:[0,2,4]},
      b:{cleared:true,perfect:false},
      c:{bestMs:1200000,perfect:true},
    };
    const picker=createTrackPicker({root,trigger,panel,label,
      songFilters:filterSettings,filterKeys,getAchievement:id=>songAchievementProgress(achievements[id],12),
      onSelect:id=>chosen.push(id),onFiltersChanged:f=>filterChanges.push(f)});
    const tracks=[
      ['Group A',[{id:'a',name:'Partial',bpm:140},{id:'b',name:'Cleared',bpm:130}]],
      ['Group B',[{id:'c',name:'Perfect',bpm:120},{id:'d',name:'Not started',bpm:100}]],
      ['Group C',[{id:'e',name:'Fresh',bpm:90}]],
    ];
    picker.render(tracks,'b','Loading');picker.setDisabled(false);trigger.dispatchEvent(new Event('click'));
    const choice=id=>panel.findAll(el=>el.dataset?.trackId===id)[0];
    const filter=key=>panel.findAll(el=>el.dataset?.songFilter===key)[0];
    const change=(key,checked)=>{const input=filter(key);input.checked=checked;input.dispatchEvent(new Event('change'));};
    const details=()=>panel.findAll(el=>el.tag==='details');
    fn({picker,root,trigger,panel,label,choice,filter,change,details,chosen,filterChanges,achievements,tracks,dialog});
  }finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
}
describe('Song progress presentation',()=>{
  it('uses the exact scope total, excludes invalid/duplicate indices and expands prior clears',()=>{
    expect(completedExerciseIndices({completed:[0,0,3,-1,12,30,1.5]},12)).toEqual([0,3]);
    expect(songAchievementProgress({completed:[2,4,0]},12)).toEqual({completedCount:3,total:12,cleared:false,perfect:false});
    expect(songAchievementProgress({completed:[2,4,0]},24)).toEqual({completedCount:3,total:24,cleared:false,perfect:false});
    expect(completedExerciseIndices({bestMs:1331000,perfect:false},12)).toEqual(Array.from({length:12},(_,i)=>i));
    expect(songAchievementProgress({cleared:true,perfect:false},24)).toEqual({completedCount:24,total:24,cleared:true,perfect:false});
    expect(songAchievementProgress(undefined,24)).toBe(null);
  });
  it('adds partial progress after BPM and omits the count on completed songs',()=>{
    const track={name:'Track A',bpm:140};
    expect(trackPickerLabel(track,songAchievementProgress({completed:[1,2,3]},24))).toBe('Track A · 140 BPM (3/24)');
    expect(trackPickerLabel(track,songAchievementProgress({bestMs:1000,perfect:true},12))).toBe('Track A · 140 BPM - perfect time');
    expect(trackPickerLabel(track,null)).toBe('Track A · 140 BPM');
    expect(trackPickerLabel(track,songAchievementProgress({cleared:true,perfect:false},12))).toBe('Track A · 140 BPM');
  });
  it('keeps the two filters independent, and applies both without hiding partial songs',()=>{
    const partial=songAchievementProgress({completed:[0]},12);
    const cleared=songAchievementProgress({cleared:true,perfect:false},12);
    const perfect=songAchievementProgress({bestMs:1000,perfect:true},12);
    const filters=normalizeSongFilters({hideCompleted:false,hidePerfect:true});
    expect([partial,cleared,perfect,null].map(r=>trackMatchesSongFilters(r,filters))).toEqual([true,true,false,true]);
    expect([partial,cleared,perfect,null].map(r=>trackMatchesSongFilters(r,{hideCompleted:true}))).toEqual([true,false,false,true]);
    expect([partial,cleared,perfect,null].map(r=>trackMatchesSongFilters(r,{hideCompleted:true,hidePerfect:true}))).toEqual([true,false,false,true]);
    expect(normalizeSongFilters({hideCompleted:'true',hidePerfect:1})).toEqual({hideCompleted:false,hidePerfect:false,showInProgress:false});
    expect([partial,cleared,perfect,null].map(r=>trackMatchesSongFilters(r,{showInProgress:true}))).toEqual([true,false,false,false]);
    expect([partial,cleared,perfect,null].map(r=>trackMatchesSongFilters(r,{showInProgress:true,hideCompleted:true,hidePerfect:true}))).toEqual([true,false,false,false]);
    expect(isSongInProgress({completedCount:12,total:12,cleared:true})).toBe(false);
  });
  it('updates colored rows and distinct progress spans as an exercise is completed',()=>withPicker(({picker,choice,label,trigger,achievements})=>{
    expect(choice('a').textContent).toBe('Partial · 140 BPM (3/12)');
    const progress=choice('a').findAll(el=>el.className==='backing-picker-progress')[0];
    expect(progress.textContent).toBe(' (3/12)');
    expect(choice('a').classList.contains('backing-picker-cleared')).toBe(false);
    expect(choice('b').classList.contains('backing-picker-cleared')).toBe(true);
    expect(choice('b').findAll(el=>el.className==='backing-picker-progress')).toHaveLength(0);
    expect(trigger.classList.contains('backing-picker-cleared')).toBe(true);
    expect(label.textContent).toBe('Cleared · 130 BPM');
    achievements.a.completed.push(7);picker.updateSelection('a');
    expect(choice('a').textContent).toBe('Partial · 140 BPM (4/12)');
    expect(trigger.classList.contains('backing-picker-cleared')).toBe(false);
    expect(label.textContent).toBe('Partial · 140 BPM (4/12)');
    achievements.a={cleared:true,perfect:false};picker.updateSelection('a');
    expect(label.textContent).toBe('Partial · 140 BPM');
    expect(trigger.classList.contains('backing-picker-cleared')).toBe(true);
    expect(choice('a').findAll(el=>el.className==='backing-picker-progress')).toHaveLength(0);
  }));
  it('filter changes never select a track or replace the current selected song',()=>withPicker(({choice,change,chosen,label,filterChanges})=>{
    change('hidePerfect',true);
    expect(choice('a').hidden).toBe(false);
    expect(choice('b').hidden).toBe(false);
    expect(choice('c').hidden).toBe(true);
    change('hideCompleted',true);
    expect(choice('a').hidden).toBe(false);
    expect(choice('b').hidden).toBe(true);
    expect(choice('c').hidden).toBe(true);
    expect(label.textContent).toBe('Cleared · 130 BPM');
    expect(choice('b').attributes['aria-current']).toBe('true');
    expect(chosen).toEqual([]);
    expect(filterChanges).toEqual([{hideCompleted:false,hidePerfect:true,showInProgress:false},{hideCompleted:true,hidePerfect:true,showInProgress:false}]);
    choice('b').dispatchEvent(new Event('click'));expect(chosen).toEqual([]);
    choice('a').dispatchEvent(new Event('click'));expect(chosen).toEqual(['a']);
  }));
  it('updates visible group counts, hides empty groups and displays an empty-result message',()=>withPicker(({picker,choice,change,details,achievements,panel,chosen})=>{
    change('hideCompleted',true);
    expect(details()[0].findAll(el=>el.className==='backing-picker-count')[0].textContent).toBe('1');
    achievements.a={cleared:true};picker.updateSelection('b');
    expect(details()[0].hidden).toBe(true);expect(details()[1].open).toBe(true);
    expect(choice('a').hidden).toBe(true);
    achievements.d={cleared:true};achievements.e={cleared:true};picker.updateSelection('b');
    expect(details().every(group=>group.hidden)).toBe(true);
    expect(panel.findAll(el=>el.className==='backing-picker-empty')[0].hidden).toBe(false);
    change('hideCompleted',false);
    expect(details().every(group=>!group.hidden)).toBe(true);
    expect(panel.findAll(el=>el.className==='backing-picker-empty')[0].hidden).toBe(true);
    expect(chosen).toEqual([]);
  }));
  it('shows only songs in progress, without changing the selected song or other filters',()=>withPicker(({picker,choice,change,filter,chosen,label,achievements,filterChanges,panel})=>{
    change('showInProgress',true);
    expect(['a','b','c','d','e'].map(id=>choice(id).hidden)).toEqual([false,true,true,true,true]);
    expect(label.textContent).toBe('Cleared · 130 BPM');
    expect(chosen).toEqual([]);
    expect(filterChanges[0]).toEqual({hideCompleted:false,hidePerfect:false,showInProgress:true});
    achievements.a={cleared:true};picker.updateSelection('b');
    expect(panel.findAll(el=>el.className==='backing-picker-empty')[0].hidden).toBe(false);
    change('showInProgress',false);
    expect(['a','b','c','d','e'].map(id=>choice(id).hidden)).toEqual([false,false,false,false,false]);
    expect(filter('hideCompleted').checked).toBe(false);
    expect(filter('hidePerfect').checked).toBe(false);
    expect(chosen).toEqual([]);
  }));
  it('shows only Hide completed songs in the ladder picker and ignores stale other filters',()=>withPicker(({filter,choice,change,filterChanges,chosen})=>{
    expect(filter('hideCompleted').checked).toBe(false);
    expect(filter('hidePerfect')).toBeUndefined();
    expect(filter('showInProgress')).toBeUndefined();
    expect(choice('a').hidden).toBe(false);
    expect(choice('c').hidden).toBe(false);
    change('hideCompleted',true);
    expect(choice('b').hidden).toBe(true);
    expect(choice('c').hidden).toBe(true);
    expect(choice('d').hidden).toBe(false);
    expect(filterChanges[0]).toEqual({hideCompleted:true,hidePerfect:false,showInProgress:false});
    expect(chosen).toEqual([]);
  },{hidePerfect:true,showInProgress:true},['hideCompleted']));
  it('retains the saved filter checkboxes and does not add filters to ordinary grooves',()=>{
    withPicker(({filter,choice})=>{
      expect(filter('hidePerfect').checked).toBe(true);
      expect(filter('showInProgress').checked).toBe(false);
      expect(choice('c').hidden).toBe(true);
      expect(choice('b').hidden).toBe(false);
    },{hidePerfect:true});
    withPicker(({filter,choice})=>{
      expect(filter('showInProgress').checked).toBe(true);
      expect(choice('a').hidden).toBe(false);
      expect(choice('b').hidden).toBe(true);
    },{showInProgress:true});
    withPicker(({filter,choice})=>{
      expect(filter('showInProgress')).toBeUndefined();
      expect(filter('hidePerfect')).toBeUndefined();
      expect(choice('c').hidden).toBe(false);
    },null);
  });
});

describe('Picker dismissal and checkbox click targets',()=>{
  it('does not reflow the dialog before an outside pointer click is delivered',()=>withPicker(({root,trigger,panel,dialog})=>{
    const focusout=new Event('focusout');
    Object.defineProperty(focusout,'relatedTarget',{value:dialog});
    expect(panel.hidden).toBe(false);
    dialog.dispatchEvent(new Event('pointerdown'));
    root.dispatchEvent(focusout);
    expect(panel.hidden).toBe(false);
    dialog.dispatchEvent(new Event('pointerup'));
    expect(panel.hidden).toBe(false);
    dialog.dispatchEvent(new Event('click'));
    expect(panel.hidden).toBe(true);
    trigger.dispatchEvent(new Event('click'));
    expect(panel.hidden).toBe(false);
    root.dispatchEvent(focusout);
    expect(panel.hidden).toBe(true);
  }));
});
