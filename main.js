const { app, BrowserWindow, WebContentsView, ipcMain, session, Tray, Menu, dialog, nativeImage, globalShortcut, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const AccountStore = require('./accountStore');
const SessionStore = require('./sessionStore');
const SettingsStore = require('./settingsStore');
const HistoryStore = require('./historyStore');

// electron-updater is an optional dependency until "npm install" has been
// re-run after pulling this change — guard so a stale node_modules doesn't
// crash the whole app, it just means auto-update silently does nothing.
let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (err) {
  autoUpdater = null;
}

let store;
let sessionStore;
let settingsStore;
let historyStore;
let launcherWindow = null; // the account-management dashboard
let browserWindow = null;  // the single tabbed browser (holds every open account as a tab)
let tray = null;
let isQuitting = false;
let currentHotkey = null; // whichever accelerator is actually registered right now

const LAUNCHER_WIDTH = 980;
const LAUNCHER_HEIGHT = 680;
const BROWSER_WIDTH = 1280;
const BROWSER_HEIGHT = 840;
const TAB_BAR_HEIGHT = 44;
const ADDRESS_BAR_HEIGHT = 40;
const CHROME_HEIGHT = TAB_BAR_HEIGHT + ADDRESS_BAR_HEIGHT;

// "sidebar" layout mode: one thin top bar (title/nav/url) plus a left
// column listing accounts instead of a horizontal tab strip. Same tabs
// Map, same WebContentsViews — only the chrome window's own HTML/preload
// and the offsets fed into layoutActiveView() differ.
const SIDEBAR_TOPBAR_HEIGHT = 40;
const SIDEBAR_WIDTH = 220;

// How long a tab can be unresponsive before Nexo Browser reloads it for you.
const UNRESPONSIVE_RELOAD_MS = 20 * 1000;
const IDLE_CHECK_INTERVAL_MS = 60 * 1000;

// The find bar lives in the chrome window's own HTML, underneath the
// active tab's WebContentsView (a real, always-on-top native layer) —
// so unless we grow the view's top offset while it's open, the find bar
// renders but is fully covered and invisible. Renderer tells us via
// tabs:setFindBarVisible whenever it shows/hides the bar.
const FIND_BAR_HEIGHT = 40;
let findBarVisible = false;

const APP_ICON = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon-512.png');
const TRAY_ICON = path.join(__dirname, 'assets', 'tray-icon.png');
const OVERLAY_ICON = path.join(__dirname, 'assets', 'overlay-dot.png');

// id -> { view, account, state, thumbInterval, hasActivity, unreadCount,
//         lastTitle, faviconUrl, isAudible, userMuted, unresponsiveSince,
//         notified, autoRefreshTimer }
// account id -> { win, view, account, thumbInterval } for tabs popped out
// into their own standalone window (still isolated by partition, just
// displayed outside the shared tab strip)
const detachedWindows = new Map();

const tabs = new Map();
// insertion order, so "reopen last session" and "close -> activate next" have something to work with
let tabOrder = [];
let activeTabId = null;

// account ids of recently closed tabs, most-recent last — Ctrl+Shift+T
// pops from here (skipping any account that got deleted since)
const closedTabsStack = [];
const CLOSED_STACK_LIMIT = 15;

// webContents.id -> account id, so activity/title events (which only give
// us the sender) can be traced back to the right tab
const webContentsIdToTabId = new Map();
// account id -> timestamp of last detected input, for idle auto-pause
const lastActivity = new Map();

// ---------------------------------------------------------------------
// Launcher (dashboard) window
// ---------------------------------------------------------------------

function createLauncherWindow(startHidden = false) {
  launcherWindow = new BrowserWindow({
    width: LAUNCHER_WIDTH,
    height: LAUNCHER_HEIGHT,
    minWidth: 720,
    minHeight: 480,
    title: 'Nexo Browser',
    backgroundColor: '#12141a',
    icon: APP_ICON,
    show: !startHidden,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  launcherWindow.loadFile(path.join(__dirname, 'src', 'launcher.html'));

  // Lives in the tray once it exists — closing just tucks it away.
  launcherWindow.on('close', (e) => {
    if (isQuitting) return;
    e.preventDefault();
    launcherWindow.hide();
  });

  launcherWindow.on('closed', () => {
    launcherWindow = null;
  });
}

function showLauncherWindow() {
  if (launcherWindow && !launcherWindow.isDestroyed()) {
    launcherWindow.show();
    launcherWindow.focus();
  } else {
    createLauncherWindow();
  }
}

function sendToLauncher(channel, payload) {
  if (launcherWindow && !launcherWindow.isDestroyed()) {
    launcherWindow.webContents.send(channel, payload);
  }
}

function broadcastAccountState(id, state) {
  sendToLauncher('account-state-changed', { id, state });
  refreshTrayMenu();
}

function broadcastActivity(id) {
  const entry = tabs.get(id);
  sendToLauncher('account-activity-changed', {
    id,
    hasActivity: entry ? entry.hasActivity : false,
    unreadCount: entry ? entry.unreadCount : 0
  });
  sendTabsToChrome();
  updateOverlayIcon();
}

function broadcastFavicon(id) {
  const entry = tabs.get(id);
  sendToLauncher('account-favicon-updated', { id, faviconUrl: entry ? entry.faviconUrl : null });
  sendTabsToChrome();
}

// ---------------------------------------------------------------------
// Browser window (tab strip chrome + one WebContentsView per open tab)
// ---------------------------------------------------------------------

function currentLayoutMode() {
  return settingsStore.get().layoutMode === 'sidebar' ? 'sidebar' : 'tabs';
}

function createBrowserWindow() {
  browserWindow = new BrowserWindow({
    width: BROWSER_WIDTH,
    height: BROWSER_HEIGHT,
    minWidth: 640,
    minHeight: 420,
    title: 'Nexo Browser',
    backgroundColor: '#0b0c10',
    icon: APP_ICON,
    show: false,
    webPreferences: {
      // Same bridge (window.nexoTabs) for both chromes — sidebar.html
      // uses the identical tabs:* / settings:* IPC surface as browser.html.
      preload: path.join(__dirname, 'src', 'browserChromePreload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const chromeFile = currentLayoutMode() === 'sidebar' ? 'sidebar.html' : 'browser.html';
  browserWindow.loadFile(path.join(__dirname, 'src', chromeFile));
  browserWindow.webContents.on('before-input-event', handleShortcutInput);

  browserWindow.on('resize', layoutActiveView);
  browserWindow.on('show', () => {
    saveSession();
    if (activeTabId) {
      const entry = tabs.get(activeTabId);
      if (entry) {
        entry.state = 'active';
        try { entry.view.webContents.setAudioMuted(entry.userMuted); } catch (err) { /* best-effort */ }
        broadcastAccountState(activeTabId, 'active');
        startThumbnailLoop(activeTabId);
      }
    }
  });
  browserWindow.on('hide', saveSession);

  // Minimize / close both pause everything at once rather than tearing
  // any tab's session down — the whole point of one shared window.
  browserWindow.on('minimize', (e) => {
    e.preventDefault();
    hideBrowserWindow();
  });

  browserWindow.on('close', (e) => {
    if (isQuitting) return;
    e.preventDefault();
    hideBrowserWindow();
  });

  browserWindow.on('closed', () => {
    browserWindow = null;
  });

  return browserWindow;
}

function ensureBrowserWindow() {
  if (!browserWindow || browserWindow.isDestroyed()) {
    createBrowserWindow();
  }
  return browserWindow;
}

function hideBrowserWindow() {
  if (!browserWindow || browserWindow.isDestroyed()) return;
  browserWindow.hide();
  // Nothing is on screen now, so nothing needs to keep repainting —
  // this is where the actual resource saving happens.
  if (activeTabId) {
    stopThumbnailLoop(activeTabId);
    const entry = tabs.get(activeTabId);
    if (entry) {
      entry.state = 'paused';
      try { entry.view.webContents.setAudioMuted(true); } catch (err) { /* best-effort */ }
      broadcastAccountState(activeTabId, 'paused');
    }
  }
}

function displayOrderedTabs() {
  const list = tabOrder.map((id) => tabs.get(id)).filter(Boolean);
  // pinned tabs shown first, otherwise original open order
  return list.sort((a, b) => (b.account.pinned ? 1 : 0) - (a.account.pinned ? 1 : 0));
}

function sendTabsToChrome() {
  if (!browserWindow || browserWindow.isDestroyed()) return;
  const list = displayOrderedTabs().map((entry) => ({
    id: entry.account.id,
    name: entry.account.name,
    color: entry.account.color,
    pinned: !!entry.account.pinned,
    faviconUrl: entry.faviconUrl,
    active: entry.account.id === activeTabId,
    hasActivity: entry.hasActivity,
    unreadCount: entry.unreadCount,
    audible: entry.isAudible,
    muted: entry.userMuted
  }));
  browserWindow.webContents.send('tabs-updated', list);
}

function sendToBrowserChrome(channel, payload) {
  if (browserWindow && !browserWindow.isDestroyed()) {
    browserWindow.webContents.send(channel, payload);
  }
}

function pushAddressBarState() {
  if (!activeTabId) return;
  const entry = tabs.get(activeTabId);
  if (!entry) return;
  const wc = entry.view.webContents;
  sendToBrowserChrome('address-updated', {
    id: activeTabId,
    url: wc.getURL(),
    canGoBack: wc.canGoBack(),
    canGoForward: wc.canGoForward(),
    zoomFactor: entry.account.zoomFactor || 1,
    autoRefreshMinutes: entry.account.autoRefreshMinutes || 0
  });
}

function layoutActiveView() {
  if (!browserWindow || browserWindow.isDestroyed() || !activeTabId) return;
  const entry = tabs.get(activeTabId);
  if (!entry) return;
  const { width, height } = browserWindow.getContentBounds();
  const findExtra = findBarVisible ? FIND_BAR_HEIGHT : 0;

  if (currentLayoutMode() === 'sidebar') {
    const topOffset = SIDEBAR_TOPBAR_HEIGHT + findExtra;
    entry.view.setBounds({
      x: SIDEBAR_WIDTH,
      y: topOffset,
      width: Math.max(0, width - SIDEBAR_WIDTH),
      height: Math.max(0, height - topOffset)
    });
    return;
  }

  const topOffset = CHROME_HEIGHT + findExtra;
  entry.view.setBounds({
    x: 0,
    y: topOffset,
    width,
    height: Math.max(0, height - topOffset)
  });
}

// Swaps the browser chrome window for the other layout without touching
// any open tab's WebContentsView (those live in `tabs`, independent of
// which window they're attached to) — the active one just gets detached
// and reattached into the freshly created window.
function applyLayoutMode() {
  const hadWindow = browserWindow && !browserWindow.isDestroyed();
  const wasVisible = hadWindow && browserWindow.isVisible();
  const prevActiveId = activeTabId;

  if (hadWindow) {
    if (activeTabId) {
      const entry = tabs.get(activeTabId);
      if (entry && entry.view) {
        try { browserWindow.contentView.removeChildView(entry.view); } catch (err) { /* best-effort */ }
      }
      stopThumbnailLoop(activeTabId);
    }
    // Remove listeners first: 'close' would otherwise try to hide-not-close
    // this window, and 'closed' firing after we've already assigned the
    // *new* window below would wipe out that reference instead of this one.
    browserWindow.removeAllListeners('close');
    browserWindow.removeAllListeners('closed');
    browserWindow.destroy();
    browserWindow = null;
    findBarVisible = false; // fresh chrome window starts with the find bar closed
  }

  if (prevActiveId) {
    activeTabId = null;
    createBrowserWindow();
    activateTab(prevActiveId, { show: wasVisible });
  } else if (wasVisible) {
    ensureBrowserWindow();
    browserWindow.show();
  }
}

async function captureThumbnail(id) {
  const entry = tabs.get(id) || detachedWindows.get(id);
  if (!entry || !entry.view) return;
  try {
    const image = await entry.view.webContents.capturePage();
    sendToLauncher('account-thumbnail-updated', { id, dataUrl: image.toDataURL() });
  } catch (err) {
    // transient (e.g. mid-navigation) — safe to ignore
  }
}

function startThumbnailLoop(id) {
  stopThumbnailLoop(id);
  const entry = tabs.get(id);
  if (!entry) return;
  entry.thumbInterval = setInterval(() => captureThumbnail(id), 4000);
}

function stopThumbnailLoop(id) {
  const entry = tabs.get(id);
  if (entry && entry.thumbInterval) {
    clearInterval(entry.thumbInterval);
    entry.thumbInterval = null;
  }
}

// A background tab's title changing is the best generic "something
// happened" signal we get without reading page content. If it looks like
// a "(3) Inbox" style unread count, surface the number; otherwise just a
// plain activity dot. Only tracked for tabs that AREN'T the active one —
// the whole point is to tell you what happened while you were elsewhere.
function handleTitleUpdate(id, title) {
  const entry = tabs.get(id);
  if (!entry) return;

  if (id === activeTabId) {
    entry.lastTitle = title;
    entry.notified = false; // seen it — next time it goes quiet-then-loud, notify again
    return;
  }

  const wasQuiet = !entry.hasActivity;
  const match = /^\(\s*(\d+)\s*\)/.exec(title);
  if (match) {
    entry.unreadCount = parseInt(match[1], 10);
    entry.hasActivity = true;
  } else if (entry.lastTitle !== null && entry.lastTitle !== title) {
    entry.hasActivity = true;
  }
  entry.lastTitle = title;

  if (entry.hasActivity && wasQuiet && !entry.notified) {
    entry.notified = true;
    maybeNotify(entry.account, title);
  }

  broadcastActivity(id);
}

function clearActivity(id) {
  const entry = tabs.get(id);
  if (!entry) return;
  entry.hasActivity = false;
  entry.unreadCount = 0;
  entry.notified = false;
  broadcastActivity(id);
}

function updateOverlayIcon() {
  if (!browserWindow || browserWindow.isDestroyed()) return;
  const anyActivity = [...tabs.values()].some((e) => e.hasActivity || e.unreadCount > 0);
  try {
    if (anyActivity) {
      browserWindow.setOverlayIcon(nativeImage.createFromPath(OVERLAY_ICON), 'Unread activity');
    } else {
      browserWindow.setOverlayIcon(null, '');
    }
  } catch (err) {
    // setOverlayIcon is Windows-only; harmless no-op elsewhere
  }
}

// Strips characters that are unsafe in a folder name on Windows/macOS/
// Linux, so an account named "Client: Acme / Support" doesn't break
// mkdir. Falls back to the account id if the name sanitizes to nothing.
function safeFolderName(name) {
  const cleaned = String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return cleaned || 'account';
}

// Opens (creating if needed) an account as a tab. Everything else that
// was active gets detached when a new tab is activated — a WebContentsView
// that isn't attached to a window does no painting and gets backgrounded
// by Chromium, which is exactly the "paused" state we want for every tab
// that isn't the one currently on screen.
// Actually creates the WebContentsView and wires up all its listeners for
// an entry that already exists in `tabs` (metadata-only until now). Kept
// separate from openAccountTab so a tab can sit in the strip as a known,
// not-yet-loaded placeholder — this is what makes restoring last session's
// 15 tabs cost nothing until you actually click on each one.
function materializeTabView(entry) {
  const account = entry.account;

  // Every account has its own partition/session, so permissions need to be
  // scoped per-account too — the whole point of a multi-account browser is
  // that one login shouldn't leak into another, and that includes a stray
  // "Allow" on a camera/mic/location prompt. There's no UI here for a user
  // to pick per-account exceptions, so the policy is a flat default:
  // camera, microphone, and geolocation are denied outright; notifications
  // and clipboard access are allowed since enough real webmail/chat
  // accounts depend on them that blanket-denying would break normal use.
  const acctSession = session.fromPartition(account.partition);
  acctSession.setPermissionRequestHandler((_wc, permission, callback) => {
    const allowed = permission === 'notifications' || permission === 'clipboard-sanitized-write' || permission === 'clipboard-read';
    callback(allowed);
  });

  // Downloads land in a per-account subfolder instead of Electron's
  // default (dumping every account straight into the shared Downloads
  // folder, where two accounts fetching "invoice.pdf" would collide).
  // Only wire this once per partition/session, not once per materialize —
  // otherwise reopening the same account repeatedly would stack up
  // duplicate listeners and notify twice per download.
  if (!acctSession.__nexoDownloadHandlerAttached) {
    acctSession.__nexoDownloadHandlerAttached = true;
    acctSession.on('will-download', (_event, item) => {
      const folder = path.join(app.getPath('downloads'), 'Nexo Browser', safeFolderName(account.name));
      try {
        fs.mkdirSync(folder, { recursive: true });
        item.setSavePath(path.join(folder, item.getFilename()));
      } catch (err) {
        // best-effort — falls back to Electron's default prompt/location
      }
      item.once('done', (_e, state) => {
        if (state === 'completed') maybeNotify(account, `Downloaded ${item.getFilename()}`);
      });
    });
  }

  const view = new WebContentsView({
    webPreferences: {
      partition: account.partition,
      backgroundThrottling: true,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'src', 'tabActivityPreload.js')
    }
  });
  try {
    view.setBackgroundColor('#0b0c10');
  } catch (err) {
    // older Electron without setBackgroundColor on WebContentsView — harmless to skip
  }
  view.webContents.loadURL(account.startUrl);
  view.webContents.on('did-finish-load', () => {
    captureThumbnail(account.id);
    try { view.webContents.setZoomFactor(account.zoomFactor || 1); } catch (err) { /* best-effort */ }
  });
  view.webContents.on('page-title-updated', (_e, title) => handleTitleUpdate(account.id, title));
  view.webContents.on('did-navigate', (_e, url) => {
    historyStore.record(account.id, url, view.webContents.getTitle());
    if (account.id === activeTabId) pushAddressBarState();
  });
  view.webContents.on('did-navigate-in-page', (_e, url) => {
    if (!url) return;
    historyStore.record(account.id, url, view.webContents.getTitle());
    if (account.id === activeTabId) pushAddressBarState();
  });
  view.webContents.on('found-in-page', (_e, result) => {
    if (account.id === activeTabId) sendToBrowserChrome('find-results', result);
  });
  view.webContents.on('page-favicon-updated', (_e, favicons) => {
    entry.faviconUrl = (favicons && favicons[0]) || null;
    broadcastFavicon(account.id);
  });
  view.webContents.on('audio-state-changed', (_e, audible) => {
    entry.isAudible = audible;
    sendTabsToChrome();
  });
  view.webContents.on('before-input-event', handleShortcutInput);
  view.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return;
    try {
      view.webContents.reload();
    } catch (err) {
      // best-effort
    }
  });
  view.webContents.on('unresponsive', () => {
    entry.unresponsiveSince = Date.now();
  });
  view.webContents.on('responsive', () => {
    entry.unresponsiveSince = null;
  });

  webContentsIdToTabId.set(view.webContents.id, account.id);

  // Muted until it's actually the tab on screen — a background tab
  // playing audio you never asked to hear is exactly what this app is
  // meant to prevent.
  try {
    view.webContents.setAudioMuted(true);
  } catch (err) {
    // best-effort
  }

  entry.view = view;
  entry.cold = false;
  scheduleAutoRefresh(account.id);
}

function openAccountTab(account, { activate = true, show = true } = {}) {
  const detached = detachedWindows.get(account.id);
  if (detached && !detached.win.isDestroyed()) {
    detached.win.show();
    detached.win.focus();
    return detached;
  }

  ensureBrowserWindow();
  let entry = tabs.get(account.id);

  if (!entry) {
    entry = {
      view: null,
      cold: true,
      account,
      state: 'paused',
      thumbInterval: null,
      hasActivity: false,
      unreadCount: 0,
      lastTitle: null,
      faviconUrl: null,
      isAudible: false,
      userMuted: false,
      unresponsiveSince: null,
      notified: false,
      autoRefreshTimer: null
    };
    tabs.set(account.id, entry);
    tabOrder.push(account.id);
  }

  if (activate) {
    if (entry.cold) materializeTabView(entry);
    activateTab(account.id, { show });
  } else {
    sendTabsToChrome();
    broadcastAccountState(account.id, 'paused');
    saveSession();
  }

  return entry;
}

function activateTab(id, { show = true } = {}) {
  const entry = tabs.get(id);
  if (!entry) return;
  ensureBrowserWindow();
  if (entry.cold) materializeTabView(entry);

  if (activeTabId && activeTabId !== id) {
    const prev = tabs.get(activeTabId);
    if (prev && prev.view) {
      browserWindow.contentView.removeChildView(prev.view);
      stopThumbnailLoop(activeTabId);
      prev.state = 'paused';
      try { prev.view.webContents.setAudioMuted(true); } catch (err) { /* best-effort */ }
      broadcastAccountState(activeTabId, 'paused');
    }
  }

  browserWindow.contentView.addChildView(entry.view);
  activeTabId = id;
  entry.state = 'active';
  try { entry.view.webContents.setAudioMuted(entry.userMuted); } catch (err) { /* best-effort */ }
  lastActivity.set(id, Date.now());
  layoutActiveView();
  startThumbnailLoop(id);
  broadcastAccountState(id, 'active');
  clearActivity(id); // you're looking at it now, so any "unread" is seen
  sendTabsToChrome();
  pushAddressBarState();
  saveSession();

  if (show) {
    browserWindow.show();
    browserWindow.focus();
  }
}

function closeTab(id) {
  const entry = tabs.get(id);
  if (!entry) return;

  stopThumbnailLoop(id);
  if (entry.autoRefreshTimer) clearInterval(entry.autoRefreshTimer);

  if (entry.view) {
    if (browserWindow && !browserWindow.isDestroyed() && id === activeTabId) {
      browserWindow.contentView.removeChildView(entry.view);
    }
    webContentsIdToTabId.delete(entry.view.webContents.id);
    try {
      entry.view.webContents.close();
    } catch (err) {
      // best-effort teardown
    }
  }
  lastActivity.delete(id);

  tabs.delete(id);
  tabOrder = tabOrder.filter((t) => t !== id);

  closedTabsStack.push(id);
  if (closedTabsStack.length > CLOSED_STACK_LIMIT) closedTabsStack.shift();

  if (activeTabId === id) {
    activeTabId = null;
    const next = tabOrder[tabOrder.length - 1];
    if (next) activateTab(next);
  }

  broadcastAccountState(id, 'closed');
  sendTabsToChrome();
  updateOverlayIcon();
  saveSession();
}

function scheduleAutoRefresh(id) {
  const entry = tabs.get(id);
  if (!entry) return;
  if (entry.autoRefreshTimer) {
    clearInterval(entry.autoRefreshTimer);
    entry.autoRefreshTimer = null;
  }
  const minutes = entry.account.autoRefreshMinutes || 0;
  if (minutes > 0) {
    entry.autoRefreshTimer = setInterval(() => {
      try { entry.view.webContents.reload(); } catch (err) { /* best-effort */ }
    }, minutes * 60 * 1000);
  }
}

function setActiveZoom(factor) {
  if (!activeTabId) return;
  const entry = tabs.get(activeTabId);
  if (!entry) return;
  const clamped = Math.max(0.25, Math.min(3, factor));
  try { entry.view.webContents.setZoomFactor(clamped); } catch (err) { /* best-effort */ }
  entry.account.zoomFactor = clamped;
  store.update(activeTabId, { zoomFactor: clamped });
  pushAddressBarState();
}

function adjustActiveZoom(delta) {
  if (!activeTabId) return;
  const entry = tabs.get(activeTabId);
  if (!entry) return;
  const current = entry.account.zoomFactor || 1;
  setActiveZoom(current + delta);
}

function tabStateFor(id) {
  if (detachedWindows.has(id)) return 'detached';
  const entry = tabs.get(id);
  return entry ? entry.state : 'closed';
}

function reopenLastClosedTab() {
  while (closedTabsStack.length) {
    const id = closedTabsStack.pop();
    if (tabs.has(id)) continue; // already reopened some other way
    const account = store.get(id);
    if (account) {
      openAccountTab(account);
      return;
    }
    // account was deleted since — skip it and try the next one back
  }
}

function orderedTabIds() {
  return displayOrderedTabs().map((entry) => entry.account.id);
}

function activateRelativeTab(delta) {
  const order = orderedTabIds();
  if (!order.length) return;
  const idx = order.indexOf(activeTabId);
  const next = order[(idx + delta + order.length) % order.length];
  if (next) activateTab(next);
}

function activateTabAtPosition(n) {
  const order = orderedTabIds();
  const id = order[n - 1];
  if (id) activateTab(id);
}

// Shared across the chrome window's own webContents AND every tab's
// webContents — a WebContentsView has its own focus, so shortcuts have to
// be caught wherever the keypress actually lands, not just in the strip.
function handleShortcutInput(event, input) {
  if (input.type !== 'keyDown') return;
  const ctrl = input.control || input.meta;
  if (!ctrl) return;

  if (input.key === 'Tab') {
    event.preventDefault();
    activateRelativeTab(input.shift ? -1 : 1);
  } else if (input.key.toLowerCase() === 'w') {
    event.preventDefault();
    if (activeTabId) closeTab(activeTabId);
  } else if (input.key.toLowerCase() === 't' && input.shift) {
    event.preventDefault();
    reopenLastClosedTab();
  } else if (input.key.toLowerCase() === 'f' && !input.shift) {
    event.preventDefault();
    sendToBrowserChrome('show-find-bar');
  } else if (input.key === '=' || input.key === '+') {
    event.preventDefault();
    adjustActiveZoom(0.1);
  } else if (input.key === '-') {
    event.preventDefault();
    adjustActiveZoom(-0.1);
  } else if (input.key === '0') {
    event.preventDefault();
    setActiveZoom(1);
  } else if (/^[1-9]$/.test(input.key)) {
    event.preventDefault();
    activateTabAtPosition(parseInt(input.key, 10));
  }
}

// A detached window's webContents keeps the `handleShortcutInput`
// listener it was given back when it was a normal tab (EventEmitter
// listeners don't move with the view) — so without this, every one of
// those shortcuts (tab-switch, Ctrl+W, find, even zoom) would silently
// act on the MAIN window's active tab instead of the detached one the
// user is actually looking at. This replaces that listener with one
// scoped to just this window: only the shortcuts that make sense for a
// single, chromeless account window.
function handleDetachedShortcutInput(id) {
  return (event, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    if (!ctrl) return;
    const detached = detachedWindows.get(id);
    if (!detached || detached.win.isDestroyed()) return;

    if (input.key.toLowerCase() === 'w') {
      event.preventDefault();
      detached.win.close();
    } else if (input.key === '=' || input.key === '+') {
      event.preventDefault();
      setDetachedZoom(id, (detached.account.zoomFactor || 1) + 0.1);
    } else if (input.key === '-') {
      event.preventDefault();
      setDetachedZoom(id, (detached.account.zoomFactor || 1) - 0.1);
    } else if (input.key === '0') {
      event.preventDefault();
      setDetachedZoom(id, 1);
    }
    // Tab cycling, Ctrl+1-9, find-in-page, and reopen-last-closed all
    // depend on the main tab strip/find bar, which a detached window
    // doesn't have — intentionally left unhandled here rather than
    // falling through to the main-window versions.
  };
}

function setDetachedZoom(id, factor) {
  const detached = detachedWindows.get(id);
  if (!detached) return;
  const clamped = Math.max(0.25, Math.min(3, factor));
  try { detached.view.webContents.setZoomFactor(clamped); } catch (err) { /* best-effort */ }
  detached.account.zoomFactor = clamped;
  store.update(id, { zoomFactor: clamped });
}

function togglePin(id) {
  const account = store.get(id);
  if (!account) return;
  const updated = store.update(id, { pinned: !account.pinned });
  const entry = tabs.get(id);
  if (entry) entry.account.pinned = updated.pinned;
  sendTabsToChrome();
  refreshTrayMenu();
}

function duplicateAccount(id) {
  const account = store.get(id);
  if (!account) return;
  store.create({
    name: `${account.name} (copy)`,
    color: account.color,
    startUrl: account.startUrl,
    group: account.group
  });
  sendToLauncher('accounts-changed');
  refreshTrayMenu();
}

function closeOtherTabs(keepId) {
  for (const id of [...tabOrder]) {
    if (id === keepId) continue;
    const entry = tabs.get(id);
    if (entry && entry.account.pinned) continue;
    closeTab(id);
  }
}

function detachTab(id) {
  const entry = tabs.get(id);
  if (!entry) return;
  if (entry.cold) materializeTabView(entry);

  // Pull it out of normal tab bookkeeping first — same cleanup as closing
  // a tab, minus destroying the webContents (it moves house, doesn't die).
  stopThumbnailLoop(id);
  if (entry.autoRefreshTimer) clearInterval(entry.autoRefreshTimer);
  if (browserWindow && !browserWindow.isDestroyed() && id === activeTabId) {
    browserWindow.contentView.removeChildView(entry.view);
  }
  tabs.delete(id);
  tabOrder = tabOrder.filter((t) => t !== id);
  if (activeTabId === id) {
    activeTabId = null;
    const next = tabOrder[tabOrder.length - 1];
    if (next) activateTab(next);
  }
  sendTabsToChrome();

  const win = new BrowserWindow({
    width: 1100,
    height: 750,
    title: entry.account.name,
    backgroundColor: '#0b0c10',
    icon: APP_ICON,
    webPreferences: {}
  });
  win.contentView.addChildView(entry.view);
  try { entry.view.webContents.setAudioMuted(false); } catch (err) { /* best-effort */ }
  entry.view.webContents.removeListener('before-input-event', handleShortcutInput);
  entry.view.webContents.on('before-input-event', handleDetachedShortcutInput(id));

  const layout = () => {
    const { width, height } = win.getContentBounds();
    entry.view.setBounds({ x: 0, y: 0, width, height });
  };
  layout();
  win.on('resize', layout);

  const thumbInterval = setInterval(() => captureThumbnail(id), 4000);

  win.on('closed', () => {
    clearInterval(thumbInterval);
    detachedWindows.delete(id);
    try { entry.view.webContents.close(); } catch (err) { /* best-effort */ }
    closedTabsStack.push(id);
    if (closedTabsStack.length > CLOSED_STACK_LIMIT) closedTabsStack.shift();
    broadcastAccountState(id, 'closed');
  });

  detachedWindows.set(id, { win, view: entry.view, account: entry.account });
  broadcastAccountState(id, 'detached');
  refreshTrayMenu();
}

function showTabContextMenu(id) {
  const entry = tabs.get(id);
  if (!entry || !browserWindow || browserWindow.isDestroyed()) return;

  const template = [
    {
      label: entry.account.pinned ? 'Unpin tab' : 'Pin tab',
      click: () => togglePin(id)
    },
    {
      label: 'Detach into new window',
      click: () => detachTab(id)
    },
    {
      label: 'Duplicate account (new blank session)',
      click: () => duplicateAccount(id)
    },
    { type: 'separator' },
    { label: 'Close tab', click: () => closeTab(id) },
    { label: 'Close other tabs', click: () => closeOtherTabs(id) }
  ];

  Menu.buildFromTemplate(template).popup({ window: browserWindow });
}

// ---------------------------------------------------------------------
// Session persistence — reopen last session's tabs on next launch
// ---------------------------------------------------------------------

function saveSession() {
  if (!sessionStore) return;
  sessionStore.save({
    openTabIds: [...tabOrder],
    activeTabId,
    wasVisible: !!(browserWindow && !browserWindow.isDestroyed() && browserWindow.isVisible())
  });
}

function restoreSession() {
  const saved = sessionStore.load();
  if (!saved.openTabIds.length) return;

  for (const id of saved.openTabIds) {
    const account = store.get(id);
    if (!account) continue;
    const isActive = id === saved.activeTabId;
    openAccountTab(account, { activate: isActive, show: false });
  }

  if (saved.wasVisible && browserWindow && !browserWindow.isDestroyed()) {
    browserWindow.show();
    browserWindow.focus();
  }
}

// ---------------------------------------------------------------------
// Idle auto-pause — if the active tab sits untouched, hide the browser
// window the same way a manual minimize would.
// ---------------------------------------------------------------------

function checkIdle() {
  if (!activeTabId) return;
  if (!browserWindow || browserWindow.isDestroyed() || !browserWindow.isVisible()) return;
  const last = lastActivity.get(activeTabId) || 0;
  const timeoutMs = (settingsStore.get().idleTimeoutMinutes || 15) * 60 * 1000;
  if (timeoutMs > 0 && Date.now() - last > timeoutMs) {
    hideBrowserWindow();
  }
}

function checkUnresponsiveTabs() {
  for (const entry of tabs.values()) {
    if (entry.unresponsiveSince && Date.now() - entry.unresponsiveSince > UNRESPONSIVE_RELOAD_MS) {
      entry.unresponsiveSince = null;
      try {
        entry.view.webContents.reload();
      } catch (err) {
        // best-effort
      }
    }
  }
}

// ---------------------------------------------------------------------
// System tray
// ---------------------------------------------------------------------

function createTray() {
  const icon = nativeImage.createFromPath(TRAY_ICON);
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('Nexo Browser');
  tray.on('click', () => showLauncherWindow());
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  const accounts = store ? store.list() : [];

  const accountItems = accounts.map((acc) => {
    const entry = tabs.get(acc.id);
    const state = tabStateFor(acc.id);
    const marker = state === 'active' ? '●' : state === 'detached' ? '◆' : entry && (entry.hasActivity || entry.unreadCount > 0) ? '◉' : '○';
    return { label: `${marker}  ${acc.name}`, click: () => openAccountTab(acc) };
  });

  const template = [
    { label: 'Show dashboard', click: () => showLauncherWindow() },
    {
      label: 'Show browser',
      enabled: tabs.size > 0,
      click: () => {
        if (browserWindow && !browserWindow.isDestroyed()) {
          browserWindow.show();
          browserWindow.focus();
        }
      }
    },
    { type: 'separator' },
    ...(accountItems.length ? accountItems : [{ label: 'No accounts yet', enabled: false }]),
    { type: 'separator' },
    {
      label: 'Reopen last closed tab',
      enabled: closedTabsStack.length > 0,
      click: () => reopenLastClosedTab()
    },
    {
      label: 'Pause browser (hide all tabs)',
      enabled: !!(browserWindow && !browserWindow.isDestroyed() && browserWindow.isVisible()),
      click: () => hideBrowserWindow()
    },
    { type: 'separator' },
    {
      label: 'Check for updates',
      click: () => checkForUpdates()
    },
    { type: 'separator' },
    {
      label: 'Quit Nexo Browser',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ];

  tray.setContextMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------
// Settings — idle timeout, hotkey, launch-at-login, notifications, theme
// ---------------------------------------------------------------------

function registerDashboardHotkey(accelerator) {
  if (currentHotkey) {
    try { globalShortcut.unregister(currentHotkey); } catch (err) { /* best-effort */ }
    currentHotkey = null;
  }
  if (!accelerator) return true;
  const ok = globalShortcut.register(accelerator, () => showLauncherWindow());
  if (ok) currentHotkey = accelerator;
  return ok;
}

function applyLoginItemSetting(enabled) {
  try {
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      args: ['--hidden']
    });
  } catch (err) {
    // best-effort — not critical to app function
  }
}

function broadcastSettings() {
  const settings = settingsStore.get();
  if (launcherWindow && !launcherWindow.isDestroyed()) {
    launcherWindow.webContents.send('settings-updated', settings);
  }
  if (browserWindow && !browserWindow.isDestroyed()) {
    browserWindow.webContents.send('settings-updated', settings);
  }
}

function maybeNotify(account, title) {
  const settings = settingsStore.get();
  if (!settings.notificationsEnabled) return;
  if (!Notification.isSupported()) return;
  const notification = new Notification({
    title: account.name,
    body: title || 'New activity',
    silent: false
  });
  notification.on('click', () => openAccountTab(account));
  notification.show();
}

// ---------------------------------------------------------------------
// IPC — dashboard (accounts CRUD + launching)
// ---------------------------------------------------------------------

ipcMain.handle('accounts:list', () => store.list());

ipcMain.handle('accounts:create', (_e, payload) => {
  const account = store.create({
    autoRefreshMinutes: settingsStore.get().defaultAutoRefreshMinutes || 0,
    ...(payload || {})
  });
  refreshTrayMenu();
  return account;
});

// Drag-and-drop reorder from the launcher grid — orderedIds is every
// account id (not just one group) since accountStore keeps one flat list.
ipcMain.handle('accounts:reorder', (_e, orderedIds) => {
  if (!Array.isArray(orderedIds)) return store.list();
  const reordered = store.reorder(orderedIds);
  sendToLauncher('accounts-changed');
  return reordered;
});

ipcMain.handle('accounts:update', (_e, { id, patch }) => {
  const account = store.update(id, patch || {});
  const entry = tabs.get(id);
  if (entry && account) entry.account = account;
  const detached = detachedWindows.get(id);
  if (detached && account) {
    detached.account = account;
    if (patch && patch.name) detached.win.setTitle(account.name);
  }
  sendTabsToChrome();
  refreshTrayMenu();
  return account;
});

ipcMain.handle('accounts:remove', async (_e, { id, wipeData }) => {
  const account = store.get(id);
  const detached = detachedWindows.get(id);
  if (detached && !detached.win.isDestroyed()) {
    detached.win.close(); // triggers its own 'closed' cleanup
  }
  closeTab(id);
  if (account && wipeData) {
    try {
      await session.fromPartition(account.partition).clearStorageData();
    } catch (err) {
      // best-effort — account record is removed either way
    }
  }
  const result = store.remove(id);
  refreshTrayMenu();
  return result;
});

ipcMain.handle('accounts:open', (_e, id) => {
  const account = store.get(id);
  if (!account) return null;
  openAccountTab(account);
  return { id, state: 'active' };
});

// Bulk launch: open several accounts as tabs in one shot. Each is loaded
// in turn; only the last one ends up active, the rest land straight into
// the paused state, which is exactly what a background tab should be.
ipcMain.handle('accounts:openMany', (_e, ids) => {
  const validIds = Array.isArray(ids) ? ids : [];
  let lastId = null;
  for (const id of validIds) {
    const account = store.get(id);
    if (!account) continue;
    openAccountTab(account);
    lastId = id;
  }
  return { opened: validIds.length, activeId: lastId };
});

ipcMain.handle('accounts:pause', (_e, id) => {
  if (id === activeTabId) hideBrowserWindow();
  return { id, state: tabStateFor(id) };
});

ipcMain.handle('accounts:getState', (_e, id) => tabStateFor(id));

ipcMain.handle('history:get', (_e, id) => historyStore.get(id));

ipcMain.handle('history:clear', (_e, id) => {
  historyStore.clear(id);
  return true;
});

ipcMain.handle('settings:get', () => settingsStore.get());

ipcMain.handle('diagnostics:getResourceUsage', () => {
  const metrics = app.getAppMetrics();
  const byPid = new Map(metrics.map((m) => [m.pid, m]));

  const rows = [];
  for (const entry of tabs.values()) {
    if (!entry.view) {
      rows.push({ id: entry.account.id, name: entry.account.name, state: 'paused', cpuPercent: null, memoryMB: null });
      continue;
    }
    const pid = entry.view.webContents.getOSProcessId();
    const metric = byPid.get(pid);
    rows.push({
      id: entry.account.id,
      name: entry.account.name,
      state: entry.state,
      cpuPercent: metric ? Math.round(metric.cpu.percentCPUUsage * 10) / 10 : null,
      memoryMB: metric ? Math.round(metric.memory.workingSetSize / 1024) : null
    });
  }
  for (const [id, detached] of detachedWindows) {
    const pid = detached.view.webContents.getOSProcessId();
    const metric = byPid.get(pid);
    rows.push({
      id,
      name: detached.account.name,
      state: 'detached',
      cpuPercent: metric ? Math.round(metric.cpu.percentCPUUsage * 10) / 10 : null,
      memoryMB: metric ? Math.round(metric.memory.workingSetSize / 1024) : null
    });
  }
  return rows;
});

ipcMain.handle('settings:update', (_e, patch) => {
  const before = settingsStore.get();
  const updated = settingsStore.update(patch || {});

  if (updated.hotkey !== before.hotkey) {
    registerDashboardHotkey(updated.hotkey);
  }
  if (updated.launchAtLogin !== before.launchAtLogin) {
    applyLoginItemSetting(updated.launchAtLogin);
  }
  if (updated.layoutMode !== before.layoutMode) {
    applyLayoutMode();
  }
  broadcastSettings();
  return updated;
});

ipcMain.handle('accounts:export', async () => {
  const { canceled, filePath } = await dialog.showSaveDialog(launcherWindow, {
    title: 'Export Nexo Browser accounts',
    defaultPath: 'nexo-browser-accounts.json',
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (canceled || !filePath) return { ok: false };
  fs.writeFileSync(filePath, JSON.stringify(store.list(), null, 2), 'utf-8');
  return { ok: true, filePath };
});

ipcMain.handle('accounts:import', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(launcherWindow, {
    title: 'Import Nexo Browser accounts',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (canceled || !filePaths[0]) return { ok: false };
  try {
    const raw = fs.readFileSync(filePaths[0], 'utf-8');
    const incoming = JSON.parse(raw);
    if (!Array.isArray(incoming)) throw new Error('File is not a valid export');
    let added = 0;
    for (const acc of incoming) {
      if (store.restore(acc)) added++;
    }
    refreshTrayMenu();
    return { ok: true, added };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// ---------------------------------------------------------------------
// IPC — browser chrome (tab strip)
// ---------------------------------------------------------------------

ipcMain.handle('tabs:list', () =>
  displayOrderedTabs().map((entry) => ({
    id: entry.account.id,
    name: entry.account.name,
    color: entry.account.color,
    pinned: !!entry.account.pinned,
    faviconUrl: entry.faviconUrl,
    active: entry.account.id === activeTabId,
    hasActivity: entry.hasActivity,
    unreadCount: entry.unreadCount,
    audible: entry.isAudible,
    muted: entry.userMuted
  }))
);

ipcMain.handle('tabs:activate', (_e, id) => {
  activateTab(id);
  return true;
});

ipcMain.handle('tabs:close', (_e, id) => {
  closeTab(id);
  return true;
});

ipcMain.handle('tabs:openDashboard', () => {
  showLauncherWindow();
  return true;
});

ipcMain.on('tabs:contextMenu', (_e, id) => showTabContextMenu(id));

ipcMain.handle('tabs:reorder', (_e, ids) => {
  if (!Array.isArray(ids)) return false;
  const valid = ids.filter((id) => tabs.has(id));
  for (const id of tabOrder) {
    if (!valid.includes(id)) valid.push(id); // safety net for anything the renderer's list missed
  }
  tabOrder = valid;
  sendTabsToChrome();
  saveSession();
  return true;
});

ipcMain.handle('tabs:toggleMute', (_e, id) => {
  const entry = tabs.get(id);
  if (!entry || !entry.view) return false;
  entry.userMuted = !entry.userMuted;
  try {
    entry.view.webContents.setAudioMuted(id === activeTabId ? entry.userMuted : true);
  } catch (err) {
    // best-effort
  }
  sendTabsToChrome();
  return entry.userMuted;
});

// Bulk control for the tab strip's "mute all" button. Pass explicit
// `mute` to force a direction, or omit it to just toggle based on
// whether anything is currently unmuted (mute wins ties, so one
// noisy tab among many muted ones gets silenced rather than the
// reverse).
ipcMain.handle('tabs:muteAll', (_e, mute) => {
  const shouldMute = typeof mute === 'boolean' ? mute : [...tabs.values()].some((e) => !e.userMuted);
  for (const [id, entry] of tabs) {
    entry.userMuted = shouldMute;
    try {
      entry.view.webContents.setAudioMuted(id === activeTabId ? shouldMute : true);
    } catch (err) {
      // best-effort
    }
  }
  sendTabsToChrome();
  return shouldMute;
});

// --- address bar: navigate/back/forward/reload act on whichever tab is active ---

function resolveNavigationInput(input) {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const looksLikeUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || (/^[^\s]+\.[^\s]{2,}$/.test(trimmed) && !trimmed.includes(' '));
  if (looksLikeUrl) {
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

ipcMain.handle('tabs:navigateActive', (_e, input) => {
  if (!activeTabId) return false;
  const entry = tabs.get(activeTabId);
  if (!entry) return false;
  const url = resolveNavigationInput(String(input || ''));
  if (!url) return false;
  entry.view.webContents.loadURL(url);
  return true;
});

ipcMain.handle('tabs:goBack', () => {
  const entry = activeTabId && tabs.get(activeTabId);
  if (entry && entry.view.webContents.canGoBack()) entry.view.webContents.goBack();
  return true;
});

ipcMain.handle('tabs:goForward', () => {
  const entry = activeTabId && tabs.get(activeTabId);
  if (entry && entry.view.webContents.canGoForward()) entry.view.webContents.goForward();
  return true;
});

ipcMain.handle('tabs:reloadActive', () => {
  const entry = activeTabId && tabs.get(activeTabId);
  if (entry) entry.view.webContents.reload();
  return true;
});

// Lets the address bar's zoom indicator reset zoom with a click, mirroring
// the Ctrl+0/+/- keyboard shortcuts that already exist for the active tab.
ipcMain.handle('tabs:setZoom', (_e, factor) => {
  setActiveZoom(typeof factor === 'number' ? factor : 1);
  return true;
});

ipcMain.handle('tabs:setAutoRefresh', (_e, { id, minutes }) => {
  const account = store.update(id, { autoRefreshMinutes: Math.max(0, parseInt(minutes, 10) || 0) });
  const entry = tabs.get(id);
  if (entry) {
    entry.account.autoRefreshMinutes = account.autoRefreshMinutes;
    scheduleAutoRefresh(id);
    if (id === activeTabId) pushAddressBarState();
  }
  return account;
});

ipcMain.handle('tabs:find', (_e, { query, forward, findNext }) => {
  const entry = activeTabId && tabs.get(activeTabId);
  if (!entry) return false;
  if (!query) {
    entry.view.webContents.stopFindInPage('clearSelection');
    return true;
  }
  entry.view.webContents.findInPage(query, { forward: forward !== false, findNext: !!findNext });
  return true;
});

ipcMain.handle('tabs:stopFind', () => {
  const entry = activeTabId && tabs.get(activeTabId);
  if (entry) entry.view.webContents.stopFindInPage('clearSelection');
  return true;
});

// Renderer owns the find bar's own show/hide, but only main knows where
// the native tab view is — so it reports visibility here and we grow or
// shrink the view's bounds to actually make room for the bar.
ipcMain.on('tabs:setFindBarVisible', (_e, visible) => {
  findBarVisible = !!visible;
  layoutActiveView();
});

ipcMain.handle('tabs:getAddressState', () => {
  if (!activeTabId) return null;
  const entry = tabs.get(activeTabId);
  if (!entry) return null;
  const wc = entry.view.webContents;
  return {
    id: activeTabId,
    url: wc.getURL(),
    canGoBack: wc.canGoBack(),
    canGoForward: wc.canGoForward(),
    zoomFactor: entry.account.zoomFactor || 1,
    autoRefreshMinutes: entry.account.autoRefreshMinutes || 0
  };
});

// One-way ping from a tab's activity preload — resets its idle clock.
ipcMain.on('nexo:tab-activity', (event) => {
  const id = webContentsIdToTabId.get(event.sender.id);
  if (id) lastActivity.set(id, Date.now());
});

// Full backup / restore — unlike Export/Import (which only save
// name/color/URL), this copies each account's actual session folder, so a
// restore leaves accounts still signed in. Destination is a plain folder,
// not a single zip file, so no extra archiving dependency is needed.
ipcMain.handle('accounts:fullBackup', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(launcherWindow, {
    title: 'Choose a folder to save the full backup into',
    properties: ['openDirectory', 'createDirectory']
  });
  if (canceled || !filePaths[0]) return { ok: false };

  const destRoot = path.join(filePaths[0], `nexo-browser-backup-${Date.now()}`);
  fs.mkdirSync(destRoot, { recursive: true });

  const userData = app.getPath('userData');
  fs.copyFileSync(path.join(userData, 'accounts.json'), path.join(destRoot, 'accounts.json'));
  try {
    fs.copyFileSync(path.join(userData, 'session.json'), path.join(destRoot, 'session.json'));
  } catch (err) {
    // no session.json yet — fine, nothing open before
  }

  const partitionsDir = path.join(userData, 'Partitions');
  const destPartitions = path.join(destRoot, 'Partitions');
  for (const acc of store.list()) {
    const folderName = acc.partition.replace(/^persist:/, '');
    const src = path.join(partitionsDir, folderName);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(destPartitions, folderName), { recursive: true });
    }
  }

  settingsStore.update({ lastBackupAt: Date.now() });
  return { ok: true, path: destRoot };
});

ipcMain.handle('accounts:fullRestore', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(launcherWindow, {
    title: 'Select a Nexo Browser backup folder',
    properties: ['openDirectory']
  });
  if (canceled || !filePaths[0]) return { ok: false };

  const src = filePaths[0];
  const accountsFile = path.join(src, 'accounts.json');
  if (!fs.existsSync(accountsFile)) {
    return { ok: false, error: 'That folder does not look like a Nexo Browser backup.' };
  }

  let incoming;
  try {
    incoming = JSON.parse(fs.readFileSync(accountsFile, 'utf-8'));
  } catch (err) {
    return { ok: false, error: 'Could not read accounts.json in that folder.' };
  }
  if (!Array.isArray(incoming)) {
    return { ok: false, error: 'That backup file looks corrupted.' };
  }

  let added = 0;
  for (const acc of incoming) {
    if (store.restore(acc)) added++;
  }

  const srcPartitions = path.join(src, 'Partitions');
  const destPartitions = path.join(app.getPath('userData'), 'Partitions');
  if (fs.existsSync(srcPartitions)) {
    for (const folder of fs.readdirSync(srcPartitions)) {
      fs.cpSync(path.join(srcPartitions, folder), path.join(destPartitions, folder), { recursive: true });
    }
  }

  refreshTrayMenu();
  return { ok: true, added };
});

// ---------------------------------------------------------------------
// Auto-update (electron-updater, publishing to GitHub Releases)
// ---------------------------------------------------------------------

let updaterListenersRegistered = false;

function checkForUpdates() {
  if (!autoUpdater) return; // module not installed yet — silently skip
  try {
    if (!updaterListenersRegistered) {
      autoUpdater.autoDownload = true;
      autoUpdater.on('update-downloaded', () => {
        dialog.showMessageBox(launcherWindow || undefined, {
          type: 'info',
          title: 'Nexo Browser update ready',
          message: 'An update has downloaded. Restart now to install it?',
          buttons: ['Restart now', 'Later']
        }).then((result) => {
          if (result.response === 0) {
            isQuitting = true;
            autoUpdater.quitAndInstall();
          }
        });
      });
      autoUpdater.on('error', () => {
        // Most common cause: no publish target configured yet, or offline —
        // neither should ever interrupt someone just using the app.
      });
      updaterListenersRegistered = true;
    }
    autoUpdater.checkForUpdatesAndNotify();
  } catch (err) {
    // best-effort — never let update-checking break the app
  }
}

// ---------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------

app.whenReady().then(() => {
  if (typeof WebContentsView !== 'function') {
    dialog.showErrorBox(
      'Nexo Browser',
      'This build needs Electron 30 or newer (for tabbed browsing). ' +
      'Run "npm install" to make sure the pinned Electron version installed correctly.'
    );
    app.quit();
    return;
  }

  store = new AccountStore(app.getPath('userData'));
  sessionStore = new SessionStore(app.getPath('userData'));
  settingsStore = new SettingsStore(app.getPath('userData'));
  historyStore = new HistoryStore(app.getPath('userData'));

  const startHidden = process.argv.includes('--hidden');
  createLauncherWindow(startHidden);
  createTray();
  restoreSession();

  setInterval(checkIdle, IDLE_CHECK_INTERVAL_MS);
  setInterval(checkUnresponsiveTabs, 5000);
  checkForUpdates();

  registerDashboardHotkey(settingsStore.get().hotkey);
  applyLoginItemSetting(settingsStore.get().launchAtLogin);

  app.on('activate', () => {
    showLauncherWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  saveSession();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
