'use strict';
const { contextBridge, ipcRenderer } = require('electron');
if (location.origin === 'https://linze.lovable.app') {
  const call = (action, payload) => ipcRenderer.invoke('listpilot-fingerprint', { action, payload });
  const api = {
    apiVersion: 1,
    authenticate: token => call('authenticate', { token }),
    deauthenticate: () => call('deauthenticate'),
    sync: configs => call('sync', { configs }),
    list: () => call('list'),
    create: (config, proxy) => call('create', { config, proxy }),
    update: (config, proxy) => call('update', { config, proxy }),
    remove: (id, deleteData) => call('remove', { id, deleteData }),
    start: id => call('start', { id }), stop: id => call('stop', { id }),
    startMany: ids => call('startMany', { ids }), stopMany: ids => call('stopMany', { ids }),
    testProxy: id => call('testProxy', { id }), exportConfig: id => call('export', { id }),
    importConfig: payload => call('import', { payload }), dataSize: id => call('dataSize', { id }),
    subscribe: callback => {
      if (typeof callback !== 'function') return () => {};
      const listener = () => callback(); ipcRenderer.on('listpilot-fingerprint-changed', listener);
      return () => ipcRenderer.removeListener('listpilot-fingerprint-changed', listener);
    },
  };
  contextBridge.exposeInMainWorld('listpilotFingerprint', Object.freeze(api));
}
