'use strict';
const { contextBridge, ipcRenderer } = require('electron');

if (location.href==='bliss://app/renderer/locked.html') {
  contextBridge.exposeInMainWorld('bliss',{
    close:()=>ipcRenderer.send('win','close'),
    unlock:pin=>ipcRenderer.invoke('auth:unlock',pin)
  });
} else if (location.href==='bliss://app/renderer/blocked.html') {
  contextBridge.exposeInMainWorld('bliss',{
    win:()=>ipcRenderer.send('win','close'),
    store:{get:()=>ipcRenderer.invoke('store:get')},
    access:{onChange:cb=>ipcRenderer.on('access:changed',()=>cb())}
  });
} else if (location.href==='bliss://app/renderer/index.html') contextBridge.exposeInMainWorld('bliss', {
  win: act => ipcRenderer.send('win', act),
  onWinState: cb => ipcRenderer.on('win:state', (e, s) => cb(s)),
  store: { get: () => ipcRenderer.invoke('store:get'), set: (k, v,id) => ipcRenderer.invoke('store:set', k, v,id) },
  auth: {
    login: svc => ipcRenderer.invoke('auth:login', svc),
    logout: svc => ipcRenderer.invoke('auth:logout', svc),
    logoutAll: ()=>ipcRenderer.invoke('auth:logout-all'),
    sync: svc => ipcRenderer.invoke('auth:sync', svc),
    switchProfile: (id, pin) => ipcRenderer.invoke('auth:switch-profile', id, pin),
    removeProfile: (id,pin) => ipcRenderer.invoke('auth:remove-profile', id,pin),
    setProfilePin: (pin,previous) => ipcRenderer.invoke('auth:set-profile-pin', pin,previous),
    pin: (id, on) => ipcRenderer.invoke('auth:pin', id, on)
  },
  setup: {
    status: () => ipcRenderer.invoke('setup:status'),
    install: () => ipcRenderer.invoke('setup:install'),
    finish: localOnly => ipcRenderer.invoke('setup:finish', localOnly),
    onProgress: cb => ipcRenderer.on('setup:progress', (e, p) => cb(p))
  },
  search: (q, src, scope) => ipcRenderer.invoke('search', q, src, scope),
  lookupLink: url => ipcRenderer.invoke('link:lookup', url),
  onLinkOffer: cb => ipcRenderer.on('link:offer', (e, v) => cb(v)),
  related: t => ipcRenderer.invoke('related', t),
  resolve: t => ipcRenderer.invoke('resolve', t),
  lyrics: t => ipcRenderer.invoke('lyrics', t),
  translate:lines=>ipcRenderer.invoke('lyrics:translate',lines),
  repairTiming:payload=>ipcRenderer.invoke('lyrics:repair',payload),
  pinLyrics: (id,lines) => ipcRenderer.invoke('lyrics:pin', id,lines),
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
    status: () => ipcRenderer.invoke('support:status'),
    payStart: (amount, plan) => ipcRenderer.invoke('support:pay-start', amount, plan),
    payCancel: () => ipcRenderer.invoke('support:pay-cancel'),
    onActivated: cb => ipcRenderer.on('support:activated', (e, s) => cb(s))
  },
  lyricsAiCheck: (t, synced, dur) => ipcRenderer.invoke('lyrics:ai-check', t, synced, dur),
  lyricsReport: (t, kind, comment, synced, dur) => ipcRenderer.invoke('lyrics:report', t, kind, comment, synced, dur),
  access: {
    manage: input=>ipcRenderer.invoke('access:manage',input),
    onChange: cb=>ipcRenderer.on('access:changed',()=>cb())
  },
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
  diag: { collect: () => ipcRenderer.invoke('diag:collect') },
  presence: { update: p => ipcRenderer.send('presence:update', p) },
  library: {
    sync:(mode,id)=>ipcRenderer.invoke('cloud:sync',mode,id),
    export: () => ipcRenderer.invoke('library:export'),
    import: () => ipcRenderer.invoke('library:import')
  },
  openExternal: url => ipcRenderer.invoke('open:external', url),
  openFolder: dir => ipcRenderer.invoke('open:folder', dir)
});
