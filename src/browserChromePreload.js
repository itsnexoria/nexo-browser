const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nexoTabs', {
  list: () => ipcRenderer.invoke('tabs:list'),
  activate: (id) => ipcRenderer.invoke('tabs:activate', id),
  close: (id) => ipcRenderer.invoke('tabs:close', id),
  openDashboard: () => ipcRenderer.invoke('tabs:openDashboard'),
  showContextMenu: (id) => ipcRenderer.send('tabs:contextMenu', id),
  reorder: (ids) => ipcRenderer.invoke('tabs:reorder', ids),
  toggleMute: (id) => ipcRenderer.invoke('tabs:toggleMute', id),
  muteAll: (mute) => ipcRenderer.invoke('tabs:muteAll', mute),

  navigate: (input) => ipcRenderer.invoke('tabs:navigateActive', input),
  goBack: () => ipcRenderer.invoke('tabs:goBack'),
  goForward: () => ipcRenderer.invoke('tabs:goForward'),
  reloadActive: () => ipcRenderer.invoke('tabs:reloadActive'),
  setZoom: (factor) => ipcRenderer.invoke('tabs:setZoom', factor),
  setAutoRefresh: (id, minutes) => ipcRenderer.invoke('tabs:setAutoRefresh', { id, minutes }),
  getAddressState: () => ipcRenderer.invoke('tabs:getAddressState'),
  find: (query, forward, findNext) => ipcRenderer.invoke('tabs:find', { query, forward, findNext }),
  stopFind: () => ipcRenderer.invoke('tabs:stopFind'),
  setFindBarVisible: (visible) => ipcRenderer.send('tabs:setFindBarVisible', visible),
  getSettings: () => ipcRenderer.invoke('settings:get'),

  onTabsUpdated: (cb) => {
    const listener = (_e, tabs) => cb(tabs);
    ipcRenderer.on('tabs-updated', listener);
    return () => ipcRenderer.removeListener('tabs-updated', listener);
  },
  onAddressUpdated: (cb) => {
    const listener = (_e, state) => cb(state);
    ipcRenderer.on('address-updated', listener);
    return () => ipcRenderer.removeListener('address-updated', listener);
  },
  onShowFindBar: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('show-find-bar', listener);
    return () => ipcRenderer.removeListener('show-find-bar', listener);
  },
  onFindResults: (cb) => {
    const listener = (_e, result) => cb(result);
    ipcRenderer.on('find-results', listener);
    return () => ipcRenderer.removeListener('find-results', listener);
  },
  onSettingsUpdated: (cb) => {
    const listener = (_e, settings) => cb(settings);
    ipcRenderer.on('settings-updated', listener);
    return () => ipcRenderer.removeListener('settings-updated', listener);
  }
});
