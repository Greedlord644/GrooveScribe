import { describe, expect, it } from 'vitest';
import { normalizePreferences } from '../js/backing_ui.js';
import { createGrooveVolume, changeGrooveVolume, effectiveGrooveVolumes, normalizeGrooveVolume, grooveMixerTarget, sameGrooveMixerTarget } from '../js/groove_volume.js';
import { readGrooveLibrary, updateGroove, undoGroove, deleteGroove } from '../js/personal_groove_data.js';

describe('individual saved groove volume', () => {
  const global = () => normalizePreferences({track:'song-a', volumes:{drums:.8,click:.9},musicVolumes:{'song-a':.7,'song-b':1.2}});
  it('initializes from global without changing global or other grooves', () => {
    const settings = global();
    const snapshot = JSON.stringify(settings);
    let local = createGrooveVolume(settings);
    local = changeGrooveVolume(local,'drums',.2,settings.track);
    local = changeGrooveVolume(local,'click',0,settings.track);
    local = changeGrooveVolume(local,'music',1.45,settings.track);
    expect(effectiveGrooveVolumes(settings,local)).toEqual({drums:.2,click:0,music:1.45});
    expect(effectiveGrooveVolumes(settings,null)).toEqual({drums:.8,click:.9,music:.7});
    expect(JSON.stringify(settings)).toBe(snapshot);
  });
  it('keeps individual music volumes separate by track, with global fallback for other tracks', () => {
    const settings = global();
    let local = changeGrooveVolume(createGrooveVolume(settings),'music',.4,'song-a');
    settings.track='song-b';
    expect(effectiveGrooveVolumes(settings,local).music).toBe(1.2);
    local = changeGrooveVolume(local,'music',0,'song-b');
    expect(effectiveGrooveVolumes(settings,local).music).toBe(0);
    settings.track='song-a';
    expect(effectiveGrooveVolumes(settings,local).music).toBe(.4);
    expect(effectiveGrooveVolumes(settings,null).music).toBe(.7);
  });
  it('survives serialization, musical edits, undo and deletion with the saved item', () => {
    const settings = global();
    const volume = changeGrooveVolume(createGrooveVolume(settings),'drums',.25,settings.track);
    const item = {id:'g1',name:'Practice',query:'?Tempo=100',volume};
    const library = readGrooveLibrary(JSON.stringify({items:[item],groups:[]}));
    expect(effectiveGrooveVolumes(settings,library.items[0].volume).drums).toBe(.25);
    const updated = updateGroove(library.items[0],{query:'?Tempo=120'},'later');
    expect(effectiveGrooveVolumes(settings,updated.volume).drums).toBe(.25);
    const restored = undoGroove(updated,'later still');
    expect(effectiveGrooveVolumes(settings,restored.volume).drums).toBe(.25);
    expect(deleteGroove(library,'g1').items).toHaveLength(0);
  });
  it('clamps values and supports zero, while removing the override returns to global', () => {
    const settings = global();
    const local=normalizeGrooveVolume({drums:4,click:-1,musicVolumes:{'song-a':99}});
    expect(effectiveGrooveVolumes(settings,local)).toEqual({drums:1,click:0,music:1.5});
    expect(effectiveGrooveVolumes(settings,null)).toEqual({drums:.8,click:.9,music:.7});
    expect(normalizeGrooveVolume(null)).toBe(null);
  });
});

describe('volume edit ownership', () => {
  const settings = {track:'song-a'};
  const a = {id:'A',volume:{drums:.7,click:1}};
  const b = {id:'B'};
  it('does not redirect a delayed individual edit to global or a second saved groove', () => {
    const old = grooveMixerTarget(settings,a);
    expect(sameGrooveMixerTarget(old,grooveMixerTarget(settings,b))).toBe(false);
    expect(sameGrooveMixerTarget(old,grooveMixerTarget(settings,null))).toBe(false);
    expect(sameGrooveMixerTarget(old,grooveMixerTarget(settings,{...a,volume:null}))).toBe(false);
    expect(sameGrooveMixerTarget(old,grooveMixerTarget(settings,{...a,id:'C'}))).toBe(false);
    expect(sameGrooveMixerTarget(old,grooveMixerTarget(settings,{...a,volume:{drums:.3,click:1}}))).toBe(true);
  });
  it('invalidates delayed music edits when the track changes even in the same groove', () => {
    const old = grooveMixerTarget(settings,a);
    expect(sameGrooveMixerTarget(old,grooveMixerTarget({track:'song-b'},a))).toBe(false);
    expect(sameGrooveMixerTarget(null,old)).toBe(false);
  });
});
