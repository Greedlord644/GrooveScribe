import { describe, it, expect } from 'vitest';
import { readGrooveLibrary, updateGroove, undoGroove, addToGroup, removeFromGroup, moveInGroup, deleteGroove } from '../js/personal_groove_data.js';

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
