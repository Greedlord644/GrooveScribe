import {describe,it,expect} from 'vitest';
import {LadderSongTracker, ladderBackingSample, createLadderSongAchievements, seedLadderClears, saveLadderCompletion, LADDER_CLEAR_SECONDS, LADDER_ACHIEVEMENT_SCOPE, waitForNearLadderClear} from '../js/ladder_achievements.js';
import {achievementKey,readAchievements} from '../js/song_achievements.js';
import {localValues} from '../js/backup_data.js';

function setup() {
  const events=[];
  const tracker=new LadderSongTracker({onComplete:id=>events.push(id)});
  const sample=(audioNow,songId='a',sourceStart=0)=>tracker.observe({audioNow,songId,sourceStart});
  return {events,tracker,sample};
}
const memory=()=>{
  const data=new Map();
  return {get length(){return data.size},key:i=>[...data.keys()][i],getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};
};
const tracks=[
  {id:'top',name:'Twenty One Pilots - Routines In The Night'},
  {id:'bo',name:'Bad Omens – Dying To Love'},
  {id:'other',name:'Before We Die'}
];
describe('Subdivision ladder song clear',()=>{
  it('requires 600 seconds of actual audio, not the count-in or time before the source starts',()=>{
    const {events,sample,tracker}=setup();
    expect(LADDER_CLEAR_SECONDS).toBe(600);
    tracker.observe({});
    sample(50,'a',51);
    sample(650.999,'a',51);
    expect(events).toHaveLength(0);
    sample(651,'a',51);
    sample(900,'a',51);
    expect(events).toEqual(['a']);
  });
  it('discards all earlier time on pause, stop, music disable, switch, or count-in',()=>{
    for(const interrupt of ['reset','missing','switch']){
      const {events,tracker,sample}=setup();
      sample(0);sample(599);
      if(interrupt==='reset')tracker.reset();
      else if(interrupt==='missing')tracker.observe({});
      else sample(599.5,'b',599.5);
      sample(1000,'a',1000);
      sample(1599.9,'a',1000);expect(events).toHaveLength(0);
      sample(1600,'a',1000);expect(events).toEqual(['a']);
    }
  });
  it('continues across musical loops and crossfades but not a gap between sources',()=>{
    const {events,sample}=setup();
    sample(0);
    sample(300,'a',299);
    sample(600,'a',599);
    expect(events).toEqual(['a']);
    const second=setup();
    second.sample(0);
    second.sample(599,'a',600);
    second.sample(1199.9,'a',600);
    expect(second.events).toHaveLength(0);
    second.sample(1200,'a',600);expect(second.events).toEqual(['a']);
  });
  it('samples the actual source and rejects loading, paused, disabled and count-in states',()=>{
    const player={playing:true,ctx:{currentTime:7}};
    const controller={enabled:true,track:{id:'a'},buffer:{},playingSources:new Set([{when:2,until:10},{when:9,until:Infinity}])};
    expect(ladderBackingSample(controller,player,false)).toEqual({songId:'a',audioNow:7,sourceStart:2});
    player.ctx.currentTime=11;
    expect(ladderBackingSample(controller,player,false)).toEqual({songId:'a',audioNow:11,sourceStart:9});
    expect(ladderBackingSample(controller,player,true)).toEqual({});
    player.playing=false;expect(ladderBackingSample(controller,player,false)).toEqual({});
    expect(ladderBackingSample(controller,player,false,true).songId).toBe('a');
    controller.enabled=false;expect(ladderBackingSample(controller,player,false,true)).toEqual({});
    controller.enabled=true;controller.buffer=null;expect(ladderBackingSample(controller,player,false,true)).toEqual({});
  });
  it('does not let the ten-minute Time tolerance preempt a near first clear',()=>{
    expect(waitForNearLadderClear(600000,.4,false)).toBe(true);
    expect(waitForNearLadderClear(600000,0,false)).toBe(false);
    expect(waitForNearLadderClear(600000,2,false)).toBe(false);
    expect(waitForNearLadderClear(600000,.4,true)).toBe(false);
    expect(waitForNearLadderClear(300000,.4,false)).toBe(false);
    expect(waitForNearLadderClear(0,.4,false)).toBe(false);
    const {sample,tracker}=setup();
    sample(0);sample(599.6);
    expect(tracker.secondsUntilClear(599.6)).toBeCloseTo(.4);
  });
  it('persists by track ID with no perfect time, pops up only for the first clear and includes the record in backup',()=>{
    const storage=memory(), notices=[];
    const first=createLadderSongAchievements(storage,{notify:m=>notices.push(m)});
    first.tracker.observe({songId:'a',audioNow:10,sourceStart:10});
    first.tracker.observe({songId:'a',audioNow:610,sourceStart:10});
    expect(first.getAchievement('a')).toEqual({cleared:true});
    const second=createLadderSongAchievements(storage,{notify:m=>notices.push(m)});
    expect(second.getAchievement('a')).toEqual({cleared:true});
    second.tracker.observe({songId:'a',audioNow:0,sourceStart:0});
    second.tracker.observe({songId:'a',audioNow:600,sourceStart:0});
    expect(notices).toEqual(['Song cleared!']);
    expect(readAchievements(storage,'stick')).toEqual(Object.create(null));
    expect(readAchievements(storage,'akcenty')).toEqual(Object.create(null));
    expect(JSON.parse(localValues(storage)[achievementKey(LADDER_ACHIEVEMENT_SCOPE)])).toEqual({a:{cleared:true}});
  });
  it('seeds only the two exact historical tracks for the owner, one at a time, without overwriting existing records',()=>{
    const storage=memory(),records=Object.create(null);
    expect(seedLadderClears(storage,tracks,records)).toBe(false);
    storage.setItem('gsbackup.state.v1',JSON.stringify({base:'owner',last:'backup'}));
    expect(seedLadderClears(storage,[tracks[0]],records)).toBe(true);
    expect(records.top).toEqual({cleared:true});
    expect(seedLadderClears(storage,tracks,records)).toBe(true);
    expect(records.bo).toEqual({cleared:true});
    expect(records.other).toBeUndefined();
    expect(seedLadderClears(storage,tracks,records)).toBe(false);
    expect(saveLadderCompletion(records,'top')).toBe(false);
    expect(saveLadderCompletion(records,'other')).toBe(true);
    expect(readAchievements(storage,'stick')).toEqual(Object.create(null));
  });
});
