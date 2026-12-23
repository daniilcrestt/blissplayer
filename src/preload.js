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
    lookup: t => ipcRenderer.invoke('cache:lookup', t),
    download: t => ipcRenderer.invoke('cache:download', t)
  },
  support: {
    donate: (amount, premium) => ipcRenderer.invoke('support:donate', amount, premium),
    status: () => ipcRenderer.invoke('support:status'),
    checkoutStart: (amount, premium) => ipcRenderer.invoke('support:checkout-start', amount, premium),
    verify: code => ipcRenderer.invoke('support:verify', code),
    activateLicense: key => ipcRenderer.invoke('support:activate-license', key),
    onActivated: cb => ipcRenderer.on('support:activated', (e, s) => cb(s))
  },
  lyricsAiCheck: (t, synced, dur) => ipcRenderer.invoke('lyrics:ai-check', t, synced, dur),
  lyricsReport: (t, kind, comment, synced, dur) => ipcRenderer.invoke('lyrics:report', t, kind, comment, synced, dur),
  moderation: {
    list: () => ipcRenderer.invoke('moderation:list'),
    decide: (id, decision) => ipcRenderer.invoke('moderation:decide', id, decision)
  },
  room: {
    create: () => ipcRenderer.invoke('room:create'),
    join: code => ipcRenderer.invoke('room:join', code),
    leave: () => ipcRenderer.invoke('room:leave'),
    state: () => ipcRenderer.invoke('room:state-get'),
    publish: s => ipcRenderer.invoke('room:publish', s),
    setServer: url => ipcRenderer.invoke('room:set-server', url),
    onState: cb => ipcRenderer.on('room:state', (e, s) => cb(s))
  },
  ytdlp: { update: () => ipcRenderer.invoke('ytdlp:update'), version: () => ipcRenderer.invoke('ytdlp:version') },
  updater: {
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    onEvent: cb => ipcRenderer.on('updater:event', (e, ev) => cb(ev))
  },
  openExternal: url => ipcRenderer.invoke('open:external', url),
  openFolder: dir => ipcRenderer.invoke('open:folder', dir)
});
