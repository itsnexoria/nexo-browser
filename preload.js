const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('nexo', {
  do: (n, a) => ipcRenderer.invoke('do', n, a),
  pick: i => ipcRenderer.invoke('pick', i),
  suggest: q => ipcRenderer.invoke('suggest', q),
  on: (ch, fn) => ipcRenderer.on(ch, (e, d) => fn(d))
});
