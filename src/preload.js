'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bliss', {
  win: act => ipcRenderer.send('win', act),
  onWinState: cb => ipcRenderer.on('win:state', (e, s) => cb(s)),
  store: { get: () => ipcRenderer.invoke('store:get'), set: (k, v) => ipcRenderer.invoke('store:set', k, v) },
  auth: {
    login: svc => ipcRenderer.invoke('auth:login', svc),
    logout: svc => ipcRenderer.invoke('auth:logout', svc),
    sync: svc => ipcRenderer.invoke('auth:sync', svc),
    pin: (id, on) => ipcRenderer.invoke('auth:pin', id, on)
  },
  setup: {
    status: () => ipcRenderer.invoke('setup:status'),
    install: () => ipcRenderer.invoke('setup:install'),
    onProgress: cb => ipcRenderer.on('setup:progress', (e, p) => cb(p))
  },
  search: (q, src) => ipcRenderer.invoke('search', q, src),
  related: t => ipcRenderer.invoke('related', t),
  resolve: t => ipcRenderer.invoke('resolve', t),
  lyrics: t => ipcRenderer.invoke('lyrics', t),
  lyricsSearch: q => ipcRenderer.invoke('lyrics:search', q),
  lyricsPick: (choice, t) => ipcRenderer.invoke('lyrics:pick', choice, t),
  trending: (force) => ipcRenderer.invoke('trending', !!force),
  importFiles: mode => ipcRenderer.invoke('files:import', mode),
  cache: {
    info: () => ipcRenderer.invoke('cache:info'),
    list: () => ipcRenderer.invoke('cache:list'),
    clear: () => ipcRenderer.invoke('cache:clear'),
    lookup: t => ipcRenderer.invoke('cache:lookup', t)
  },
  ytdlp: { update: () => ipcRenderer.invoke('ytdlp:update'), version: () => ipcRenderer.invoke('ytdlp:version') },
  openExternal: url => ipcRenderer.invoke('open:external', url),
  openFolder: dir => ipcRenderer.invoke('open:folder', dir)
});
