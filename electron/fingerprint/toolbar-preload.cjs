'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('fingerprintToolbar', {
  navigate: url => ipcRenderer.invoke('fingerprint-toolbar', { action: 'navigate', url }),
  command: action => ipcRenderer.invoke('fingerprint-toolbar', { action }),
  onState: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('fingerprint-toolbar-state', listener); return () => ipcRenderer.removeListener('fingerprint-toolbar-state', listener); },
});
