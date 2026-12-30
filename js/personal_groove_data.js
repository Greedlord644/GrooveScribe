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
  // Older libraries have no parentId. Keep those groups at the top level and
  // recover missing/invalid parent references without losing any membership.
  const byId = new Map(groups.map(group => [group.id, group]));
  for (const group of groups) {
    const parent = byId.get(group.parentId);
    if (!parent || parent === group || parent.parentId) delete group.parentId;
  }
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
// Commit the groove and its optional group membership together.
export function saveNewGroove(library, item, groupId = '') {
  return {...library, items: [item, ...library.items],
    groups: groupId ? addToGroup(library.groups, groupId, item.id) : library.groups};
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

// Groups are a two-level hierarchy. Membership is still by stable groove ID.
export const parentOf = group => group.parentId || null;
export function childGroups(groups, parentId = null) {
  return groups.filter(group => parentOf(group) === parentId);
}
export function orderedGroups(groups) {
  return childGroups(groups).flatMap(group => [group, ...childGroups(groups, group.id)]);
}
export function groupPath(groups, group) {
  const parent = groups.find(entry => entry.id === group.parentId);
  return parent ? parent.name + ' / ' + group.name : group.name;
}
export function groupNameTaken(groups, name, parentId = null, except = null) {
  return childGroups(groups, parentId).some(group => group.id !== except &&
    group.name.toLocaleLowerCase() === name.toLocaleLowerCase());
}
export function moveGroup(groups, id, offset) {
  const group = groups.find(entry => entry.id === id);
  if (!group || ![-1, 1].includes(offset)) return groups;
  const siblings = childGroups(groups, parentOf(group));
  const other = siblings[siblings.indexOf(group) + offset];
  if (!other) return groups;
  const result = [...groups];
  const a = groups.indexOf(group), b = groups.indexOf(other);
  [result[a], result[b]] = [result[b], result[a]];
  return result;
}
export function deleteGroup(groups, id) {
  return groups.filter(group => group.id !== id && group.parentId !== id);
}
export function moveToSubgroup(groups, parentId, subgroupId, itemId) {
  if (!groups.some(group => group.id === subgroupId && group.parentId === parentId)) return groups;
  return removeFromGroup(addToGroup(groups, subgroupId, itemId), parentId, itemId);
}
