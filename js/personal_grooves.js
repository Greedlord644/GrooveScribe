// Custom personal groove library for Groove Scribe. GPL v2.
import { readGrooveLibrary, updateGroove, undoGroove, addToGroup, removeFromGroup, moveInGroup, deleteGroove, parentOf, childGroups, orderedGroups, groupPath, groupNameTaken, moveGroup, deleteGroup, moveToSubgroup, saveNewGroove } from './personal_groove_data.js?v=4';

import { parseGrooveLink, resolveGrooveLink, nextImportName } from './groove_import.js?v=3';
import { readBackingLinks, unlinkBacking } from './backing_links.js?v=1';
import { protectMenuSelection } from './menu_selection_guard.js?v=1';

const STORAGE_KEY = 'groovescribe.personalGrooves.v1';
const RELOAD_KEY = 'groovescribe.activeGroove.v1';
const makeId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
const now = () => new Date().toISOString();
const sameName = (a,b) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

function element(tag, className, label) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (label !== undefined) el.textContent = label;
  return el;
}
function button(label, className, handler, accessibleLabel = label) {
  const el = element('button', className, label);
  el.type = 'button';
  el.setAttribute('aria-label', accessibleLabel);
  el.addEventListener('click', handler);
  return el;
}

export function installPersonalGrooves(writer, builtIns) {
  const menu = document.getElementById('grooveListWrapper');
  if (!menu) return;
  menu.classList.add('personal-groove-menu');
  menu.innerHTML =
    '<div class="pg-header"><strong>My Grooves</strong><button type="button" class="pg-close" aria-label="Close Grooves">×</button></div>' +
    '<form class="pg-form"><label for="pg-name">Save current groove</label>' +
    '<div class="pg-input-row"><input id="pg-name" maxlength="100" placeholder="Groove name" required autocomplete="off"></div>' +
    '<label for="pg-save-group">Save to group</label>' +
    '<div class="pg-input-row pg-save-row"><select id="pg-save-group"><option value="">Ungrouped</option></select>' +
    '<button type="submit" class="pg-primary">Save new</button></div></form>' +
    '<details class="pg-import"><summary>Import from link</summary>' +
    '<form class="pg-import-form"><label for="pg-import-urls">GrooveScribe links (one per line)</label>' +
    '<textarea id="pg-import-urls" rows="3" placeholder="https://www.mikeslessons.com/groove/?…"></textarea>' +
    '<label for="pg-import-group">Add to group</label><select id="pg-import-group"><option value="">Ungrouped</option></select>' +
    '<button type="submit" class="pg-primary">Import</button>' +
    '<div class="pg-import-status" role="status" aria-live="polite"></div></form></details>' +
    '<p class="pg-status"  role="status" aria-live="polite"></p>' +
    '<div class="pg-list" aria-label="My saved grooves"></div>' +
    '<details class="pg-builtins"><summary>Groove Scribe Grooves</summary><div class="pg-original"></div></details>' +
    '<p class="pg-footnote">Saved on this browser and device.</p>';

  menu.querySelector('.pg-original').innerHTML = builtIns.getGroovesAsHTML();
  const form = menu.querySelector('.pg-form'), input = menu.querySelector('#pg-name'),
    saveGroup = menu.querySelector('#pg-save-group');
  const list = menu.querySelector('.pg-list'), status = menu.querySelector('.pg-status');
  const importForm=menu.querySelector('.pg-import-form'), importURLs=menu.querySelector('#pg-import-urls'),
    importGroup=menu.querySelector('#pg-import-group'), importStatus=menu.querySelector('.pg-import-status'),
    importButton=importForm.querySelector('button[type="submit"]');
  let importing=false;
  let loadedId = null, library = { items: [], groups: [] }, storageOK = true;
  const openGroups = new Set();
  const close = () => writer.myGrooveUtils.hideContextMenu(menu);
  protectMenuSelection(menu, () => writer.myGrooveUtils.visible_context_menu === menu);
  const notify = message => { status.textContent = message; };

  function read() {
    try {
      library = readGrooveLibrary(localStorage.getItem(STORAGE_KEY));
      storageOK = true;
      if (!library.items.some(item => item.id === loadedId)) loadedId = null;
    } catch (error) {
      storageOK = false;
      notify('Could not read the saved groove library. Existing data was not overwritten.');
    }
  }
  function save(next, message) {
    if (!storageOK) return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      library = next;
      notify(message);
      return true;
    } catch (error) {
      notify('Could not save your library. Browser storage may be full or disabled.');
      return false;
    }
  }
  function activeChanged() {
    window.dispatchEvent(new CustomEvent('gs:personal-groove-selection'));
  }
  // Volume changes persist in the same item as the groove, without touching
  // its musical snapshot, update/undo history, group membership, or dates.
  writer.personalGrooveVolume = {
    get: () => library.items.find(item => item.id === loadedId) || null,
    refresh: () => { read(); return library.items.find(item => item.id === loadedId) || null; },
    set: (volume, expectedId = loadedId) => {
      read();
      const item = library.items.find(entry => entry.id === loadedId);
      // A stale event must never be able to write to a newly selected groove.
      if (!storageOK || !item || loadedId !== expectedId) return false;
      const next = {...item};
      if (volume === null) delete next.volume;
      else next.volume = volume;
      return replaceItem(next, '');
    },
  };
  function replaceItem(item, message) {
    return save({...library, items: library.items.map(entry => entry.id === item.id ? item : entry)}, message);
  }
  function changeGroups(groups, message) {
    if (save({...library, groups}, message)) render();
  }
  function snapshot() {
    const data = writer.grooveDataFromClickableUI();
    const url = writer.myGrooveUtils.getUrlStringFromGrooveData(data);
    return { query: url.slice(url.indexOf('?')), legend: Boolean(data.showLegend) };
  }
  let toastTimer;
  function showLoaded(item) {
    let toast = document.getElementById('pg-loaded-toast');
    if (!toast) {
      toast = element('div', 'pg-loaded-toast');
      toast.id = 'pg-loaded-toast';
      toast.setAttribute('role', 'status');
      document.body.append(toast);
    }
    toast.textContent = 'Loaded: ' + item.name;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
  }
  function loadItem(item, closeAfter = true) {
    try {
      if (globalThis.MIDI?.Player) writer.myGrooveUtils.stopMIDI_playback();
      // Set legend before the groove is rendered, so loading requires only one
      // complete redraw and the new notation and player are immediately in sync.
      if (typeof item.legend === 'boolean') document.getElementById('showLegend').checked = item.legend;
      writer.loadNewGroove(item.query);
      loadedId = item.id;
      input.value = item.name;
      activeChanged();
      window.dispatchEvent(new CustomEvent('gs:personal-groove-loaded',{detail:{id:item.id}}));
      if (closeAfter) {
        close();
        window.scrollTo(0, 0);
        showLoaded(item);
      }
    } catch (error) {
      console.error('Could not load personal groove:', error);
      notify('Could not open this saved groove. Try again after the editor has loaded.');
    }
  }

  // An inline form keeps the name/action next to the correct groove or group.
  function showEditor(parent, label, initial, action, submit = 'Save') {
    menu.querySelectorAll('.pg-editor').forEach(el => el.remove());
    const edit = element('form', 'pg-editor');
    const field = element('input');
    field.type = 'text'; field.maxLength = 100; field.required = true;
    field.setAttribute('aria-label', label); field.value = initial; field.placeholder = label;
    const submitButton = element('button', 'pg-primary', submit); submitButton.type = 'submit';
    edit.append(field, submitButton, button('Cancel', 'pg-secondary', () => edit.remove()));
    edit.addEventListener('submit', event => {
      event.preventDefault();
      const name = field.value.trim();
      if (!name) { field.focus(); return; }
      action(name);
    });
    parent.append(edit); field.focus(); field.select();
  }
  function openGroupPath(id) {
    openGroups.add(id);
    const parent = library.groups.find(group => group.id === id)?.parentId;
    if (parent) openGroups.add(parent);
  }
  function createGroup(name, itemId, parentId = null, moveFrom = null) {
    if (parentId && !library.groups.some(group => group.id === parentId && !group.parentId)) {
      notify('Parent group no longer exists.'); return;
    }
    if (groupNameTaken(library.groups, name, parentId)) { notify('A group with that name already exists here.'); return; }
    const group = {id: makeId(), name, members: itemId ? [itemId] : [], ...(parentId ? {parentId} : {})};
    let groups = [...library.groups, group];
    if (moveFrom) groups = moveToSubgroup(groups, moveFrom, group.id, itemId);
    if (parentId) openGroups.add(parentId);
    openGroups.add(group.id);
    changeGroups(groups, parentId ? 'Subgroup created.' : 'Group created.');
  }
  function showGroupPicker(parent, item, moveFrom = null) {
    menu.querySelectorAll('.pg-editor').forEach(el => el.remove());
    const edit = element('form', 'pg-editor pg-group-picker');
    const select = element('select');
    select.setAttribute('aria-label', moveFrom ? 'Choose subgroup for ' + item.name : 'Choose group for ' + item.name);
    const available = orderedGroups(library.groups).filter(group => moveFrom
      ? group.parentId === moveFrom : !group.members.includes(item.id));
    if (available.length) {
      const placeholder = element('option', '', moveFrom ? 'Choose a subgroup…' : 'Choose existing group…');
      placeholder.value = ''; placeholder.disabled = true; placeholder.selected = true;
      select.append(placeholder);
    }
    for (const group of available) {
      select.append(new Option(groupPath(library.groups, group), group.id));
    }
    if (!moveFrom) select.append(new Option('+ Create new group', '__new__'));
    for (const group of childGroups(library.groups).filter(group => !moveFrom || group.id === moveFrom)) {
      select.append(new Option('+ New subgroup in ' + group.name, '__sub__:' + group.id));
    }
    if (!available.length) select.value = moveFrom ? '__sub__:' + moveFrom : '__new__';
    const name = element('input'); name.placeholder = 'New group / subgroup name'; name.maxLength = 100;
    name.setAttribute('aria-label', 'New group or subgroup name');
    const submit = element('button', 'pg-primary', moveFrom ? 'Move' : 'Add'); submit.type = 'submit';
    const creating = () => select.value === '__new__' || select.value.startsWith('__sub__:');
    const toggleName = () => { name.hidden = !creating(); name.required = !name.hidden; };
    select.addEventListener('change', toggleName); toggleName();
    edit.append(select, name, submit, button('Cancel', 'pg-secondary', () => edit.remove()));
    edit.addEventListener('submit', event => {
      event.preventDefault();
      if (creating()) {
        const parentId = select.value === '__new__' ? null : select.value.slice(8);
        if (name.value.trim()) createGroup(name.value.trim(), item.id, parentId, moveFrom);
      } else if (select.value) {
        openGroupPath(select.value);
        const groups = moveFrom ? moveToSubgroup(library.groups, moveFrom, select.value, item.id)
          : addToGroup(library.groups, select.value, item.id);
        changeGroups(groups, moveFrom ? 'Groove moved to subgroup.' : 'Groove added to group.');
      }
    });
    parent.append(edit); (name.hidden ? select : name).focus();
  }

  function renderRow(item, group) {
    const row = element('div', 'pg-row' + (item.id === loadedId ? ' pg-loaded' : ''));
    const top = element('div', 'pg-row-top');
    const details = element('div', 'pg-row-main');
    const open = button(item.name, 'pg-open', () => loadItem(item));
    details.title = 'Load ' + item.name;
    details.addEventListener('click', event => { if (!event.target.closest('button')) loadItem(item); });
    const tempo = new URLSearchParams(item.query).get('Tempo');
    const meta = element('small', 'pg-meta', (tempo ? tempo + ' BPM' : '') + (item.id === loadedId ? ' · Loaded' : ''));
    const date = item.createdAt || item.firstSavedAt || item.updatedAt;
    const parsedDate = date && new Date(date);
    const dateText = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toLocaleDateString('en-GB') : '';
    details.append(open, meta);
    if (dateText) details.append(element('small', 'pg-date', (item.createdAt ? 'Created ' : 'Saved ') + dateText));
    const backing=readBackingLinks()[item.id];
    if(backing)details.append(element('small','pg-date','Music: '+backing.trackName+' · '+backing.loopName));
    const actions = element('div', 'pg-actions');
    const update = button('Update', 'pg-update', () => {
      const next = updateGroove(item, snapshot(), now());
      if (next.query === item.query && next.legend === item.legend) { notify('No changes to save.'); return; }
      if (replaceItem(next, 'Groove updated. You can undo the last update.')) render();
    }, 'Update ' + item.name);
    update.disabled = loadedId !== item.id;
    update.title = update.disabled ? 'Open this groove first to update it' : 'Save the current editor over this groove';
    const remove = button('Delete', 'pg-delete', () => {
      if (!window.confirm('Delete "' + item.name + '" from My Grooves and all groups?')) return;
      if (save(deleteGroove(library, item.id), 'Groove deleted.')) {
        try{unlinkBacking(item.id);}catch{}
        if (loadedId === item.id) { loadedId = null; activeChanged(); }
        render();
      }
    }, 'Delete ' + item.name);
    actions.append(update, remove);
    top.append(details, actions); row.append(top);
    const tools = element('div', 'pg-row-tools');
    tools.append(button('Rename', 'pg-secondary', () => showEditor(row, 'Groove name', item.name, name => {
      if (library.items.some(entry => entry.id !== item.id && sameName(entry.name, name))) { notify('That groove name is already in use.'); return; }
      if (replaceItem({...item, name}, 'Groove renamed.')) {
        if (loadedId === item.id) input.value = name;
        render();
      }
    }), 'Rename ' + item.name));
    tools.append(button('Add to Group', 'pg-secondary', () => showGroupPicker(row, item), 'Add to Group: ' + item.name));
    if(backing)tools.append(button('Unlink music','pg-secondary',()=>{try{unlinkBacking(item.id);notify('Music link removed.');render();}catch{notify('Could not remove music link.');}}));
    if (item.previous) tools.append(button('Undo', 'pg-undo', () => {
      const restored = undoGroove(item, now());
      if (replaceItem(restored, 'Previous version restored.')) {
        if (loadedId === item.id) loadItem(restored, false);
        render();
      }
    }, 'Undo update to ' + item.name));
    if (group) {
      if (!group.parentId) tools.append(button('Move to Subgroup', 'pg-secondary',
        () => showGroupPicker(row, item, group.id), 'Move ' + item.name + ' to subgroup'));
      const pos = group.members.indexOf(item.id);
      const up = button('↑', 'pg-secondary pg-order', () => changeGroups(moveInGroup(library.groups, group.id, item.id, -1), 'Group order saved.'), 'Move ' + item.name + ' up');
      const down = button('↓', 'pg-secondary pg-order', () => changeGroups(moveInGroup(library.groups, group.id, item.id, 1), 'Group order saved.'), 'Move ' + item.name + ' down');
      up.disabled = pos === 0; down.disabled = pos === group.members.length - 1;
      tools.append(up, down, button('Remove from group', 'pg-secondary', () => changeGroups(removeFromGroup(library.groups, group.id, item.id), 'Groove removed from group, but kept in My Grooves.'), 'Remove ' + item.name + ' from ' + group.name));
    }
    row.append(tools);
    return row;
  }
  function renderGroup(group) {
    const isSubgroup = Boolean(group.parentId);
    const children = childGroups(library.groups, group.id);
    const siblings = childGroups(library.groups, parentOf(group));
    const section = element('section', 'pg-group' + (isSubgroup ? ' pg-subgroup' : ''));
    const header = element('div', 'pg-group-header');
    const open = openGroups.has(group.id);
    const count = new Set([...group.members, ...children.flatMap(child => child.members)]).size;
    const toggle = button((open ? '▾ ' : '▸ ') + group.name + ' (' + count + ')', 'pg-group-toggle', () => {
      if (openGroups.has(group.id)) openGroups.delete(group.id); else openGroups.add(group.id);
      render();
    }, (open ? 'Close ' : 'Open ') + groupPath(library.groups, group));
    toggle.setAttribute('aria-expanded', String(open));
    header.append(toggle, button('Rename', 'pg-secondary', () => showEditor(section, isSubgroup ? 'Subgroup name' : 'Group name', group.name, name => {
      if (groupNameTaken(library.groups, name, parentOf(group), group.id)) { notify('That group name is already in use here.'); return; }
      changeGroups(library.groups.map(entry => entry.id === group.id ? {...entry, name} : entry), 'Group renamed.');
    }), 'Rename group ' + groupPath(library.groups, group)),
    button('Delete', 'pg-delete', () => {
      if (!window.confirm('Delete ' + (isSubgroup ? 'subgroup' : 'group') + ' "' + group.name + '"' +
        (children.length ? ' and its subgroups' : '') + '? All grooves will be kept.')) return;
      openGroups.delete(group.id);
      children.forEach(child => openGroups.delete(child.id));
      changeGroups(deleteGroup(library.groups, group.id), 'Group deleted. Your grooves were kept.');
    }, 'Delete group ' + groupPath(library.groups, group)));
    section.append(header);
    if (open) {
      const groupTools = element('div', 'pg-group-tools');
      if (!isSubgroup) groupTools.append(button('+ New Subgroup', 'pg-secondary', () =>
        showEditor(groupTools, 'Subgroup name', '', name => createGroup(name, null, group.id), 'Create'), 'Create subgroup in ' + group.name));
      const up = button('↑', 'pg-secondary pg-order', () => changeGroups(moveGroup(library.groups, group.id, -1), 'Group order saved.'), 'Move group ' + group.name + ' up');
      const down = button('↓', 'pg-secondary pg-order', () => changeGroups(moveGroup(library.groups, group.id, 1), 'Group order saved.'), 'Move group ' + group.name + ' down');
      up.disabled = siblings.indexOf(group) === 0;
      down.disabled = siblings.indexOf(group) === siblings.length - 1;
      groupTools.append(up, down);
      section.append(groupTools);
      const members = element('div', 'pg-group-members');
      for (const child of children) members.append(renderGroup(child));
      for (const id of group.members) {
        const item = library.items.find(entry => entry.id === id);
        if (item) members.append(renderRow(item, group));
      }
      if (!group.members.length && !children.length) members.append(element('p', 'pg-empty', isSubgroup ? 'No grooves in this subgroup.' : 'No grooves or subgroups yet.'));
      section.append(members);
    }
    return section;
  }
  function render() {
    // Save and import use the same hierarchy; retain each selection independently.
    for (const select of [saveGroup, importGroup]) {
      const groupValue = select.value;
      select.replaceChildren(new Option('Ungrouped', ''));
      for (const group of orderedGroups(library.groups)) select.append(new Option(groupPath(library.groups, group), group.id));
      if (library.groups.some(group => group.id === groupValue)) select.value = groupValue;
    }
    list.replaceChildren();
    const groupHeader = element('div', 'pg-group-header');
    groupHeader.append(element('strong', '', 'Groups'), button('+ New Group', 'pg-secondary', () => showEditor(groupHeader, 'Group name', '', name => createGroup(name), 'Create')));
    list.append(groupHeader);
    for (const group of childGroups(library.groups)) list.append(renderGroup(group));
    const grouped = new Set(library.groups.flatMap(group => group.members));
    const ungrouped = library.items.filter(item => !grouped.has(item.id));
    if (library.groups.length) list.append(element('div', 'pg-section-label', 'Ungrouped grooves'));
    if (!library.items.length) list.append(element('p', 'pg-empty', 'No saved grooves yet. Create a groove, give it a name and save it.'));
    else if (!ungrouped.length) list.append(element('p', 'pg-empty', 'All grooves are in groups.'));
    for (const item of ungrouped) list.append(renderRow(item, null));
  }

  importForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (importing) return;
    const lines=importURLs.value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    if (!lines.length) {importStatus.textContent='Paste at least one groove link.';importURLs.focus();return;}
    if (lines.length>100) {importStatus.textContent='Import up to 100 links at a time.';return;}
    importing=true;
    const groupId=importGroup.value;
    importButton.disabled=importURLs.disabled=importGroup.disabled=true;
    const resolved=[], failures=[];
    try {
      // A few concurrent resolutions keep batches of short links manageable
      // without spawning dozens of network requests/frames at once.
      for (let start=0;start<lines.length;start+=3) {
        importStatus.textContent='Reading links '+(start+1)+'–'+Math.min(start+3,lines.length)+' of '+lines.length+'…';
        const batch=await Promise.all(lines.slice(start,start+3).map(async (line,index)=>{
          try{return {index:start+index,line,result:await resolveGrooveLink(line)};}
          catch(error){return {index:start+index,line,error};}
        }));
        for (const entry of batch) (entry.error?failures:resolved).push(entry);
      }
      // Merge into the most recent local library after the asynchronous reads.
      read();
      if (!storageOK) { importStatus.textContent='Could not read the library. Nothing was imported.';return;}
      let items=[...library.items],groups=library.groups,added=0,duplicates=0;
      const canonical=new Set(items.map(item=>{try{return parseGrooveLink(item.query).query;}catch{return item.query;}}));
      const newItems=[];
      const createdAt=now();
      for (const {result} of resolved) {
        if (canonical.has(result.query)) {duplicates++;continue;}
        const item={id:makeId(),name:nextImportName(result.title,items),query:result.query,legend:result.legend,createdAt,updatedAt:createdAt};
        items.push(item);newItems.push(item);canonical.add(result.query);added++;
        if (groupId && groups.some(group=>group.id===groupId)) groups=addToGroup(groups,groupId,item.id);
      }
      if (added && !save({...library,items:[...newItems,...library.items],groups},'Imported '+added+' groove'+(added===1?'.':'s.'))) {
        importStatus.textContent='Could not save your library. The links are still here.';return;
      }
      if (added && groupId) openGroupPath(groupId);
      render();
      importURLs.value=failures.map(entry=>entry.line).join('\n');
      importStatus.replaceChildren(element('p','',added+' imported · '+duplicates+' already saved · '+failures.length+' failed'));
      for (const entry of failures) {
        const row=element('div','pg-import-error');
        row.append(element('strong','','Link '+(entry.index+1)+': '),document.createTextNode(entry.error.message));
        if(entry.error.shortURL) {
          const link=element('a','','Open short link ↗');link.href=entry.error.shortURL;
          link.target='_blank';link.rel='noopener noreferrer';row.append(document.createTextNode(' '),link);
        }
        importStatus.append(row);
      }
    } finally {
      importing=false;importButton.disabled=importURLs.disabled=importGroup.disabled=false;
    }
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) { notify('Enter a groove name.'); input.focus(); return; }
    // Refresh local storage before saving so changes from another tab are kept.
    const groupId = saveGroup.value;
    read();
    if (!storageOK) return;
    if (library.items.some(item => sameName(item.name, name))) { notify('That name already exists. Choose a new name, or open it and use Update.'); return; }
    const group = library.groups.find(entry => entry.id === groupId);
    if (groupId && !group) { render(); notify('The selected group no longer exists. Choose another destination.'); return; }
    const createdAt = now();
    const item = {id: makeId(), name, ...snapshot(), createdAt, updatedAt: createdAt};
    if (save(saveNewGroove(library, item, groupId), group ? 'Groove saved to ' + groupPath(library.groups, group) + '.' : 'Groove saved.')) {
      loadedId = item.id;
      activeChanged();
      if (group) openGroupPath(group.id);
      render();
    }
  });
  menu.querySelector('.pg-close').addEventListener('click', close);
  menu.addEventListener('keydown', event => event.stopPropagation());
  menu.addEventListener('click', event => {
    event.stopPropagation();
    if (event.target.closest('.pg-original .grooveListLI')) {
      loadedId = null; input.value = ''; activeChanged(); close();
    }
  });
  window.addEventListener('gs:exercise-loaded',()=>{loadedId=null;input.value='';activeChanged();});
  // A refresh of this editor should keep the selected personal groove (and
  // unsaved edits), but opening a different share URL must not inherit it.
  read();
  try {
    const marker = JSON.parse(sessionStorage.getItem(RELOAD_KEY) || 'null');
    const navigation = performance.getEntriesByType('navigation')[0];
    if (navigation?.type === 'reload' && marker?.query === window.location.search &&
        !document.body.classList.contains('ladder-page') && library.items.some(item => item.id === marker.id)) loadedId = marker.id;
  } catch {}
  window.addEventListener('pagehide', () => {
    try {
      if (loadedId) sessionStorage.setItem(RELOAD_KEY, JSON.stringify({id: loadedId, query: window.location.search}));
      else sessionStorage.removeItem(RELOAD_KEY);
    } catch {}
  });
  window.addEventListener('storage', event => {
    if (event.key === STORAGE_KEY || event.key === null) { read(); activeChanged(); }
  });
  const originalOpen = writer.groovesAnchorClick;
  writer.groovesAnchorClick = function(event) {
    if (writer.myGrooveUtils.visible_context_menu === menu) { close(); return; }
    notify(''); read();
    input.value = loadedId ? library.items.find(item => item.id === loadedId)?.name || '' : document.getElementById('tuneTitle')?.value || '';
    // A group containing the currently loaded groove must always be easy to find.
    for (const group of library.groups) if (group.members.includes(loadedId)) openGroupPath(group.id);
    render(); originalOpen(event);
    menu.style.left = 'auto'; menu.style.right = '8px'; menu.style.top = '50px';
  };
}
