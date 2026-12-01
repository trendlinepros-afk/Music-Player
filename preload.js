'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const fn = (_e, data) => cb(data);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('api', {
  info: () => ipcRenderer.invoke('app:info'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  getLibrary: () => ipcRenderer.invoke('library:get'),
  chooseFolder: () => ipcRenderer.invoke('library:choose'),
  setLibraryPath: (p) => ipcRenderer.invoke('library:setPath', p),
  scan: () => ipcRenderer.invoke('library:scan'),
  setCategory: (artist, category) => ipcRenderer.invoke('library:setCategory', artist, category),
  cover: (p) => ipcRenderer.invoke('library:cover', p),
  reveal: (p) => ipcRenderer.invoke('library:reveal', p),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onScanProgress: on('scan-progress'),
  onUpdateStatus: on('update-status'),
  onMediaKey: on('media-key')
});
