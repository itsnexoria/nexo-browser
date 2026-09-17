const COLORS = ['#FFB454', '#7C6FE0', '#4FD1C5', '#E0668F', '#7FB88A', '#5B9BD5'];

const grid = document.getElementById('grid');
const emptyHint = document.getElementById('emptyHint');
const searchInput = document.getElementById('searchInput');
const toastContainer = document.getElementById('toastContainer');

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = 'toast' + (type === 'error' ? ' error' : '');
  toast.textContent = message;
  toastContainer.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 220);
  }, 3000);
}

// client-side view state, kept in sync with the main process
let accounts = [];
const thumbnails = new Map(); // id -> dataUrl
const states = new Map(); // id -> 'active' | 'paused' | 'closed'
const activity = new Map(); // id -> { hasActivity, unreadCount }
const favicons = new Map(); // id -> faviconUrl

let editingId = null; // set when the modal is in "edit" mode
let removeTargetId = null;

let selectMode = false;
const selectedIds = new Set();
let searchQuery = '';

let collapsedGroups = new Set(JSON.parse(localStorage.getItem('nexo-collapsed-groups') || '[]'));
function saveCollapsedGroups() {
  localStorage.setItem('nexo-collapsed-groups', JSON.stringify([...collapsedGroups]));
}

// Cached so drag-and-drop (group headers) and tile reordering can read
// groupOrder without an extra round trip on every render.
let currentSettings = {};

// Drag-and-drop state, mirroring the pattern already used for the tab
// strip/sidebar list in browser.js / sidebar.js.
let draggedAccountId = null;
let draggedGroupKey = null;

function moveAccountBefore(fromId, toId) {
  if (fromId === toId) return;
  const ids = accounts.map((a) => a.id);
  const from = ids.indexOf(fromId);
  const to = ids.indexOf(toId);
  if (from === -1 || to === -1) return;
  ids.splice(from, 1);
  ids.splice(to, 0, fromId);
  window.nexo.reorderAccounts(ids);
}

// Groups aren't a stored entity — they're just the distinct account.group
// strings — so their order lives in settings.groupOrder instead. Anything
// not in that list yet (a brand-new group name) falls back to A-Z, and
// "Ungrouped" always renders last regardless.
function orderGroupKeys(keys) {
  const remembered = currentSettings.groupOrder || [];
  const known = remembered.filter((k) => keys.includes(k));
  const fresh = keys.filter((k) => !remembered.includes(k)).sort((a, b) => a.localeCompare(b));
  return [...known, ...fresh];
}

function moveGroupBefore(fromKey, toKey, displayedKeys) {
  if (fromKey === toKey) return;
  const keys = [...displayedKeys];
  const from = keys.indexOf(fromKey);
  const to = keys.indexOf(toKey);
  if (from === -1 || to === -1) return;
  keys.splice(from, 1);
  keys.splice(to, 0, fromKey);
  currentSettings.groupOrder = keys;
  window.nexo.updateSettings({ groupOrder: keys });
  render();
}

async function refresh() {
  accounts = await window.nexo.list();
  for (const acc of accounts) {
    if (!states.has(acc.id)) {
      const s = await window.nexo.getState(acc.id);
      states.set(acc.id, s);
    }
  }
  render();
}

function matchesSearch(acc) {
  if (!searchQuery) return true;
  const q = searchQuery.toLowerCase();
  return acc.name.toLowerCase().includes(q) || (acc.group || '').toLowerCase().includes(q);
}

function render() {
  grid.innerHTML = '';
  grid.classList.toggle('select-mode', selectMode);

  const visible = accounts.filter(matchesSearch);
  emptyHint.hidden = accounts.length > 0;

  // group accounts, preserving first-seen order; ungrouped accounts go
  // into a trailing "Ungrouped" section
  const groups = new Map();
  for (const acc of visible) {
    const key = acc.group && acc.group.trim() ? acc.group.trim() : '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(acc);
  }

  const namedKeys = orderGroupKeys([...groups.keys()].filter((k) => k !== ''));
  const orderedKeys = groups.has('') ? [...namedKeys, ''] : namedKeys;

  for (const key of orderedKeys) {
    const section = document.createElement('div');
    section.className = 'group-section';

    const heading = document.createElement('div');
    heading.className = 'group-heading';

    // "Ungrouped" is a fallback bucket, not a real group — it always
    // sorts last and dragging it around would have nothing meaningful
    // to persist, so only named groups are draggable.
    if (key !== '') {
      heading.draggable = true;
      heading.addEventListener('dragstart', (e) => {
        draggedGroupKey = key;
        heading.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.stopPropagation();
      });
      heading.addEventListener('dragend', () => {
        draggedGroupKey = null;
        heading.classList.remove('dragging');
      });
      heading.addEventListener('dragover', (e) => {
        if (!draggedGroupKey) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      });
      heading.addEventListener('drop', (e) => {
        if (!draggedGroupKey) return;
        e.preventDefault();
        e.stopPropagation();
        moveGroupBefore(draggedGroupKey, key, namedKeys);
      });
    }

    const collapseMark = document.createElement('span');
    collapseMark.className = 'group-collapse-mark';
    collapseMark.textContent = collapsedGroups.has(key) ? '▸' : '▾';
    heading.appendChild(collapseMark);

    const headingLabel = document.createElement('span');
    headingLabel.textContent = key || 'Ungrouped';
    heading.appendChild(headingLabel);

    const groupAccounts = groups.get(key);
    const launchGroupBtn = document.createElement('button');
    launchGroupBtn.className = 'group-launch-btn';
    launchGroupBtn.textContent = `Launch all (${groupAccounts.length})`;
    launchGroupBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await window.nexo.openMany(groupAccounts.map((a) => a.id));
    });
    heading.appendChild(launchGroupBtn);

    heading.addEventListener('click', () => {
      if (collapsedGroups.has(key)) collapsedGroups.delete(key);
      else collapsedGroups.add(key);
      saveCollapsedGroups();
      render();
    });
    section.appendChild(heading);

    if (!collapsedGroups.has(key)) {
      const tilesWrap = document.createElement('div');
      tilesWrap.className = 'group-tiles';
      for (const acc of groupAccounts) {
        tilesWrap.appendChild(renderTile(acc));
      }
      section.appendChild(tilesWrap);
    }

    grid.appendChild(section);
  }

  // "+ Add account" always visible, regardless of search/groups
  const addSection = document.createElement('div');
  addSection.className = 'group-tiles';
  const addTile = document.createElement('div');
  addTile.className = 'tile tile-add';
  addTile.textContent = '+ Add account';
  addTile.addEventListener('click', () => openCreateModal());
  addSection.appendChild(addTile);
  grid.appendChild(addSection);
}

function renderTile(acc) {
  const state = states.get(acc.id) || 'closed';
  const thumb = thumbnails.get(acc.id);
  const act = activity.get(acc.id) || { hasActivity: false, unreadCount: 0 };

  const tile = document.createElement('div');
  tile.className = 'tile' + (selectedIds.has(acc.id) ? ' selected' : '');
  tile.dataset.state = state;
  tile.dataset.id = acc.id;
  tile.draggable = true;

  tile.addEventListener('dragstart', (e) => {
    draggedAccountId = acc.id;
    tile.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });
  tile.addEventListener('dragend', () => {
    draggedAccountId = null;
    tile.classList.remove('dragging');
  });
  tile.addEventListener('dragover', (e) => {
    if (!draggedAccountId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  });
  tile.addEventListener('drop', (e) => {
    if (!draggedAccountId || draggedAccountId === acc.id) return;
    e.preventDefault();
    moveAccountBefore(draggedAccountId, acc.id);
  });

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'tile-select';
  checkbox.checked = selectedIds.has(acc.id);
  checkbox.addEventListener('click', (e) => e.stopPropagation());
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) selectedIds.add(acc.id);
    else selectedIds.delete(acc.id);
    tile.classList.toggle('selected', checkbox.checked);
    updateLaunchSelectedLabel();
  });
  tile.appendChild(checkbox);

  if (state !== 'active' && (act.hasActivity || act.unreadCount > 0)) {
    const activityBadge = document.createElement('div');
    activityBadge.className = 'tile-activity-badge';
    activityBadge.textContent = act.unreadCount > 0 ? String(act.unreadCount) : '';
    tile.appendChild(activityBadge);
  }

  const screen = document.createElement('div');
  screen.className = 'tile-screen';
  if (thumb) {
    const img = document.createElement('img');
    img.src = thumb;
    screen.appendChild(img);
  } else {
    const placeholder = document.createElement('span');
    placeholder.className = 'placeholder';
    placeholder.textContent = 'NOT STARTED';
    screen.appendChild(placeholder);
  }
  const badge = document.createElement('div');
  badge.className = 'tile-standby-badge';
  badge.textContent = state === 'closed' ? 'OFF' : state === 'detached' ? 'OWN WINDOW' : 'STANDBY';
  screen.appendChild(badge);
  tile.appendChild(screen);

  const actions = document.createElement('div');
  actions.className = 'tile-actions';
  actions.appendChild(iconButton('🕓', 'History', (e) => {
    e.stopPropagation();
    openHistoryModal(acc);
  }));
  actions.appendChild(iconButton('✎', 'Edit', (e) => {
    e.stopPropagation();
    openEditModal(acc);
  }));
  actions.appendChild(iconButton('✕', 'Remove', (e) => {
    e.stopPropagation();
    openRemoveModal(acc);
  }));
  tile.appendChild(actions);

  const meta = document.createElement('div');
  meta.className = 'tile-meta';
  const led = document.createElement('span');
  led.className = 'led';
  meta.appendChild(led);

  const faviconUrl = favicons.get(acc.id);
  if (faviconUrl) {
    const favicon = document.createElement('img');
    favicon.className = 'tile-favicon';
    favicon.src = faviconUrl;
    favicon.addEventListener('error', () => favicon.remove());
    meta.appendChild(favicon);
  }

  const name = document.createElement('span');
  name.className = 'tile-name';
  name.textContent = acc.name;
  meta.appendChild(name);
  const dot = document.createElement('span');
  dot.style.width = '8px';
  dot.style.height = '8px';
  dot.style.borderRadius = '50%';
  dot.style.background = acc.color;
  dot.style.flexShrink = '0';
  meta.appendChild(dot);
  tile.appendChild(meta);

  tile.addEventListener('click', async () => {
    if (selectMode) {
      checkbox.checked = !checkbox.checked;
      checkbox.dispatchEvent(new Event('change'));
      return;
    }
    await window.nexo.open(acc.id);
  });

  return tile;
}

function iconButton(label, title, onClick) {
  const btn = document.createElement('button');
  btn.className = 'icon-btn';
  btn.textContent = label;
  btn.title = title;
  btn.addEventListener('click', onClick);
  return btn;
}

// ---- create / edit modal ----

const modalBackdrop = document.getElementById('modalBackdrop');
const modalTitle = document.getElementById('modalTitle');
const fieldName = document.getElementById('fieldName');
const fieldUrl = document.getElementById('fieldUrl');
const fieldGroup = document.getElementById('fieldGroup');
const groupOptions = document.getElementById('groupOptions');
const swatchesEl = document.getElementById('swatches');
let selectedColor = COLORS[0];

function buildSwatches() {
  swatchesEl.innerHTML = '';
  for (const color of COLORS) {
    const sw = document.createElement('div');
    sw.className = 'swatch';
    sw.style.background = color;
    if (color === selectedColor) sw.classList.add('selected');
    sw.addEventListener('click', () => {
      selectedColor = color;
      buildSwatches();
    });
    swatchesEl.appendChild(sw);
  }
}

function populateGroupOptions() {
  const groups = [...new Set(accounts.map((a) => a.group).filter(Boolean))].sort();
  groupOptions.innerHTML = '';
  for (const g of groups) {
    const opt = document.createElement('option');
    opt.value = g;
    groupOptions.appendChild(opt);
  }
}

function openCreateModal() {
  editingId = null;
  modalTitle.textContent = 'New account';
  fieldName.value = '';
  fieldUrl.value = '';
  fieldGroup.value = '';
  selectedColor = COLORS[Math.floor(Math.random() * COLORS.length)];
  buildSwatches();
  populateGroupOptions();
  modalBackdrop.hidden = false;
  fieldName.focus();
}

function openEditModal(acc) {
  editingId = acc.id;
  modalTitle.textContent = 'Edit account';
  fieldName.value = acc.name;
  fieldUrl.value = acc.startUrl;
  fieldGroup.value = acc.group || '';
  selectedColor = acc.color;
  buildSwatches();
  populateGroupOptions();
  modalBackdrop.hidden = false;
  fieldName.focus();
}

document.getElementById('modalCancel').addEventListener('click', () => {
  modalBackdrop.hidden = true;
});

document.getElementById('modalSave').addEventListener('click', async () => {
  const name = fieldName.value.trim();
  const startUrl = fieldUrl.value.trim();
  const group = fieldGroup.value.trim();

  if (editingId) {
    await window.nexo.update(editingId, { name, startUrl, color: selectedColor, group });
  } else {
    const acc = await window.nexo.create({ name, startUrl, color: selectedColor, group });
    states.set(acc.id, 'closed');
  }
  modalBackdrop.hidden = true;
  await refresh();
});

// ---- remove confirm modal ----

const removeBackdrop = document.getElementById('removeBackdrop');
const removeCopy = document.getElementById('removeCopy');
const wipeDataCheckbox = document.getElementById('wipeDataCheckbox');

function openRemoveModal(acc) {
  removeTargetId = acc.id;
  removeCopy.textContent = `Remove "${acc.name}" from Nexo Browser?`;
  wipeDataCheckbox.checked = false;
  removeBackdrop.hidden = false;
}

document.getElementById('removeCancel').addEventListener('click', () => {
  removeBackdrop.hidden = true;
});

document.getElementById('removeConfirm').addEventListener('click', async () => {
  if (removeTargetId) {
    await window.nexo.remove(removeTargetId, wipeDataCheckbox.checked);
    thumbnails.delete(removeTargetId);
    states.delete(removeTargetId);
    activity.delete(removeTargetId);
  }
  removeBackdrop.hidden = true;
  await refresh();
});

// ---- wiring ----

document.getElementById('addAccountBtn').addEventListener('click', () => openCreateModal());

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value;
  render();
});

const selectModeBtn = document.getElementById('selectModeBtn');
const launchSelectedBtn = document.getElementById('launchSelectedBtn');

function updateLaunchSelectedLabel() {
  launchSelectedBtn.textContent = `Launch selected (${selectedIds.size})`;
  launchSelectedBtn.disabled = selectedIds.size === 0;
}

selectModeBtn.addEventListener('click', () => {
  selectMode = !selectMode;
  selectModeBtn.textContent = selectMode ? 'Cancel select' : 'Select';
  launchSelectedBtn.hidden = !selectMode;
  if (!selectMode) {
    selectedIds.clear();
  }
  updateLaunchSelectedLabel();
  render();
});

launchSelectedBtn.addEventListener('click', async () => {
  if (selectedIds.size === 0) return;
  await window.nexo.openMany([...selectedIds]);
  selectedIds.clear();
  selectMode = false;
  selectModeBtn.textContent = 'Select';
  launchSelectedBtn.hidden = true;
  render();
});

document.getElementById('exportBtn').addEventListener('click', async () => {
  const result = await window.nexo.exportAccounts();
  if (result && result.ok) {
    showToast('Accounts exported.');
  }
});

document.getElementById('importBtn').addEventListener('click', async () => {
  const result = await window.nexo.importAccounts();
  if (result && result.ok) {
    showToast(`Imported ${result.added} account${result.added === 1 ? '' : 's'}.`);
    await refresh();
  } else if (result && result.error) {
    showToast(result.error, 'error');
  }
});

document.getElementById('fullBackupBtn').addEventListener('click', async () => {
  const result = await window.nexo.fullBackup();
  if (result && result.ok) {
    showToast('Full backup saved.');
  }
});

document.getElementById('fullRestoreBtn').addEventListener('click', async () => {
  const result = await window.nexo.fullRestore();
  if (result && result.ok) {
    showToast(`Restored ${result.added} account${result.added === 1 ? '' : 's'}, signed in.`);
    await refresh();
  } else if (result && result.error) {
    showToast(result.error, 'error');
  }
});

const viewToggleBtn = document.getElementById('viewToggleBtn');
let listView = localStorage.getItem('nexo-view-mode') === 'list';

function applyViewMode() {
  grid.classList.toggle('list-view', listView);
  viewToggleBtn.textContent = listView ? 'Grid view' : 'List view';
}

viewToggleBtn.addEventListener('click', () => {
  listView = !listView;
  localStorage.setItem('nexo-view-mode', listView ? 'list' : 'grid');
  applyViewMode();
});

applyViewMode();

window.nexo.onFaviconChanged(({ id, faviconUrl }) => {
  if (faviconUrl) favicons.set(id, faviconUrl);
  else favicons.delete(id);
  const tile = grid.querySelector(`.tile[data-id="${id}"]`);
  if (tile && !tile.querySelector('.tile-favicon')) {
    render(); // first favicon for this tile — rebuild it once
  }
});

window.nexo.onAccountsChanged(() => {
  refresh();
});

// ---- shared modal behaviour: click the backdrop or press Escape to close ----

const ALL_BACKDROPS = [
  modalBackdrop,
  removeBackdrop,
  document.getElementById('settingsBackdrop'),
  document.getElementById('historyBackdrop'),
  document.getElementById('resourcesBackdrop')
  // onboardingBackdrop is intentionally excluded — it's dismissed via
  // its own Skip/Get started buttons, not a stray click or Escape.
];

function closeBackdrop(backdrop) {
  // resourcesBackdrop also needs its polling interval stopped — closing
  // it any other way than its own button would otherwise leak that timer.
  if (backdrop.id === 'resourcesBackdrop') closeResourcesModal();
  else backdrop.hidden = true;
}

for (const backdrop of ALL_BACKDROPS) {
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeBackdrop(backdrop);
  });
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const open = ALL_BACKDROPS.find((b) => !b.hidden);
  if (open) closeBackdrop(open);
});

// ---- settings ----

const settingsBackdrop = document.getElementById('settingsBackdrop');
const settingIdleTimeout = document.getElementById('settingIdleTimeout');
const settingHotkey = document.getElementById('settingHotkey');
const settingLaunchAtLogin = document.getElementById('settingLaunchAtLogin');
const settingNotifications = document.getElementById('settingNotifications');
const settingTheme = document.getElementById('settingTheme');
const settingLayout = document.getElementById('settingLayout');
const settingDefaultAutoRefresh = document.getElementById('settingDefaultAutoRefresh');

function applyTheme(settings) {
  // Doubles as the app-wide settings cache (group drag-and-drop reads
  // currentSettings.groupOrder) — every place settings arrive, dark or
  // light, funnels through here so the cache never goes stale.
  if (!settings) return;
  currentSettings = settings;
  if (settings.theme) {
    document.documentElement.dataset.theme = settings.theme;
  }
}

document.getElementById('settingsBtn').addEventListener('click', async () => {
  const settings = await window.nexo.getSettings();
  applyTheme(settings);
  settingIdleTimeout.value = settings.idleTimeoutMinutes;
  settingHotkey.value = settings.hotkey;
  settingLaunchAtLogin.checked = settings.launchAtLogin;
  settingNotifications.checked = settings.notificationsEnabled;
  settingTheme.value = settings.theme;
  settingLayout.value = settings.layoutMode || 'tabs';
  settingDefaultAutoRefresh.value = String(settings.defaultAutoRefreshMinutes || 0);
  settingsBackdrop.hidden = false;
});

document.getElementById('settingsCancel').addEventListener('click', () => {
  settingsBackdrop.hidden = true;
});

document.getElementById('settingsSave').addEventListener('click', async () => {
  const updated = await window.nexo.updateSettings({
    idleTimeoutMinutes: Math.max(0, parseInt(settingIdleTimeout.value, 10) || 0),
    hotkey: settingHotkey.value.trim(),
    launchAtLogin: settingLaunchAtLogin.checked,
    notificationsEnabled: settingNotifications.checked,
    theme: settingTheme.value,
    layoutMode: settingLayout.value,
    defaultAutoRefreshMinutes: Math.max(0, parseInt(settingDefaultAutoRefresh.value, 10) || 0)
  });
  applyTheme(updated);
  settingsBackdrop.hidden = true;
  showToast('Settings saved.');
});

window.nexo.onSettingsUpdated(applyTheme);

// ---- history ----

const historyBackdrop = document.getElementById('historyBackdrop');
const historyTitle = document.getElementById('historyTitle');
const historySearch = document.getElementById('historySearch');
const historyList = document.getElementById('historyList');
let historyAccountId = null;
let historyEntries = [];

function renderHistoryList() {
  const query = historySearch.value.toLowerCase();
  const filtered = historyEntries.filter(
    (h) => !query || h.title.toLowerCase().includes(query) || h.url.toLowerCase().includes(query)
  );
  historyList.innerHTML = '';
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = historyEntries.length ? 'No matches.' : 'No history yet for this account.';
    historyList.appendChild(empty);
    return;
  }
  for (const entry of filtered) {
    const item = document.createElement('div');
    item.className = 'history-item';
    const title = document.createElement('div');
    title.className = 'h-title';
    title.textContent = entry.title || entry.url;
    const meta = document.createElement('div');
    meta.className = 'h-meta';
    meta.textContent = `${entry.url} — ${new Date(entry.visitedAt).toLocaleString()}`;
    item.appendChild(title);
    item.appendChild(meta);
    item.addEventListener('click', async () => {
      await window.nexo.open(historyAccountId);
      await window.nexo.navigateActive(entry.url);
      historyBackdrop.hidden = true;
    });
    historyList.appendChild(item);
  }
}

async function openHistoryModal(acc) {
  historyAccountId = acc.id;
  historyTitle.textContent = `History — ${acc.name}`;
  historySearch.value = '';
  historyEntries = await window.nexo.getHistory(acc.id);
  renderHistoryList();
  historyBackdrop.hidden = false;
}

historySearch.addEventListener('input', renderHistoryList);

document.getElementById('historyCloseBtn').addEventListener('click', () => {
  historyBackdrop.hidden = true;
});

document.getElementById('historyClearBtn').addEventListener('click', async () => {
  if (!historyAccountId) return;
  await window.nexo.clearHistory(historyAccountId);
  historyEntries = [];
  renderHistoryList();
  showToast('History cleared.');
});

// ---- resource usage ----

const resourcesBackdrop = document.getElementById('resourcesBackdrop');
const resourceList = document.getElementById('resourceList');
let resourcesInterval = null;

function renderResourceRows(rows) {
  resourceList.innerHTML = '';
  const header = document.createElement('div');
  header.className = 'resource-row header';
  header.innerHTML = '<span>Account</span><span class="resource-cpu">CPU</span><span class="resource-mem">Memory</span>';
  resourceList.appendChild(header);

  const sorted = [...rows].sort((a, b) => (b.memoryMB || 0) - (a.memoryMB || 0));
  for (const row of sorted) {
    const el = document.createElement('div');
    el.className = 'resource-row';
    const name = document.createElement('span');
    name.className = 'resource-name';
    name.textContent = row.state === 'detached' ? `${row.name} (own window)` : row.name;
    const cpu = document.createElement('span');
    cpu.className = 'resource-cpu';
    cpu.textContent = row.cpuPercent === null ? '—' : `${row.cpuPercent}%`;
    const mem = document.createElement('span');
    mem.className = 'resource-mem';
    mem.textContent = row.memoryMB === null ? '—' : `${row.memoryMB} MB`;
    el.appendChild(name);
    el.appendChild(cpu);
    el.appendChild(mem);
    resourceList.appendChild(el);
  }
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = 'No tabs open right now.';
    resourceList.appendChild(empty);
  }
}

async function refreshResources() {
  const rows = await window.nexo.getResourceUsage();
  renderResourceRows(rows);
}

document.getElementById('resourcesBtn').addEventListener('click', async () => {
  await refreshResources();
  resourcesBackdrop.hidden = false;
  resourcesInterval = setInterval(refreshResources, 3000);
});

function closeResourcesModal() {
  resourcesBackdrop.hidden = true;
  clearInterval(resourcesInterval);
  resourcesInterval = null;
}

document.getElementById('resourcesCloseBtn').addEventListener('click', closeResourcesModal);

// ---- onboarding ----

const ONBOARDING_STEPS = [
  {
    title: 'Welcome to Nexo Browser',
    copy: 'Each account you add gets its own fully isolated session — like separate Chrome profiles, all in one app.'
  },
  {
    title: 'Tabs, not windows',
    copy: 'Click a tile to open it as a tab in the browser window. Switching away from a tab automatically pauses it to save resources.'
  },
  {
    title: 'Lives in the tray',
    copy: 'Closing a window never quits Nexo Browser — it tucks into the system tray, ready for next time.'
  },
  {
    title: 'A few shortcuts worth knowing',
    copy: '__HOTKEY__ brings this dashboard forward from anywhere. Inside the browser: Ctrl+Tab to switch tabs, Ctrl+W to close one, Ctrl+Shift+T to reopen the last closed tab.'
  },
  {
    title: 'Make it yours',
    copy: 'Settings has the idle-pause timeout, hotkey, launch-at-login, notifications, and theme. Everything else — groups, search, backups — is right here on the dashboard.'
  }
];
let onboardingStep = 0;
let onboardingHotkey = 'Control+Alt+N';

const onboardingBackdrop = document.getElementById('onboardingBackdrop');
const onboardingTitle = document.getElementById('onboardingTitle');
const onboardingCopy = document.getElementById('onboardingCopy');
const onboardingDots = document.getElementById('onboardingDots');
const onboardingNext = document.getElementById('onboardingNext');

function renderOnboardingStep() {
  const step = ONBOARDING_STEPS[onboardingStep];
  onboardingTitle.textContent = step.title;
  onboardingCopy.textContent = step.copy.replace('__HOTKEY__', onboardingHotkey);
  onboardingNext.textContent = onboardingStep === ONBOARDING_STEPS.length - 1 ? 'Get started' : 'Next';

  onboardingDots.innerHTML = '';
  ONBOARDING_STEPS.forEach((_, i) => {
    const dot = document.createElement('span');
    dot.className = 'onboarding-dot' + (i === onboardingStep ? ' active' : '');
    onboardingDots.appendChild(dot);
  });
}

async function openOnboarding() {
  const settings = await window.nexo.getSettings();
  onboardingHotkey = settings.hotkey || onboardingHotkey;
  onboardingStep = 0;
  renderOnboardingStep();
  onboardingBackdrop.hidden = false;
}

async function finishOnboarding() {
  onboardingBackdrop.hidden = true;
  await window.nexo.updateSettings({ onboardingSeen: true });
}

onboardingNext.addEventListener('click', () => {
  if (onboardingStep === ONBOARDING_STEPS.length - 1) {
    finishOnboarding();
    return;
  }
  onboardingStep += 1;
  renderOnboardingStep();
});

document.getElementById('onboardingSkip').addEventListener('click', () => finishOnboarding());
document.getElementById('helpBtn').addEventListener('click', () => openOnboarding());

window.nexo.getSettings().then((settings) => {
  applyTheme(settings);
  if (!settings.onboardingSeen) {
    onboardingHotkey = settings.hotkey || onboardingHotkey;
    onboardingStep = 0;
    renderOnboardingStep();
    onboardingBackdrop.hidden = false;
  } else {
    maybeShowBackupReminder(settings);
  }
});

const BACKUP_REMINDER_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

async function maybeShowBackupReminder(settings) {
  const list = await window.nexo.list();
  if (!list.length) return;
  const overdue = !settings.lastBackupAt || Date.now() - settings.lastBackupAt > BACKUP_REMINDER_MS;
  if (overdue) {
    showToast("It's been a while since your last full backup — worth doing one from the header.");
  }
}

window.nexo.onThumbnail(({ id, dataUrl }) => {
  thumbnails.set(id, dataUrl);
  const tile = grid.querySelector(`.tile[data-id="${id}"]`);
  if (tile) {
    const img = tile.querySelector('.tile-screen img');
    if (img) {
      img.src = dataUrl;
    } else {
      render(); // first thumbnail for this tile — rebuild it once
    }
  }
});

window.nexo.onStateChanged(({ id, state }) => {
  states.set(id, state);
  const tile = grid.querySelector(`.tile[data-id="${id}"]`);
  if (tile) {
    tile.dataset.state = state;
    const badge = tile.querySelector('.tile-standby-badge');
    if (badge) badge.textContent = state === 'closed' ? 'OFF' : state === 'detached' ? 'OWN WINDOW' : 'STANDBY';
  }
});

window.nexo.onActivityChanged(({ id, hasActivity, unreadCount }) => {
  activity.set(id, { hasActivity, unreadCount });
  render(); // activity badge presence changes tile markup, simplest to rebuild
});

refresh();
