// Custom personal groove library for Groove Scribe. GPL v2; added 2026-12-29.
const STORAGE_KEY = 'groovescribe.personalGrooves.v1';

function readLibrary() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const items = JSON.parse(raw);
  if (!Array.isArray(items)) throw new Error('Invalid groove library');
  return items.filter(
    (item) => item && typeof item.id === 'string' && typeof item.name === 'string' &&
      typeof item.query === 'string' && item.query.startsWith('?')
  );
}

function button(label, className, handler) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.className = className;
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
    '<div class="pg-input-row"><input id="pg-name" maxlength="100" placeholder="Groove name" required autocomplete="off">' +
    '<button type="submit" class="pg-primary">Save new</button></div>' +
    '<button type="button" class="pg-update" hidden>Update loaded groove</button></form>' +
    '<p class="pg-status" role="status" aria-live="polite"></p>' +
    '<div class="pg-list" aria-label="My saved grooves"></div>' +
    '<details class="pg-builtins"><summary>Groove Scribe Grooves</summary><div class="pg-original"></div></details>' +
    '<p class="pg-footnote">Saved on this browser and device.</p>';

  menu.querySelector('.pg-original').innerHTML = builtIns.getGroovesAsHTML();
  const form = menu.querySelector('.pg-form');
  const input = menu.querySelector('#pg-name');
  const list = menu.querySelector('.pg-list');
  const status = menu.querySelector('.pg-status');
  const update = menu.querySelector('.pg-update');
  let loadedId = null;
  let items = [];
  let storageOK = true;
  const close = () => writer.myGrooveUtils.hideContextMenu(menu);
  const notify = (message) => { status.textContent = message; };

  function read() {
    try {
      items = readLibrary();
      storageOK = true;
      if (!items.some((item) => item.id === loadedId)) loadedId = null;
    } catch (error) {
      storageOK = false;
      notify('Could not read the saved groove library. Existing data was not overwritten.');
    }
  }

  function save(next) {
    if (!storageOK) return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      items = next;
      return true;
    } catch (error) {
      notify('Could not save your groove. Browser storage may be full or disabled.');
      return false;
    }
  }

  function snapshot() {
    const data = writer.grooveDataFromClickableUI();
    const url = writer.myGrooveUtils.getUrlStringFromGrooveData(data);
    return { query: url.slice(url.indexOf('?')), legend: Boolean(data.showLegend) };
  }

  function render() {
    list.replaceChildren();
    update.hidden = loadedId === null;
    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'pg-empty';
      empty.textContent = 'No saved grooves yet. Create a groove, give it a name and save it.';
      list.append(empty);
      return;
    }
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'pg-row' + (item.id === loadedId ? ' pg-loaded' : '');
      const open = button(item.name, 'pg-open', () => {
        writer.myGrooveUtils.stopMIDI_playback();
        try {
          writer.loadNewGroove(item.query);
          if (typeof item.legend === 'boolean') {
            document.getElementById('showLegend').checked = item.legend;
            writer.refresh_ABC();
          }
          loadedId = item.id;
          input.value = item.name;
          close();
        } catch (error) {
          notify('Could not open this saved groove.');
        }
      });
      const tempo = new URLSearchParams(item.query).get('Tempo');
      const meta = document.createElement('small');
      meta.textContent = (tempo ? tempo + ' BPM' : '') + (item.id === loadedId ? ' · Loaded' : '');
      const details = document.createElement('div');
      details.className = 'pg-row-main';
      details.append(open, meta);
      const remove = button('Delete', 'pg-delete', () => {
        if (!window.confirm('Delete "' + item.name + '" from My Grooves?')) return;
        if (save(items.filter((entry) => entry.id !== item.id))) {
          if (loadedId === item.id) loadedId = null;
          notify('Groove deleted.');
          render();
        }
      });
      remove.setAttribute('aria-label', 'Delete ' + item.name);
      row.append(details, remove);
      list.append(row);
    }
  }

  function storeCurrent(replace) {
    const name = input.value.trim();
    if (!name) {
      notify('Enter a groove name.');
      input.focus();
      return;
    }
    if (!storageOK) return;
    if (!replace && items.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
      notify('That name already exists. Choose a new name, or open it and use Update loaded groove.');
      return;
    }
    const existing = replace && items.find((item) => item.id === loadedId);
    if (replace && !existing) return;
    if (replace && items.some((item) => item.id !== loadedId && item.name.toLowerCase() === name.toLowerCase())) {
      notify('That name is already in use.');
      return;
    }
    const record = {
      id: existing ? existing.id : (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2)),
      name,
      ...snapshot(),
      updatedAt: new Date().toISOString(),
    };
    const next = [record, ...items.filter((item) => item.id !== record.id)];
    if (save(next)) {
      loadedId = record.id;
      notify(replace ? 'Groove updated.' : 'Groove saved.');
      render();
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    storeCurrent(false);
  });
  update.addEventListener('click', () => storeCurrent(true));
  menu.querySelector('.pg-close').addEventListener('click', close);
  // Keep the dropdown open during form/buttons/folder interactions; the original
  // document-level handler closes it if a click is made elsewhere.
  menu.addEventListener('click', (event) => {
    event.stopPropagation();
    if (event.target.closest('.pg-original .grooveListLI')) {
      loadedId = null;
      input.value = '';
      close();
    }
  });
  const originalOpen = writer.groovesAnchorClick;
  writer.groovesAnchorClick = function (event) {
    if (writer.myGrooveUtils.visible_context_menu === menu) {
      close();
      return;
    }
    notify('');
    read();
    if (!loadedId) input.value = document.getElementById('tuneTitle')?.value || '';
    else input.value = items.find((item) => item.id === loadedId)?.name || '';
    render();
    originalOpen(event);
    menu.style.left = 'auto';
    menu.style.right = '8px';
    menu.style.top = '50px';
  };
}
