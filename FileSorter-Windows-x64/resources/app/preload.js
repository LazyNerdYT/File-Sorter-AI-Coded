'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, payload) {
  const response = await ipcRenderer.invoke(channel, payload);
  if (!response || response.ok !== true) {
    throw new Error((response && response.error) || 'Something went wrong. Try again.');
  }
  return response.data;
}

contextBridge.exposeInMainWorld('fileSorter', Object.freeze({
  chooseFolder: () => invoke('folder:choose'),
  scanFolder: (payload) => invoke('sorter:scan', payload),
  moveFiles: (payload) => invoke('sorter:move', payload),
  undoLastMove: () => invoke('sorter:undo'),
  openFolder: (folderPath) => invoke('sorter:open-folder', { folderPath })
}));
