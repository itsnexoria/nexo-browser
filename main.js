const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, dialog, shell, Tray, nativeImage, globalShortcut, screen, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const AccountStore = require('./accountStore');
const HistoryStore = require('./historyStore');

let tray, quitting, win, accounts, history, state, active, inset = 0, split = null, seq = 0;
const tabs = new Map(), closed = [], wired = new Set();
const BLOCK = /(^|\.)(doubleclick\.net|googlesyndication\.com|googleadservices\.com|google-analytics\.com|adnxs\.com|taboola\.com|outbrain\.com|criteo\.com|scorecardresearch\.com|hotjar\.com|amazon-adsystem\.com)$/;
const ENGINES = { Google: 'https://www.google.com/search?q=', DuckDuckGo: 'https://duckduckgo.com/?q=', Brave: 'https://search.brave.com/search?q=', Bing: 'https://www.bing.com/search?q=' };
const file = () => path.join(app.getPath('userData'), 'state.json');
const load = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return {}; } };
const save = () => {
  state.tabs = [...tabs.values()].map(t => ({ url: t.url, title: t.title, acc: t.acc, pinned: t.pinned, muted: t.muted, every: t.every, page: t.page }));
  fs.writeFileSync(file() + '.tmp', JSON.stringify(state));
  fs.renameSync(file() + '.tmp', file());
};
const toURL = s => {
  s = s.trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (/^(localhost(:\d+)?|[^\s/]+\.[a-z]{2,})(\/\S*)?$/i.test(s)) return 'https://' + s;
  return (ENGINES[state.engine] || ENGINES.Google) + encodeURIComponent(s);
};

function push() {
  if (!win || win.isDestroyed()) return;
  const t = tabs.get(active);
  win.webContents.send('state', {
    active, split, win: process.platform === 'win32', linux: process.platform === 'linux', side: state.side, shield: state.shield, bookmarks: state.bookmarks,
    accounts: accounts.list(), google, ui: { ...LOOK, ...state.ui }, sites: state.sites || SITES, widgets: state.widgets || [{ type: 'todo' }, { type: 'notes' }],
    prefs: { engine: state.engine || 'Google', tray: !!state.tray, sleep: state.sleep ?? 15, startup: app.getLoginItemSettings().openAtLogin, version: app.getVersion() },
    tabs: [...tabs.values()].map(({ view, ...x }) => x),
    nav: t?.view ? { back: t.view.webContents.canGoBack(), fwd: t.view.webContents.canGoForward() } : {}
  });
}

const google = {};
const LOOK = { theme: 'system', accent: '', font: 'system', bg: 'aurora', color: '#202030', image: '', dim: 35, tile: 108, radius: 20, clock: true, h12: false, search: true, sites: true, recent: true, widgets: true, greeting: '' };
const SITES = [['Google', 'google.com'], ['YouTube', 'youtube.com'], ['Gmail', 'mail.google.com'], ['GitHub', 'github.com'], ['Reddit', 'reddit.com'], ['Mastodon', 'mastodon.social']].map(([title, url]) => ({ title, url }));
async function checkGoogle() {
  for (const a of accounts.list()) {
    const found = await session.fromPartition(a.partition).cookies.get({ name: 'SID' });
    google[a.id] = { in: found.some(c => /google\./.test(c.domain)), email: state.emails?.[a.id] };
  }
  push();
}
function openSettings() {
  const t = [...tabs.values()].find(x => x.page === 'settings');
  if (t) { active = t.id; layout(); } else open('', undefined, true, { page: 'settings', title: 'Settings' });
  checkGoogle();
}
async function removeProfile(acc) {
  const r = await ask(`Delete “${acc.name}” and sign it out? This can’t be undone.`, 'Delete', 'Cancel');
  if (r.response !== 1 || accounts.list().length < 2) return;
  const other = accounts.list().find(a => a.id !== acc.id).id;
  const doomed = [...tabs.values()].filter(t => t.acc === acc.id);
  if (doomed.length === tabs.size) open('', other);
  doomed.forEach(t => close(t.id));
  await session.fromPartition(acc.partition).clearStorageData();
  history.clear(acc.id); accounts.remove(acc.id); push(); save();
}
const signIn = id => open('https://accounts.google.com/', id);
const reloadProfile = id => tabs.forEach(t => t.acc === id && t.view?.webContents.reload());

function layout() {
  dismiss?.(); dismiss = null;
  const [w, h] = win.getContentSize();
  const x = state.side ? 232 : 0, y = (state.side ? 52 : 92) + inset;
  const shown = [active, split].filter((id, i, a) => tabs.get(id)?.url && !tabs.get(id).error && a.indexOf(id) === i);
  for (const v of [...win.contentView.children]) win.contentView.removeChildView(v);
  shown.forEach((id, i) => {
    const t = tabs.get(id);
    wake(t);
    const each = Math.floor((w - x) / shown.length);
    t.view.setBounds({ x: x + i * each, y, width: each, height: Math.max(0, h - y) });
    win.contentView.addChildView(t.view);
  });
  push();
}

function wireSession(partition) {
  const s = session.fromPartition(partition);
  if (wired.has(partition)) return;
  wired.add(partition);
  s.setUserAgent(s.getUserAgent().replace(/ (Electron|nexo-browser|NexoBrowser|Nexo Browser)\/\S+/gi, ''));
  s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: state.shield && d.resourceType !== 'mainFrame' && BLOCK.test(new URL(d.url).hostname) }));
  s.setPermissionRequestHandler(async (wc, perm, cb, d) => {
    if (['fullscreen', 'clipboard-sanitized-write'].includes(perm)) return cb(true);
    const r = await ask(`${new URL(d.requestingUrl).hostname} wants: ${perm}`, 'Allow', 'Block');
    cb(r.response === 1);
  });
  s.on('will-download', (e, item) => {
    item.on('updated', () => win.setProgressBar(item.getReceivedBytes() / (item.getTotalBytes() || 1)));
    item.once('done', (e2, st) => { win.setProgressBar(-1); if (st === 'completed') shell.showItemInFolder(item.getSavePath()); });
  });
}

function wake(t) {
  t.used = Date.now();
  if (t.view) return;
  const acc = accounts.get(t.acc);
  wireSession(acc.partition);
  t.view = new WebContentsView({ webPreferences: { partition: acc.partition, sandbox: true } });
  t.view.setBackgroundColor('#ffffff');
  t.asleep = false;
  const wc = t.view.webContents;
  const sync = () => {
    t.url = wc.getURL() || t.url; t.title = wc.getTitle() || t.url; t.loading = wc.isLoading();
    push();
  };
  for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) wc.on(ev, sync);
  wc.on('did-stop-loading', () => { history.record(t.acc, t.url, t.title);
    const mail = /^https:\/\/mail\.google\.com\//.test(t.url) && t.title.match(/[\w.+-]+@[\w-]+\.[\w.]+/);
    if (mail) (state.emails ||= {})[t.acc] = mail[0];
    save(); if (/google\./.test(t.url)) checkGoogle(); });
  wc.on('page-favicon-updated', (e, icons) => { t.icon = icons[0]; push(); });
  wc.on('audio-state-changed', e => { t.audio = e.audible; push(); });
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (disposition === 'new-window') return { action: 'allow' };
    if (/^https?:/.test(url)) open(url, t.acc, disposition !== 'background-tab');
    return { action: 'deny' };
  });
  wc.setAudioMuted(!!t.muted);
  wc.on('did-start-loading', () => { if (t.error) { delete t.error; layout(); } });
  wc.on('did-fail-load', (e, code, description, url, isMainFrame) => { if (isMainFrame && code !== -3) { t.error = description; t.url = url; layout(); } });
  wc.on('render-process-gone', () => setTimeout(() => !wc.isDestroyed() && wc.reload(), 1000));
  wc.loadURL(t.url).catch(() => {});
}

function open(url = '', acc = tabs.get(active)?.acc || accounts.list()[0].id, focus = true, extra = {}) {
  const id = ++seq;
  tabs.set(id, { id, url, acc, title: url || 'New tab', used: Date.now(), ...extra });
  if (focus) active = id; else wake(tabs.get(id));
  layout(); save();
}

function sleep(t) {
  if (!t.view || t.id === active || t.id === split) return;
  win.contentView.removeChildView(t.view); t.view.webContents.close();
  t.view = null; t.asleep = true; t.loading = t.audio = false; push();
}
const show = () => { win.show(); win.focus(); };
let menuView, menuReady, clicks = [], dismiss;
const ask = (message, yes, no = 'Cancel') => new Promise(res => popup([{ type: 'text', label: message }, { label: no, click: () => res({ response: 0 }) }, { label: yes, click: () => res({ response: 1 }) }], true, () => res({ response: 0 })));
async function popup(items, center, onDismiss) {
  if (!menuView) {
    menuView = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload.js') } });
    menuView.setBackgroundColor('#00000000');
    menuReady = menuView.webContents.loadFile('src/menu.html');
  }
  await menuReady;
  dismiss?.();
  dismiss = onDismiss;
  clicks = [];
  const plain = list => list.filter(i => i.visible !== false).map(({ click, submenu, ...i }) => ({ ...i, submenu: submenu && plain(submenu), id: click ? clicks.push(() => click({ checked: !i.checked })) - 1 : undefined }));
  const c = screen.getCursorScreenPoint(), b = win.getContentBounds(), [width, height] = win.getContentSize();
  menuView.setBounds({ x: 0, y: 0, width, height });
  win.contentView.addChildView(menuView);
  menuView.webContents.send('menu', { center, items: plain(items), x: c.x - b.x, y: c.y - b.y, accent: accounts.get(tabs.get(active).acc).color });
  menuView.webContents.focus();
}

function close(id = active) {
  const t = tabs.get(id), ids = [...tabs.keys()], i = ids.indexOf(id);
  if (!t) return;
  if (t.url) closed.push({ url: t.url, acc: t.acc });
  if (t.view) { win.contentView.removeChildView(t.view); t.view.webContents.close(); }
  tabs.delete(id);
  if (split === id) split = null;
  if (!tabs.size) return open();
  if (active === id) active = ids[i + 1] || ids[i - 1];
  layout(); save();
}

const actions = {
  ready: () => { layout(); checkGoogle(); },
  settings: openSettings,
  ui: ([k, v]) => {
    if (!(k in LOOK) || k === 'image') return;
    (state.ui ||= {})[k] = typeof LOOK[k] === 'number' ? Number(v) : v;
    if (k === 'theme') nativeTheme.themeSource = v;
    push(); save();
  },
  widgets: list => { state.widgets = list; push(); save(); },
  sites: list => { state.sites = list || undefined; push(); save(); },
  image: async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }] });
    if (r.canceled) return;
    const to = path.join(app.getPath('userData'), 'background' + path.extname(r.filePaths[0]));
    fs.copyFileSync(r.filePaths[0], to);
    Object.assign(state.ui ||= {}, { image: pathToFileURL(to).href + '?v=' + Date.now(), bg: 'image' });
    push(); save();
  },
  set: ([k, v]) => {
    if (k === 'startup') app.setLoginItemSettings({ openAtLogin: !!v });
    else if (['engine', 'tray', 'sleep'].includes(k)) state[k] = k === 'sleep' ? Number(v) : v;
    push(); save();
  },
  edit: ([id, patch]) => { accounts.update(id, patch); push(); },
  del: id => removeProfile(accounts.get(id)),
  signin: signIn,
  manage: id => open('https://myaccount.google.com/', id),
  addgoogle: () => signIn(accounts.create({ name: 'Account ' + (accounts.list().length + 1) }).id),
  signout: async id => {
    const jar = session.fromPartition(accounts.get(id).partition).cookies;
    for (const c of await jar.get({})) if (/(google\.[a-z.]+|youtube\.com)$/.test(c.domain))
      await jar.remove(`https://${c.domain.replace(/^\./, '')}${c.path}`, c.name);
    if (state.emails) delete state.emails[id];
    save(); reloadProfile(id); checkGoogle();
  },
  wipe: async () => {
    const acc = accounts.get(tabs.get(active).acc);
    const r = await ask(`Clear all browsing data for “${acc.name}”?`, 'Clear', 'Cancel');
    if (r.response !== 1) return;
    const s = session.fromPartition(acc.partition);
    await s.clearStorageData(); await s.clearCache();
    history.clear(acc.id); if (state.emails) delete state.emails[acc.id];
    save(); reloadProfile(acc.id); checkGoogle();
  },
  min: () => win.minimize(),
  max: () => win.isMaximized() ? win.unmaximize() : win.maximize(),
  quit: () => win.close(),
  chrome: ([color, symbolColor]) => { if (process.platform === 'win32') win.setTitleBarOverlay({ color, symbolColor, height: 39 }); },
  new: a => open('', a),
  select: id => { active = id; if (split === id) split = null; layout(); },
  close,
  go: s => { const t = tabs.get(active); delete t.page; delete t.error; t.url = toURL(s); if (t.view) t.view.webContents.loadURL(t.url).catch(() => {}); layout(); },
  back: () => tabs.get(active).view?.webContents.goBack(),
  fwd: () => tabs.get(active).view?.webContents.goForward(),
  reload: () => { const t = tabs.get(active); if (t.error) t.view.webContents.loadURL(t.url).catch(() => {}); else t.view?.webContents.reload(); },
  menu: id => {
    const t = tabs.get(id), wc = t.view?.webContents;
    popup([
      { label: t.pinned ? 'Unpin' : 'Pin', click: () => { t.pinned = !t.pinned; push(); save(); } },
      { label: t.muted ? 'Unmute' : 'Mute', click: () => { t.muted = !t.muted; wc?.setAudioMuted(t.muted); push(); save(); } },
      { label: 'Duplicate', click: () => open(t.url, t.acc) },
      { label: 'Split view', enabled: id !== active, click: () => actions.split(id) },
      { label: 'Sleep now', enabled: !!t.view && id !== active && id !== split, click: () => sleep(t) },
      { label: 'Auto-refresh', submenu: [0, 1, 5, 15, 60].map(n => ({ label: n ? n + ' min' : 'Off', type: 'radio', checked: (t.every || 0) === n, click: () => { t.every = n; t.fresh = Date.now(); save(); } })) },
      { type: 'separator' },
      { label: 'Close', click: () => close(id) },
      { label: 'Close others', click: () => [...tabs.values()].filter(o => o.id !== id && !o.pinned).forEach(o => { active = id; close(o.id); }) }
    ]);
  },
  move: ([from, to]) => {
    const list = [...tabs], i = list.findIndex(x => x[0] === from), j = list.findIndex(x => x[0] === to);
    if (i < 0 || j < 0) return;
    list.splice(j, 0, ...list.splice(i, 1));
    tabs.clear(); list.forEach(([k, v]) => tabs.set(k, v)); push(); save();
  },
  profiles: () => popup([
    ...accounts.list().map(a => ({ label: a.name, dot: a.color, checked: a.id === tabs.get(active).acc, click: () => open('', a.id) })),
    { type: 'separator' },
    { label: 'Add profile…', click: () => { win.webContents.focus(); win.webContents.send('cmd', 'add'); } }
  ]),
  more: () => {
    const acc = accounts.get(tabs.get(active).acc);
    popup([
      { label: 'Settings', click: openSettings },
      { type: 'separator' },
      { label: 'Rename profile', click: () => { win.webContents.focus(); win.webContents.send('cmd', 'rename'); } },
      { label: 'Profile colour', submenu: Object.entries({ Violet: '#7c6cf0', Blue: '#2f81f7', Green: '#2ea66f', Orange: '#e8833a', Red: '#e5534b', Pink: '#d6589f' }).map(([label, color]) => ({ label, click: () => { accounts.update(acc.id, { color }); push(); } })) },
      { label: 'Delete profile…', enabled: accounts.list().length > 1, click: () => removeProfile(acc) },
      { type: 'separator' },
      { label: 'Search engine', submenu: Object.keys(ENGINES).map(n => ({ label: n, type: 'radio', checked: (state.engine || 'Google') === n, click: () => { state.engine = n; save(); } })) },
      { label: 'Keep running in tray', type: 'checkbox', checked: !!state.tray, click: i => { state.tray = i.checked; save(); } },
      { label: 'Start with Windows', type: 'checkbox', visible: process.platform === 'win32', checked: app.getLoginItemSettings().openAtLogin, click: i => app.setLoginItemSettings({ openAtLogin: i.checked }) },
      { label: 'Clear this profile’s history', click: () => history.clear(acc.id) }
    ]);
  },
  rename: name => { accounts.update(tabs.get(active).acc, { name }); push(); },
  split: id => { split = split || id === active ? null : id; layout(); },
  side: () => { state.side = !state.side; layout(); save(); },
  shield: () => { state.shield = !state.shield; push(); save(); },
  star: () => {
    const t = tabs.get(active); if (!t.url) return;
    const n = state.bookmarks.filter(b => b.url !== t.url);
    state.bookmarks = n.length < state.bookmarks.length ? n : [...n, { url: t.url, title: t.title }];
    push(); save();
  },
  profile: name => open('', accounts.create({ name }).id),
  inset: px => { inset = px; layout(); },
  find: q => { const wc = tabs.get(active).view?.webContents; if (wc) q ? wc.findInPage(q) : wc.stopFindInPage('clearSelection'); }
};

if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => win && show());
app.on('web-contents-created', (e, wc) => wc.on('will-navigate', (ev, url) => { if (wc === win?.webContents || wc === menuView?.webContents) ev.preventDefault(); }));
app.whenReady().then(() => {
  if (!app.hasSingleInstanceLock()) return;
  const dir = app.getPath('userData');
  accounts = new AccountStore(dir); history = new HistoryStore(dir);
  if (!accounts.list().length) accounts.create({ name: 'Personal' });
  state = { side: false, shield: true, bookmarks: [], tabs: [], ...load() };
  nativeTheme.themeSource = state.ui?.theme || 'system';
  win = new BrowserWindow({ ...(process.platform === 'win32' && { titleBarStyle: 'hidden', titleBarOverlay: { height: 39 } }), ...(process.platform === 'linux' && { frame: false }), width: 1360, height: 860, minWidth: 720, backgroundColor: '#1c1b22', icon: path.join(__dirname, 'assets/icon-512.png'), webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  ipcMain.handle('do', (e, name, arg) => e.sender === win.webContents && actions[name]?.(arg));
  ipcMain.handle('pick', (e, id) => {
    if (e.sender !== menuView?.webContents) return;
    win.contentView.removeChildView(menuView);
    win.webContents.focus();
    const closed = dismiss; dismiss = null;
    clicks[id]?.();
    closed?.();
  });
  ipcMain.handle('suggest', (e, q) => {
    const all = [...state.bookmarks, ...history.get(tabs.get(active).acc)], seen = new Set();
    return all.filter(h => (h.url + h.title).toLowerCase().includes(q.toLowerCase()) && !seen.has(h.url) && seen.add(h.url)).slice(0, 6);
  });

  const key = (accelerator, fn) => ({ label: accelerator, accelerator, click: fn });
  const ui = c => () => { win.webContents.focus(); win.webContents.send('cmd', c); };
  const step = d => () => { const ids = [...tabs.keys()]; actions.select(ids[(ids.indexOf(active) + d + ids.length) % ids.length]); };
  const zoom = d => () => { const wc = tabs.get(active).view?.webContents; if (wc) wc.setZoomLevel(d ? wc.getZoomLevel() + d : 0); };
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'editMenu' }, { label: 'Browser', submenu: [
    key('CmdOrCtrl+T', () => { open(); ui('url')(); }), key('CmdOrCtrl+W', () => close()),
    key('CmdOrCtrl+Shift+T', () => { const c = closed.pop(); if (c) open(c.url, c.acc); }),
    key('CmdOrCtrl+L', ui('url')), key('CmdOrCtrl+F', ui('find')), key('CmdOrCtrl+R', actions.reload), key('F5', actions.reload),
    key('Alt+Left', actions.back), key('Alt+Right', actions.fwd), key('CmdOrCtrl+D', actions.star), key('CmdOrCtrl+B', actions.side),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => key('CmdOrCtrl+' + n, () => { const ids = [...tabs.values()].sort((a, b) => !!b.pinned - !!a.pinned).map(t => t.id); const id = n === 9 ? ids.at(-1) : ids[n - 1]; if (id) actions.select(id); })),
    key('CmdOrCtrl+,', openSettings),
    key('Ctrl+Tab', step(1)), key('Ctrl+Shift+Tab', step(-1)),
    key('CmdOrCtrl+=', zoom(0.5)), key('CmdOrCtrl+-', zoom(-0.5)), key('CmdOrCtrl+0', zoom(0)), { role: 'togglefullscreen' }
  ] }]));
  win.setMenuBarVisibility(false);

  for (const t of state.tabs) if (accounts.get(t.acc)) { const id = ++seq; tabs.set(id, { ...t, id, used: 0, asleep: !!t.url }); active ||= id; }
  win.loadFile('src/ui.html');
  if (!tabs.size) open();
  win.on('resize', layout);
  setInterval(() => {
    for (const t of tabs.values()) {
      if (!t.view) continue;
      if (t.every && Date.now() - (t.fresh || 0) >= t.every * 60000) { t.fresh = Date.now(); t.view.webContents.reload(); }
      else if (!t.every && !t.pinned && !t.audio && (state.sleep ?? 15) && Date.now() - t.used > (state.sleep ?? 15) * 60000) sleep(t);
    }
  }, 30000);
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets/tray-icon.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('Nexo Browser');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open', click: show }, { label: 'Quit', click: () => app.quit() }]));
  tray.on('click', show);
  globalShortcut.register('Ctrl+Alt+N', show);
  win.on('close', e => { if (state.tray && !quitting) { e.preventDefault(); win.hide(); } });
  if (app.isPackaged) require('electron-updater').autoUpdater.checkForUpdatesAndNotify().catch(() => {});
});
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit());
