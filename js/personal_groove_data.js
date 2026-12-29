// Backwards-compatible personal groove library. GPL v2.
export function readGrooveLibrary(raw) {
  if (!raw) return { items: [], groups: [] };
  const parsed = JSON.parse(raw);
  const library = Array.isArray(parsed) ? { items: parsed, groups: [] } : parsed;
  if (!Array.isArray(library?.items) || !Array.isArray(library?.groups)) throw new Error('Invalid groove library');
  const items = library.items.filter(item => item && typeof item.id === 'string' &&
    typeof item.name === 'string' && typeof item.query === 'string' && item.query.startsWith('?')).map(item =>
    !item.createdAt && !item.firstSavedAt && item.updatedAt ? {...item, firstSavedAt: item.updatedAt} : item);
  const ids = new Set(items.map(item => item.id));
  const groups = library.groups.filter(group => group && typeof group.id === 'string' &&
    typeof group.name === 'string' && Array.isArray(group.members)).map(group => ({
    ...group, members: [...new Set(group.members.filter(id => ids.has(id)))],
  }));
  return { items, groups };
}
export function updateGroove(item, snapshot, updatedAt) {
  return {...item, ...snapshot, updatedAt, previous: {query: item.query, legend: item.legend}};
}
export function undoGroove(item, updatedAt) {
  if (!item.previous) return item;
  const { previous, ...rest } = item;
  return {...rest, ...previous, updatedAt};
}
export function addToGroup(groups, groupId, itemId) {
  return groups.map(group => group.id === groupId && !group.members.includes(itemId)
    ? {...group, members: [...group.members, itemId]} : group);
}
export function removeFromGroup(groups, groupId, itemId) {
  return groups.map(group => group.id === groupId
    ? {...group, members: group.members.filter(id => id !== itemId)} : group);
}
export function moveInGroup(groups, groupId, itemId, offset) {
  return groups.map(group => {
    if (group.id !== groupId) return group;
    const from = group.members.indexOf(itemId), to = from + offset;
    if (from < 0 || to < 0 || to >= group.members.length) return group;
    const members = [...group.members];
    [members[from], members[to]] = [members[to], members[from]];
    return {...group, members};
  });
}
export function deleteGroove(library, id) {
  return {items: library.items.filter(item => item.id !== id),
    groups: library.groups.map(group => ({...group, members: group.members.filter(member => member !== id)}))};
}
