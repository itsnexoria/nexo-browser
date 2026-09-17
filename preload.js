const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nexo', {
  list: () => ipcRenderer.invoke('accounts:list'),
  create: (payload) => ipcRenderer.invoke('accounts:create', payload),
  update: (id, patch) => ipcRenderer.invoke('accounts:update', { id, patch }),
  remove: (id, wipeData) => ipcRenderer.invoke('accounts:remove', { id, wipeData }),
  open: (id) => ipcRenderer.invoke('accounts:open', id),
  openMany: (ids) => ipcRenderer.invoke('accounts:openMany', ids),
  pause: (id) => ipcRenderer.invoke('accounts:pause', id),
  getState: (id) => ipcRenderer.invoke('accounts:getState', id),
  reorderAccounts: (orderedIds) => ipcRenderer.invoke('accounts:reorder', orderedIds),
  exportAccounts: () => ipcRenderer.invoke('accounts:export'),
  importAccounts: () => ipcRenderer.invoke('accounts:import'),
  fullBackup: () => ipcRenderer.invoke('accounts:fullBackup'),
  fullRestore: () => ipcRenderer.invoke('accounts:fullRestore'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),

  getHistory: (id) => ipcRenderer.invoke('history:get', id),
  clearHistory: (id) => ipcRenderer.invoke('history:clear', id),
  navigateActive: (url) => ipcRenderer.invoke('tabs:navigateActive', url),

  getResourceUsage: () => ipcRenderer.invoke('diagnostics:getResourceUsage'),

  onThumbnail: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('account-thumbnail-updated', listener);
    return () => ipcRenderer.removeListener('account-thumbnail-updated', listener);
  },
  onStateChanged: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('account-state-changed', listener);
    return () => ipcRenderer.removeListener('account-state-changed', listener);
  },
  onActivityChanged: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('account-activity-changed', listener);
    return () => ipcRenderer.removeListener('account-activity-changed', listener);
  },
  onFaviconChanged: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('account-favicon-updated', listener);
    return () => ipcRenderer.removeListener('account-favicon-updated', listener);
  },
  onAccountsChanged: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('accounts-changed', listener);
    return () => ipcRenderer.removeListener('accounts-changed', listener);
  },
  onSettingsUpdated: (cb) => {
    const listener = (_e, settings) => cb(settings);
    ipcRenderer.on('settings-updated', listener);
    return () => ipcRenderer.removeListener('settings-updated', listener);
  }
});
