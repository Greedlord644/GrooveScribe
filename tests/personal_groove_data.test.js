import { describe, it, expect } from 'vitest';
import { readGrooveLibrary, updateGroove, undoGroove, addToGroup, removeFromGroup, moveInGroup, deleteGroove, childGroups, orderedGroups, groupPath, groupNameTaken, moveGroup, deleteGroup, moveToSubgroup, saveNewGroove } from '../js/personal_groove_data.js';

const item = {id:'a', name:'Rock', query:'?Tempo=80', legend:false, updatedAt:'2026-12-29T12:00:00Z'};

describe('personal groove library', () => {
  it('preserves the previous format and date without inventing a creation date', () => {
    const data = readGrooveLibrary(JSON.stringify([item]));
    expect(data.items[0]).toMatchObject(item);
    expect(data.items[0].firstSavedAt).toBe(item.updatedAt);
    expect(data.items[0].createdAt).toBeUndefined();
    expect(data.groups).toEqual([]);
  });
  it('undoes precisely one saved update and preserves the name/date', () => {
    const updated = updateGroove({...item, createdAt: item.updatedAt}, {query:'?Tempo=120', legend:true}, 'new');
    const restored = undoGroove({...updated, name:'Renamed'}, 'later');
    expect(restored).toMatchObject({name:'Renamed', query:item.query, legend:false, createdAt:item.updatedAt});
    expect(restored.previous).toBeUndefined();
  });
  it('supports ordered multi-group membership, avoids duplicate membership and preserves other groups', () => {
    const groups = [{id:'g',name:'Group',members:['a','b']},{id:'h',name:'Other',members:['a']}];
    expect(addToGroup(groups, 'g', 'a')).toEqual(groups);
    expect(moveInGroup(groups, 'g', 'b', -1)[0].members).toEqual(['b','a']);
    expect(removeFromGroup(groups, 'g', 'a')[1].members).toEqual(['a']);
    const deleted = deleteGroove({items:[item],groups},'a');
    expect(deleted.items).toEqual([]);
    expect(deleted.groups.map(g => g.members)).toEqual([['b'],[]]);
  });
});

describe('nested personal groups', () => {
  const b = {...item, id:'b', name:'Fill'};
  const groups = [
    {id:'g',name:'Songs',members:['a','b']},
    {id:'h',name:'Other',members:['a']},
    {id:'s',parentId:'g',name:'Verse',members:['b']},
    {id:'t',parentId:'g',name:'Chorus',members:[]},
    {id:'u',parentId:'h',name:'Verse',members:[]},
  ];
  it('keeps existing groups and item IDs and preserves subgroups on storage round trips', () => {
    const data = readGrooveLibrary(JSON.stringify({items:[item,b],groups}));
    expect(data.groups).toEqual(groups);
    expect(childGroups(data.groups).map(g=>g.id)).toEqual(['g','h']);
    expect(orderedGroups(data.groups).map(g=>g.id)).toEqual(['g','s','t','h','u']);
    expect(groupPath(data.groups, data.groups[2])).toBe('Songs / Verse');
    expect(groupNameTaken(data.groups,'verse','g')).toBe(true);
    expect(groupNameTaken(data.groups,'verse','h','u')).toBe(false);
  });
  it('saves a new groove directly to an existing subgroup in one library update', () => {
    const newItem = {...item, id:'c', name:'New fill'};
    const library = {items:[item,b],groups};
    const saved = saveNewGroove(library, newItem, 's');
    expect(saved.items).toEqual([newItem,item,b]);
    expect(saved.groups.map(g=>g.members)).toEqual([['a','b'],['a'],['b','c'],[],[]]);
    expect(library.groups[2].members).toEqual(['b']);
    const restored = readGrooveLibrary(JSON.stringify(saved));
    expect(restored.groups[2].members).toEqual(['b','c']);
  });
  it('also permits saving to a top-level group or without any group', () => {
    const newItem = {...item, id:'c', name:'New fill'};
    const library = {items:[item,b],groups};
    expect(saveNewGroove(library,newItem,'g').groups[0].members).toEqual(['a','b','c']);
    expect(saveNewGroove(library,newItem).groups).toEqual(groups);
    expect(saveNewGroove(library,newItem).items[0]).toEqual(newItem);
  });
  it('moves a groove to a subgroup without duplicating it or affecting its other memberships', () => {
    const moved = moveToSubgroup(groups,'g','s','a');
    expect(moved[0].members).toEqual(['b']);
    expect(moved[1].members).toEqual(['a']);
    expect(moved[2].members).toEqual(['b','a']);
    expect(moveToSubgroup(moved,'g','s','a')).toEqual(moved);
    expect(moveToSubgroup(moved,'g','u','a')).toBe(moved);
  });
  it('reorders subgroups, and deleting a parent only removes grouping, never grooves', () => {
    expect(childGroups(moveGroup(groups,'t',-1),'g').map(g=>g.id)).toEqual(['t','s']);
    expect(moveGroup(groups,'t',1)).toBe(groups);
    expect(deleteGroup(groups,'s').map(g=>g.id)).toEqual(['g','h','t','u']);
    const remaining = deleteGroup(groups,'g');
    expect(remaining.map(g=>g.id)).toEqual(['h','u']);
    expect(readGrooveLibrary(JSON.stringify({items:[item,b],groups:remaining})).items).toHaveLength(2);
  });
  it('recovers orphaned subgroups without dropping any saved grooves', () => {
    const saved=readGrooveLibrary(JSON.stringify({items:[item],groups:[{id:'s',name:'Verse',parentId:'missing',members:['a']}]}));
    expect(saved.groups).toEqual([{id:'s',name:'Verse',members:['a']}]);
  });
});
