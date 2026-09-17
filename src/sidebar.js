const siteListEl = document.getElementById('siteList');
const emptyState = document.getElementById('emptyState');

let currentTabList = [];
let draggedId = null;

function render(tabList) {
  currentTabList = tabList;
  siteListEl.innerHTML = '';
  emptyState.hidden = tabList.length > 0;
  updateMuteAllBtn(tabList);

  for (const tab of tabList) {
    const el = document.createElement('div');
    el.className = 'site-item' + (tab.active ? ' active' : '');
    el.dataset.id = tab.id;
    el.draggable = true;

    const dot = document.createElement('span');
    if (tab.faviconUrl) {
      const favicon = document.createElement('img');
      favicon.className = 'favicon';
      favicon.src = tab.faviconUrl;
      favicon.addEventListener('error', () => {
        favicon.replaceWith(dot);
      });
      dot.className = 'dot';
      dot.style.background = tab.color;
      el.appendChild(favicon);
    } else {
      dot.className = 'dot';
      dot.style.background = tab.color;
      el.appendChild(dot);
    }

    if (tab.pinned) {
      const pin = document.createElement('span');
      pin.className = 'pin-mark';
      pin.textContent = '📌';
      pin.title = 'Pinned';
      el.appendChild(pin);
    }

    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = tab.name;
    el.appendChild(label);

    if (!tab.active && (tab.hasActivity || tab.unreadCount > 0)) {
      const badge = document.createElement('span');
      badge.className = 'site-activity-badge';
      badge.textContent = tab.unreadCount > 0 ? String(tab.unreadCount) : '';
      el.appendChild(badge);
    }

    // Only the active account can actually be making sound (background
    // tabs are auto-muted), so the speaker control only shows there.
    if (tab.active && (tab.audible || tab.muted)) {
      const muteBtn = document.createElement('button');
      muteBtn.className = 'site-mute' + (tab.audible ? ' audible' : '');
      muteBtn.textContent = tab.muted ? '🔇' : '🔊';
      muteBtn.title = tab.muted ? 'Unmute' : 'Mute';
      muteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.nexoTabs.toggleMute(tab.id);
      });
      el.appendChild(muteBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.className = 'site-close';
    closeBtn.textContent = '✕';
    closeBtn.title = 'Close';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.nexoTabs.close(tab.id);
    });
    el.appendChild(closeBtn);

    el.addEventListener('click', () => window.nexoTabs.activate(tab.id));
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        window.nexoTabs.close(tab.id);
      }
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      window.nexoTabs.showContextMenu(tab.id);
    });

    el.addEventListener('dragstart', (e) => {
      draggedId = tab.id;
      el.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    el.addEventListener('dragend', () => {
      draggedId = null;
      el.classList.remove('dragging');
    });
    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    });
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!draggedId || draggedId === tab.id) return;
      const ids = currentTabList.map((t) => t.id);
      const from = ids.indexOf(draggedId);
      const to = ids.indexOf(tab.id);
      if (from === -1 || to === -1) return;
      ids.splice(from, 1);
      ids.splice(to, 0, draggedId);
      window.nexoTabs.reorder(ids);
    });

    siteListEl.appendChild(el);
  }
}

document.getElementById('newTabBtn').addEventListener('click', () => {
  window.nexoTabs.openDashboard();
});

// ---- mute all ----

const muteAllBtn = document.getElementById('muteAllBtn');

function updateMuteAllBtn(tabList) {
  muteAllBtn.hidden = tabList.length === 0;
  const allMuted = tabList.length > 0 && tabList.every((t) => t.muted);
  muteAllBtn.textContent = allMuted ? '🔇' : '🔊';
  muteAllBtn.classList.toggle('all-muted', allMuted);
  const label = allMuted ? 'Unmute all tabs' : 'Mute all tabs';
  muteAllBtn.title = label;
  muteAllBtn.setAttribute('aria-label', label);
}

muteAllBtn.addEventListener('click', () => {
  const allMuted = currentTabList.length > 0 && currentTabList.every((t) => t.muted);
  window.nexoTabs.muteAll(!allMuted);
});

window.nexoTabs.onTabsUpdated((tabList) => render(tabList));

window.nexoTabs.list().then(render);

// ---- address bar (merged into the top bar in this layout) ----

const urlInput = document.getElementById('urlInput');
const backBtn = document.getElementById('backBtn');
const forwardBtn = document.getElementById('forwardBtn');
const reloadBtn = document.getElementById('reloadBtn');
const autoRefreshSelect = document.getElementById('autoRefreshSelect');

let currentAddressTabId = null;
let urlInputFocused = false;

function applyAddressState(state) {
  if (!state) return;
  currentAddressTabId = state.id;
  if (!urlInputFocused) urlInput.value = state.url || '';
  backBtn.disabled = !state.canGoBack;
  forwardBtn.disabled = !state.canGoForward;
  autoRefreshSelect.value = String(state.autoRefreshMinutes || 0);
  applyZoomState(state.zoomFactor || 1);
}

// ---- zoom indicator ----

const zoomIndicator = document.getElementById('zoomIndicator');

function applyZoomState(factor) {
  const pct = Math.round(factor * 100);
  zoomIndicator.hidden = pct === 100;
  zoomIndicator.textContent = pct + '%';
}

zoomIndicator.addEventListener('click', () => {
  window.nexoTabs.setZoom(1);
});

urlInput.addEventListener('focus', () => { urlInputFocused = true; });
urlInput.addEventListener('blur', () => { urlInputFocused = false; });
urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    window.nexoTabs.navigate(urlInput.value);
    urlInput.blur();
  }
});

backBtn.addEventListener('click', () => window.nexoTabs.goBack());
forwardBtn.addEventListener('click', () => window.nexoTabs.goForward());
reloadBtn.addEventListener('click', () => window.nexoTabs.reloadActive());

autoRefreshSelect.addEventListener('change', () => {
  if (!currentAddressTabId) return;
  window.nexoTabs.setAutoRefresh(currentAddressTabId, parseInt(autoRefreshSelect.value, 10));
});

window.nexoTabs.onAddressUpdated(applyAddressState);
window.nexoTabs.getAddressState().then(applyAddressState);

// ---- find bar ----

const findBar = document.getElementById('findBar');
const findInput = document.getElementById('findInput');
const findCount = document.getElementById('findCount');

function openFindBar() {
  findBar.hidden = false;
  window.nexoTabs.setFindBarVisible(true);
  findInput.focus();
  findInput.select();
}

function closeFindBar() {
  findBar.hidden = true;
  findCount.textContent = '';
  window.nexoTabs.stopFind();
  window.nexoTabs.setFindBarVisible(false);
}

findInput.addEventListener('input', () => {
  if (!findInput.value) {
    window.nexoTabs.stopFind();
    findCount.textContent = '';
    return;
  }
  window.nexoTabs.find(findInput.value, true, false);
});
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    window.nexoTabs.find(findInput.value, !e.shiftKey, true);
  } else if (e.key === 'Escape') {
    closeFindBar();
  }
});

document.getElementById('findPrevBtn').addEventListener('click', () => {
  window.nexoTabs.find(findInput.value, false, true);
});
document.getElementById('findNextBtn').addEventListener('click', () => {
  window.nexoTabs.find(findInput.value, true, true);
});
document.getElementById('findCloseBtn').addEventListener('click', () => closeFindBar());

window.nexoTabs.onShowFindBar(() => openFindBar());
window.nexoTabs.onFindResults((result) => {
  if (result && result.matches !== undefined) {
    findCount.textContent = result.matches > 0 ? `${result.activeMatchOrdinal}/${result.matches}` : '0/0';
  }
});

// ---- theme ----

function applyTheme(settings) {
  if (settings && settings.theme) {
    document.documentElement.dataset.theme = settings.theme;
  }
}

window.nexoTabs.getSettings().then(applyTheme);
window.nexoTabs.onSettingsUpdated(applyTheme);
