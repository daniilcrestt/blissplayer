'use strict';
const { app, BrowserWindow, ipcMain: electronIpc, protocol, dialog, shell, net, session, safeStorage, clipboard } = require('electron');
const boundary=require('./boundary');
const path = require('path');
const fs = require('fs');
const os = require('os');
const fsp = require('fs/promises');
const crypto = require('crypto');
const { Readable } = require('stream');
const { spawn } = require('child_process');
const { loopbackAuth, postForm } = require('./oauth');
const { resolveLyrics, searchGeniusCandidates, resolveLyricsByGenius, parseLrc, buildAutoSyncedFromPlain } = require('./lyrics');

const ROOT = path.join(__dirname, '..');
if (!app.isPackaged && require.main===module) {
  const isolated=path.join(app.getPath('appData'),'Nuk-Development');
  fs.mkdirSync(isolated,{recursive:true});
  app.setPath('userData',isolated);
  app.setPath('sessionData',isolated);
}
const setupMode = app.isPackaged && process.argv.includes('--bliss-setup');
const USER = app.getPath('userData');
const BIN_DIR = path.join(USER, 'bin');
const YTDLP = path.join(BIN_DIR, 'yt-dlp.exe');
// Windows treats "cache" and Chromium's "Cache" as the same directory.
const CACHE_DIR = path.join(USER, 'cache');
const { audioFiles } = require('./audio-cache');
const { coverResponse } = require('./cover');
const COVERS_DIR = path.join(USER, 'covers');
const STORE_FILE = path.join(USER, 'bliss-store.json');
const YTDLP_URL = 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.exe';
const YTDLP_SHA256='4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6';
let verifiedBinary='',installJob;
async function verified(file) {
  const stat=await fsp.stat(file);
  if (!stat.isFile() || stat.size>100*1024*1024) return false;
  const stamp=[stat.ino,stat.size,stat.ctimeMs,stat.mtimeMs].join(':');
  if (file===YTDLP && stamp===verifiedBinary) return true;
  const digest=crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
  if (digest.digest('hex')!==YTDLP_SHA256) return false;
  if (file===YTDLP) verifiedBinary=stamp;
  return true;
}

for (const d of [BIN_DIR, CACHE_DIR, COVERS_DIR]) fs.mkdirSync(d, { recursive: true });

protocol.registerSchemesAsPrivileged([
  { scheme: 'bliss', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

let win = null;

/* ------------------------------------------------------------------ store */
const DEFAULT_STORE = {
  installed: false,
  likes: [],
  history: [],
  playlists: [],
  localFiles: [],
  settings: { volume: 0.8, eq: { enabled: false, preset: 'flat', gains: Array(15).fill(0) }, sources: { yt: true, sc: true }, lyricsOpen: true, autoWave: true, ytWebview: true, pulseMode: 0, audioQuality: 'max', roomServerUrl: '', performance: 'auto', playbackRate: 1 },
  // Аккаунты: токены хранятся только здесь, рендерер их не видит (см. publicStore)
  account: { seen: false, via: '' },   // вход в приложение: 'discord' | 'guest'
  discord: null,                       // { access, refresh, expires, user }
  google: null,
  soundcloud: null,
  profiles: {},                          // быстрый свап аккаунтов: id -> сохранённый бандл сессий (пишется только из main)
  remote: {},                          // { yt: { playlists: [...] }, sc: { playlists: [...] } }
  pinned: [],                          // id закреплённых плейлистов
  trendingCache: null,                 // { ts, tracks } — «Для тебя» без повторных запросов
  support: { total: 0, donor: false, history: [] },   // донаты (пишется только из main)
  premium: { active: false, since: 0, accountId: '', hwid: '' }, // подписка, привязка к аккаунту+HWID
  downloads: [],                        // явные скачивания для офлайна (id треков)
  moderation: [],                       // очередь ИИ-проверенных жалоб на лирику/тайминги
  room: null                            // активная комната совместного прослушивания
};
const vault = require('./vault');
const store = structuredClone(DEFAULT_STORE);
store.room = null; // Room invitations are valid only while connected.
let saveTimer = null;
/* Кольцевой журнал для кнопки «Скопировать диагностику» (без токенов и содержимого store). */
const diagLog = [];
function dlog(msg) {
  diagLog.push({ ts: Date.now(), msg: String(msg).slice(0, 300) });
  if (diagLog.length > 120) diagLog.shift();
}
/* Store на диске зашифрован (safeStorage/DPAPI): токены сессий не лежат открытым текстом.
   Старые незашифрованные файлы читаются как есть и перешифруются при следующей записи. */
async function encryptSnapshot(json) {
  return await vault.seal(safeStorage,json);
}
async function loadStore() {
  let raw;
  try { raw=fs.readFileSync(STORE_FILE,'utf8'); }
  catch (e) { if (e.code==='ENOENT') return; throw e; }
  const data=JSON.parse(await vault.open(safeStorage,raw));
  if (!data || Array.isArray(data) || typeof data!=='object' || Object.hasOwn(data,'__proto__') ||
      ['localFiles','likes','history','playlists'].some(k=>Object.hasOwn(data,k)&&!Array.isArray(data[k]))) throw Error('Invalid store');
  Object.assign(store,data,{room:null});
  if (!raw.startsWith(vault.prefix)) await flushStore();
}
async function flushStore() {
  const encrypted=await encryptSnapshot(snapshotStore());
  const tmp=STORE_FILE+'.'+process.pid+'.flush.tmp';
  fs.writeFileSync(tmp,encrypted,{mode:0o600,flush:true});
  fs.renameSync(tmp,STORE_FILE);
  clearTimeout(saveTimer);
  savedRevision=++storeRevision;
}
// Serialize debounced snapshots. On exit a pending write may still be in flight.
let storeRevision = 0, savedRevision = 0;
let storeWrites = Promise.resolve();
function snapshotStore() {
  return JSON.stringify({...store, room:null});
}
function saveStore() {
  const revision = ++storeRevision;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    storeWrites = storeWrites.then(async () => {
      if (revision !== storeRevision) return;
      const temp = STORE_FILE + '.' + process.pid + '.tmp';
      await fsp.writeFile(temp, await encryptSnapshot(snapshotStore()));
      if (revision === storeRevision) {
        fs.renameSync(temp, STORE_FILE);
        savedRevision = revision;
      }
    }).catch(error => { console.warn('Store write failed', error.code); dlog('store write failed: ' + error.code); });
  }, 300);
}
app.on('will-quit', async (event) => {
  if (savedRevision === storeRevision) return;
  clearTimeout(saveTimer);
  ++storeRevision;
  const temp = STORE_FILE + '.' + process.pid + '.exit.tmp';
  event.preventDefault();
  try {
    fs.writeFileSync(temp, await encryptSnapshot(snapshotStore()));
    fs.renameSync(temp, STORE_FILE);
    savedRevision = storeRevision;
  } catch (error) { console.warn('Store flush failed', error.code); }
  app.quit();
});

/* ----------------------------------------------------------- yt-dlp utils */
function findNodeBinary() {
  const candidates = [
    'C:\\Program Files\\nodejs\\node.exe',
    'C:\\Program Files (x86)\\nodejs\\node.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'node', 'node.exe')
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return 'node';
}

/* yt-dlp с node-js-challenge жрёт CPU: пачка одновременных запусков добивает
   друг друга (30с в одиночку превращаются в 60–75с и таймаут). Держим
   не больше двух процессов, остальные ждут слот. */
const YTDLP_SLOTS = 2;
let ytdlpActive = 0;
const ytdlpQueue = [];
function acquireYtdlpSlot(priority) {
  if (ytdlpActive < YTDLP_SLOTS) { ytdlpActive++; return Promise.resolve(); }
  return new Promise(res => priority ? ytdlpQueue.unshift(res) : ytdlpQueue.push(res));
}
function releaseYtdlpSlot() {
  const next = ytdlpQueue.shift();
  if (next) next();            // слот переходит следующему, счётчик не трогаем
  else ytdlpActive--;
}

const YTDLP_DEBUG = !app.isPackaged && !!process.env.BLISS_DEBUG_YTDLP;
function ytdlpDbg(msg) {
  if (!YTDLP_DEBUG) return;
  try { fs.appendFileSync(path.join(os.tmpdir(), 'bliss_ytdlp_debug.log'), `[${new Date().toISOString()}] ${msg}\n`); } catch {}
}

async function runYtdlp(args, { timeout = 120000, signal, priority=false } = {}) {
  if (!fs.existsSync(YTDLP)) return Promise.reject(new Error('yt-dlp не установлен'));
  if (ytdlpQueue.length>=32) throw Error('Слишком много запросов');
  if (!await verified(YTDLP)) await installYtdlp(()=>{});
  return acquireYtdlpSlot(priority).then(() => new Promise((resolve, reject) => {
    if(signal?.aborted){releaseYtdlpSlot();return reject(signal.reason);}
    const nodeBin = findNodeBinary();
    // Callers terminate options with "--". Everything after it is treated as a URL.
    const fullArgs = ['--ignore-config','--no-plugin-dirs', '--js-runtimes', `node:${nodeBin}`, '--no-warnings', '--encoding', 'utf-8', ...args];
    const t0 = Date.now();
    ytdlpDbg('SPAWN argv0=' + args[0] + ' timeout=' + timeout);
    const p = spawn(YTDLP, fullArgs, { windowsHide: true });
    let out = '', err = '', settled = false;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort',abort);
      clearTimeout(t);
      releaseYtdlpSlot();
      fn(val);
    };
    const abort=()=>{p.kill();done(reject,signal.reason);};
    signal?.addEventListener('abort',abort,{once:true});
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    const t = setTimeout(() => {
      // Процесс часто успел выдать результат целиком — не выбрасываем его
      if (out.trim()) {
        ytdlpDbg(`TIMEOUT_SALVAGE after ${Date.now() - t0}ms outLen=${out.length}`);
        try { p.kill(); } catch {}
        done(resolve, out);
      } else {
        ytdlpDbg(`TIMEOUT after ${Date.now() - t0}ms`);
        try { p.kill(); } catch {}
        done(reject, new Error('timeout'));
      }
    }, timeout);
    p.on('error', e => { ytdlpDbg('SPAWN_ERR ' + e.message); done(reject, e); });
    p.on('close', code => {
      ytdlpDbg(`CLOSE code=${code} ms=${Date.now() - t0} outLen=${out.length} err=${err.trim().slice(-300)}`);
      if (code === 0) done(resolve, out);
      else if (out.trim()) done(resolve, out); // не ноль, но данные есть — валидация на вызывающей стороне
      else done(reject, new Error('yt-dlp error ' + code));
    });
  }));
}

const JUNK = /\s*[\(\[](official|офиц|lyric|текст|audio|video|клип|music video|mood video|visuali[sz]er|hd|hq|4k|премьера|prod\.?[^)\]]*)[^)\]]*[\)\]]/gi;
function cleanTitle(s) { return (s || '').replace(JUNK, '').replace(/\s{2,}/g, ' ').trim(); }

/* ---------------------------------------------------- «та же песня» ключ
   «Розовое вино (Slowed + Reverb)», «Розовое Вино(pink wine) ( Slowed )»,
   «Розовое вино ft. Элджей», «Элджей, Feduk - Розовое Вино» — это ОДНА песня
   в разных обработках. Складывать их в подборку нельзя: история из одного
   прослушивания размножается в десяток строк. */
const VERSION_RE = /(?<![\p{L}\p{N}])(slowed|nightcore|sped|speed|up|bassboosted|bassboost|bass|boosted|boost|instrumental|remix|remixed|remaster|remastered|reverb|radio|edit|version|extended|club|mix|mixes|live|cover|covers|acoustic|piano|karaoke|snippet|snippets|loop|original|official|audio|video|lyrics|full|album|hd|hq|8d|tiktok|фит|куплет|припев|минус|минусовка|караоке|кавер|ремикс|инструментал|замедленный|замедленная|ускоренный|ускоренная|расширенный|официальный|аудио|видео|текст|версия|концертный|нарезка|для\s+телефона)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?:20\d\d|\d+(?:[.,]\d+)?x|4k)(?![\p{L}\p{N}])/giu;
const FEAT_RE = /(?<![\p{L}\p{N}])(ft|feat|featuring|vs|prod|produced|by)(?![\p{L}\p{N}])/giu;
const MEDIA_EXT_RE = /\.(mp3|m4a|flac|wav|ogg|opus|webm|aac)\b/gi;

function songKey(title, artists = []) {
  let s = String(title || '').toLowerCase();
  if (!s) return '';
  s = s.replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' '); // в скобках почти всегда версия/ремикс/тег
  s = s.replace(MEDIA_EXT_RE, ' ');
  for (const a of artists) {                               // вырезаем известных исполнителей
    const n = String(a || '').trim().toLowerCase();
    if (n.length >= 3) s = s.split(n).join(' ');
  }
  const clean = v => v.replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const full = clean(s.replace(FEAT_RE, ' ').replace(VERSION_RE, ' '));
  if (full) return full;            // «Элджей & Feduk - Розовое Вино (Slowed)» → «розовое вино»
  const noVer = clean(s);           // если вырезали всё подряд («Снег - speed up») — берём исходник
  if (noVer) return noVer;
  return clean(String(title || '')); // в названии не осталось букв/цифр — ключа нет
}

function keyTokens(key) { return key ? key.split(' ').filter(w => w.length > 1) : []; }

function pickThumb(thumbs, prefer) {
  if (!thumbs || !thumbs.length) return '';
  if (prefer) { const t = thumbs.find(x => x.id === prefer); if (t) return t.url; }
  const sq = thumbs.filter(t => t.width && t.width <= 520).sort((a, b) => b.width - a.width)[0];
  return (sq || thumbs[thumbs.length - 1]).url;
}

function mapYt(e) {
  if (typeof e?.id !== 'string' || !/^[\w-]{11}$/.test(e.id)) return null;
  let title = cleanTitle(e.title), artist = (e.channel || e.uploader || '').replace(/ - Topic$/, '');
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) { artist = m[1].trim(); title = m[2].trim(); }

  // Фоллбэк: если в названии нет явного «Артист - Название», а канал — это просто название песни,
  // пробуем вычленить артиста из структуры YouTube Music или做一次 поиск по MusicBrainz/iTunes.
  // Пока что оставим artist как есть, но почистим «Topic» и доверяем parsed-title.

  if (e.duration && e.duration > 900) return null; // скорее всего не трек, а сборник
  const thumbs = Array.isArray(e.thumbnails) ? e.thumbnails.filter(t => t?.url) : [];
  const thumbUrl = thumbs.find(t => /maxresdefault/.test(t.url))?.url
    || thumbs.find(t => /hqdefault/.test(t.url))?.url
    || pickThumb(thumbs) || e.thumbnail;
  return {
    id: 'yt:' + e.id, source: 'yt', title, artist,
    duration: e.duration || 0,
    cover: thumbUrl || `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg`,
    url: `https://www.youtube.com/watch?v=${e.id}`
  };
}
function mapSc(e) {
  if (!e || !e.id) return null;
  const url = e.webpage_url || e.url;
  if (!url || !/soundcloud\.com\/[^/]+\/[^/]+/.test(url)) return null;
  return {
    id: 'sc:' + e.id, source: 'sc',
    title: cleanTitle(e.title), artist: e.uploader || (e.artists && e.artists[0]) || 'SoundCloud',
    duration: Math.round(e.duration || 0),
    cover: pickThumb(e.thumbnails, 't300x300'),
    url
  };
}

async function flat(target, limit, signal) {
  const out = await runYtdlp(['--flat-playlist', '-J', '--playlist-end', String(limit), '--', target],{signal});
  return JSON.parse(out).entries || [];
}

/* ------------------------------------- SoundCloud: быстрый поиск без yt-dlp
   Поиск через yt-dlp стоит ~30с (добыча client_id + запросы), а SoundCloud
   отдаёт те же данные через публичный api-v2 за 1–2с. client_id публичный
   (лежит в JS-бандлах сайта) и кэшируется в памяти. */
const SC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
let scClientId = null;
let scClientIdAt = 0;

let scDiscovery;
function scApiClientId(){
  return scDiscovery ??= discoverClient().finally(()=>{scDiscovery=null;});
}
async function discoverClient() {
  if (scClientId && Date.now() - scClientIdAt < 15 * 60 * 1000) return scClientId;
  const html = await fetch('https://soundcloud.com/', {
    headers: { 'user-agent': SC_UA, 'accept-language': 'en-US,en;q=0.9' }
  }).then(r => r.text());
  let cid = (html.match(/client_id["']?\s*[:=]\s*["']([0-9a-zA-Z]{16,64})["']/) || [])[1] || null;
  if (!cid) {
    const scripts = [...html.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(m => m[1]);
    for (const url of scripts) {
      const js = await fetch(url, { headers: { 'user-agent': SC_UA } }).then(r => r.text()).catch(() => '');
      cid = (js.match(/client_id["']?\s*[:=]\s*["']([0-9a-zA-Z]{16,64})["']/) || [])[1] || null;
      if (cid) break;
    }
  }
  if (cid) { scClientId = cid; scClientIdAt = Date.now(); }
  return cid;
}

function scMapApi(t) {
  if (!t || !t.id || !t.permalink_url) return null;
  if (!/soundcloud\.com\/[^/]+\/[^/]+/.test(t.permalink_url)) return null;
  return {
    id: 'sc:' + t.id, source: 'sc',
    title: cleanTitle(t.title),
    artist: (t.user && (t.user.username || t.user.uri)) || 'SoundCloud',
    duration: Math.round((t.duration || 0) / 1000),
    cover: (t.artwork_url || t.user?.avatar_url || '').replace('-large', '-t300x300'),
    url: t.permalink_url
  };
}

async function scApiGet(pathname, params, signal) {
  const cid = await scApiClientId();
  if (!cid) throw new Error('SoundCloud: нет client_id');
  const u = new URL('https://api-v2.soundcloud.com' + pathname);
  u.searchParams.set('client_id', cid);
  u.searchParams.set('app_version', '1766000000');
  u.searchParams.set('app_locale', 'en');
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, String(v));
  const res = await fetch(u, { signal, headers: { 'user-agent': SC_UA, accept: 'application/json' } });
  if (!res.ok) throw new Error('SoundCloud API ' + res.status);
  return res.json();
}

async function scSearchApi(query, limit, signal) {
  const j = await scApiGet('/search/tracks', { q: query, limit },signal);
  return (j.collection || []).map(scMapApi).filter(Boolean);
}

async function scRelatedApi(track) {
  const vid = String(track.id).replace(/^sc:/, '');
  const j = await scApiGet(`/tracks/${vid}/related`, { limit: 25 });
  const arr = Array.isArray(j) ? j : (j.collection || []);
  return arr.map(scMapApi).filter(Boolean).filter(t => t.id !== track.id);
}

const searchCache=new Map(), searching=new Map();
async function search(query,source='all',limit=20,signal,scope='background'){
  query=String(query).trim();
  if(!query) return [];
  if(source==='all'){
    const [yt,sc]=await Promise.all(['yt','sc'].map(s=>search(query,s,limit).catch(()=>[])));
    return Array.from({length:Math.max(yt.length,sc.length)},(_,i)=>[yt[i],sc[i]]).flat().filter(Boolean);
  }
  const key=JSON.stringify([source,limit,query.toLowerCase()]);
  const hit=searchCache.get(key);
  if(hit && Date.now()-hit.at<30000) return hit.items;
  const pendingKey=scope+key;
  if(searching.has(pendingKey) && !searching.get(pendingKey).signal?.aborted) return searching.get(pendingKey).job;
  const job=(async()=>{
    const raw=source==='yt'? (await flat(`ytsearch${limit}:${query}`,limit,signal)).map(mapYt)
      : await scSearchApi(query,limit,signal).catch(async()=>{
          signal?.throwIfAborted();
          return (await flat(`scsearch${limit}:${query}`,limit,signal)).map(mapSc);
        });
    const items=raw.filter(Boolean);
    const preview=t=>Number(t.duration>0 && t.duration<=31);
    if(source==='sc') items.sort((a,b)=>preview(a)-preview(b));
    if(items.length){
      searchCache.delete(key);
      searchCache.set(key,{at:Date.now(),items});
      if(searchCache.size>80) searchCache.delete(searchCache.keys().next().value);
    }
    return items;
  })();
  searching.set(pendingKey,{job,signal});
  try{return await job;}finally{if(searching.get(pendingKey)?.job===job) searching.delete(pendingKey);}
}

async function related(track) {
  try {
    if (track.source === 'sc') {
      try { return await scRelatedApi(track); } catch { /* fallback ниже */ }
      return (await flat(track.url.replace(/\/$/, '') + '/recommended', 25)).map(mapSc).filter(Boolean);
    }
    if (track.source === 'yt') {
      const vid = track.id.slice(3);
      return (await flat(`https://www.youtube.com/watch?v=${vid}&list=RD${vid}`, 25)).map(mapYt).filter(Boolean).filter(t => t.id !== track.id);
    }
  } catch (e) { /* fallthrough */ }
  return search(track.artist || track.title, 'sc', 15);
}

/* --------------------------------------------------------------- caching */
const pending = new Map();
function cachedFile(track) {
  const prefix = track.id.replace(':', '_') + '.';
  const f = audioFiles(CACHE_DIR).find(n => n.startsWith(prefix));
  return f ? path.join(CACHE_DIR, f) : null;
}
function mediaUrl(file) { return 'bliss://app/media?p=' + encodeURIComponent(file); }

const streams=new Map();
const resolveCache=new Map(), resolveInflight=new Map();
const RESOLVE_TTL=10*60*1000;
function publicStream(hls,url){
  if(hls) return {src:url,hls:true};
  const id=crypto.randomUUID();
  streams.set(id,url);
  while(streams.size>32) streams.delete(streams.keys().next().value);
  return {src:'bliss://app/stream/'+id};
}
function cachedResolve(key){
  const hit=resolveCache.get(key);
  if(!hit) return null;
  if(Date.now()-hit.at>RESOLVE_TTL){resolveCache.delete(key);return null;}
  return hit.hls?{src:hit.url,hls:true}:publicStream(false,hit.url);
}
/* Быстрый запуск SoundCloud без yt-dlp: api-v2 отдаёт transcoding-ссылки за
   ~0,3с против ~4с у yt-dlp. При любой осечке вызывающий код уходит в yt-dlp. */
async function scFastResolve(track,wantHi){
  const vid=String(track.id||'').replace(/^sc:/,'');
  if(!/^\d{1,20}$/.test(vid)) return null;
  const j=await scApiGet(`/tracks/${vid}`,{},AbortSignal.timeout(8000));
  const all=(j.media?.transcodings||[]).filter(t=>t?.url&&t.preset!=='abr_sq'&&t.format?.protocol);
  if(!all.length) return null;
  const score=t=>{
    let s=t.format.protocol==='progressive'?5:0;
    const p=t.preset||'';
    if(p==='aac_96k') s+=wantHi?70:100;
    else if(p==='aac_160k'||p==='aac_256k') s+=wantHi?100:55;
    else if(/^mp3/.test(p)) s+=80;
    else if(/^opus/.test(p)) s+=wantHi?90:65;
    else s+=40;
    return s;
  };
  all.sort((a,b)=>score(b)-score(a));
  const t=all[0];
  const cid=await scApiClientId();
  const u=new URL(t.url);
  if(cid&&!u.searchParams.has('client_id')) u.searchParams.set('client_id',cid);
  const res=await fetch(u,{redirect:'manual',signal:AbortSignal.timeout(8000),headers:{'user-agent':SC_UA,accept:'application/json'}});
  let direct=res.headers.get('location');
  if(!direct){
    if(!res.ok) return null;
    const data=await res.json().catch(()=>null);
    direct=data?.url;
  }
  if(!direct) return null;
  const url=new URL(direct);
  if(url.protocol!=='https:'||url.port||url.username||url.password||
    !/(^|\.)sndcdn\.com$|^playback\.media-streaming\.soundcloud\.cloud$/.test(url.hostname)) return null;
  return {hls:t.format.protocol==='hls',url:url.href};
}
async function lookupLink(raw){
  const info=boundary.linkInfo(raw);
  if(!info) return null;
  if(info.source==='yt'){
    try{
      const raw=await runYtdlp(['--flat-playlist','-J','--playlist-end','1','--',info.url]);
      const parsed=JSON.parse(raw);
      const t=mapYt(parsed.entries?.[0]||parsed);
      if(t) return t;
    }catch{}
    return {id:info.id,source:'yt',title:'YouTube',artist:'',duration:0,
      cover:`https://i.ytimg.com/vi/${info.id.slice(3)}/hqdefault.jpg`,url:info.url};
  }
  try{
    const j=await scApiGet('/resolve',{url:info.url},AbortSignal.timeout(10000));
    const t=scMapApi(j)||scTrack(j);
    if(t) return t;
  }catch{}
  try{
    const rows=await flat(info.url,1);
    const e=rows[0];
    if(e) return scTrack({...e,permalink_url:e.webpage_url||e.url,
      user:e.user||{username:e.channel||e.uploader||''},duration:(e.duration||0)*1000});
  }catch{}
  return null;
}
async function resolveTrack(track,download=false) {
  access.guard();
  if (track.source === 'local') {
    if (!track.path || !fs.existsSync(track.path)) throw new Error('Файл не найден. Проверьте путь или импортируйте трек заново.');
    return { src: mediaUrl(track.path) };
  }
  const hit = store.downloads.includes(track.id) && cachedFile(track);
  if (hit) return { src: mediaUrl(hit), cached: true };
  if (download && pending.has(track.id)) return pending.get(track.id);
  // Качество: Free ограничено 128 кбит/с, Premium — до максимума источника (или выбор юзера)
  const FMT_MAX = 'bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio[acodec=opus]/bestaudio/best';
  const FMT_256 = 'bestaudio[ext=m4a][abr<=256]/bestaudio[abr<=256]/bestaudio[ext=mp3]/bestaudio';
  const FMT_128 = 'bestaudio[ext=m4a][abr<=128]/bestaudio[abr<=128]/bestaudio[ext=mp3]/bestaudio';
  const qpref = store.settings?.audioQuality;
  const fmt = !isPremiumActive() ? FMT_128 : qpref === '128' ? FMT_128 : qpref === '256' ? FMT_256 : FMT_MAX;
  const target = /^yt:[\w-]{11}$/.test(track.id)
    ? 'https://www.youtube.com/watch?v=' + track.id.slice(3) : track.url;
  if(!download){
    const sc=track.source==='sc';
    const key=[track.id,track.url||'',fmt].join('|');
    const hit=cachedResolve(key);
    if(hit) return hit;
    if(resolveInflight.has(key)) return resolveInflight.get(key);
    const job=(async()=>{
      if(sc){
        let fast=null;
        try { fast=await scFastResolve(track,isPremiumActive()&&qpref!=='128'); } catch { fast=null; }
        if(fast){
          resolveCache.set(key,{at:Date.now(),hls:fast.hls,url:fast.url});
          return publicStream(fast.hls,fast.url);
        }
      }
      const formats=fmt.split('/');
      const choices=formats.map(f=>f+'[protocol=https]');
      if(sc) choices.push(...formats.map(f=>f+'[protocol^=m3u8]'));
      const output=sc?['--print','%(protocol)s %(url)s']:['--get-url'];
      const raw=await runYtdlp(['--no-playlist','-f',choices.join('/'),...output,'--',target],{timeout:25000,priority:true});
      const [protocol,direct]=sc?raw.trim().split(/\s+/):['https',raw.trim()];
      const url=new URL(direct);
      const hosts=sc?/(^|\.)sndcdn\.com$|^playback\.media-streaming\.soundcloud\.cloud$/:/(^|\.)googlevideo\.com$/;
      if(url.protocol!=='https:' || url.port || url.username || url.password || !hosts.test(url.hostname))
        throw Error('Недоступный источник аудио');
      const hls=sc&&['m3u8_native','m3u8'].includes(protocol);
      if(!hls&&protocol!=='https') throw Error('Неизвестный формат потока');
      resolveCache.set(key,{at:Date.now(),hls,url:url.href});
      return publicStream(hls,url.href);
    })();
    resolveInflight.set(key,job);
    try { return await job; } finally { resolveInflight.delete(key); }
  }
  const job = (async () => {
    const tpl = path.join(CACHE_DIR, track.id.replace(':', '_') + '.%(ext)s');
    const out = await runYtdlp(['-f', fmt,
      '-o', tpl, '--part', '--no-playlist', '--no-mtime', '--print', 'after_move:filepath', '--', target], { timeout: 180000 });
    const file = out.trim().split(/\r?\n/).pop();
    if (!file || !fs.existsSync(file)) throw new Error('Не удалось загрузить трек');
    return { src: mediaUrl(file) };
  })();
  pending.set(track.id, job);
  try { return await job; } finally { pending.delete(track.id); }
}

/* ------------------------------------------- support / premium / rooms */
const FREE_DOWNLOAD_LIMIT = 10;
const PROTECTED_STORE_KEYS = new Set(['cloudState','librarySlots','accessRecord','premium', 'support', 'downloads', 'moderation', 'room',
  'discord', 'google', 'soundcloud', 'profiles', 'role', 'accounts', '__proto__', 'constructor', 'prototype']);

let _hwid = null;
function computeHwid() {
  if (_hwid) return _hwid;
  const macs = Object.values(os.networkInterfaces()).flat()
    .filter(i => i && !i.internal && i.mac && i.mac !== '00:00:00:00:00:00')
    .map(i => i.mac).sort();
  const raw = [os.hostname(), os.platform(), os.arch(), (os.cpus()[0]?.model || '').trim(), String(os.totalmem()), macs[0] || ''].join('|');
  _hwid = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
  return _hwid;
}

function currentAccountId() {
  const d = store.discord?.user, g = store.google?.user, sc = store.soundcloud?.user;
  if (d?.id) return 'discord:' + d.id;
  if (g?.sub || g?.id || g?.email) return 'google:' + (g.sub || g.id || g.email);
  if (sc?.id) return 'soundcloud:' + sc.id;
  return 'guest:' + computeHwid(); // без аккаунта подписка привязана только к HWID
}

const subscription = require('./premium');
const receipts=require('./receipt');
const {premiumKey}=require('./trust.json');
function isPremiumActive() {
  return currentRole()==='admin' || premiumStatus().active;
}

function premiumStatus() {
  const p = (store.premium?.receipt ? receipts.verify(store.premium.receipt,premiumKey,currentAccountId(),computeHwid()) : store.premium) || { active: false, since: 0, accountId: '', hwid: '' };
  return { ...accessPolicy.effectivePremium({active:subscription.active(p,currentAccountId(),computeHwid()), expiresAt:p.expiresAt,plan:p.plan,since:p.since||0},access.row()), accountId: p.accountId || '', boundToCurrent: !!p.accountId && p.accountId === currentAccountId(), hwidMatch: p.hwid === computeHwid() };
}

function supportStatus() {
  const s = store.support || { total: 0, donor: false, history: [] };
  return { total: s.total || 0, donor: donorStatus(), history: (s.history || []).slice(-10), premium: premiumStatus(), hwid: computeHwid(), accountId: currentAccountId() };
}

const { transact } = require('./crypto-pay');
function paymentConfig() {
  const gateway = require('./payment-endpoint.json').url;
  if (gateway) return {gateway};
  return app.isPackaged ? {} : {token:cfg('BLISS_CRYPTOBOT_TOKEN')};
}

function grantSupport(amount, plan, via,proof) {
  if (plan !== 'donation') {
    if (proof) {
      const signed=receipts.verify(proof,premiumKey,currentAccountId(),computeHwid());
      if (!signed || signed.via!==via || signed.plan!==plan) throw Error('Некорректная квитанция');
      store.premium=signed;
      rememberProfile();
      flushStore();
      return true;
    }
    const current=premiumStatus();
    const previous=current.active ? {...current,accountId:currentAccountId(),hwid:computeHwid()} : null;
    store.premium = subscription.extend(previous,plan,currentAccountId(),computeHwid(),via);
    saveStore();
    return true;
  }
  const amt = Math.round((Number(amount) || 0) * 100) / 100;
  store.support = store.support || { total: 0, donor: false, history: [] };
  store.support.total = Math.round(((store.support.total || 0) + amt) * 100) / 100;
  store.support.donor = store.support.total >= 5;
  (store.support.history = store.support.history || []).push({ amount: amt, at: Date.now(), ref: via || 'payment', premium: false });
  store.support.history = store.support.history.slice(-50);
  saveStore();
  return false;
}

/* Оплата: инвойс CryptoBot открывается в Telegram, main опрашивает статус.
   Premium выдаётся только когда API вернёт paid по нашему invoice_id. */
let paymentSession = null, paymentGeneration = 0;

function stopPaymentPolling() {
  paymentGeneration++;
  if (!paymentSession) return;
  try { clearInterval(paymentSession.pollTimer); } catch {}
  try { clearTimeout(paymentSession.timeoutTimer); } catch {}
  paymentSession = null;
}

function stopPaymentServer() { stopPaymentPolling(); }

async function pollPaymentOrder() {
  if (!paymentSession) return;
  const session = paymentSession;
  if (session.checking) return;
  session.checking = true;
  let found;
  try {
    found = await transact({code:session.code,amount:session.amount,plan:session.plan,id:session.invoiceId,...session.proof},paymentConfig());
  } catch { return; }
  finally { session.checking = false; }
  if (paymentSession !== session || currentAccountId() !== session.account) return;
  if (found.paid) {
    if (session.proof && !found.receipt) return;
    let granted;
    try { granted = grantSupport(session.amount, session.plan, 'cryptobot-' + found.id,found.receipt); }
    catch { return; }
    stopPaymentPolling();
    if (win && !win.isDestroyed()) win.webContents.send('support:activated', { ok: true, premium: granted });
  }
}

async function startPaymentFlow(amount, plan) {
  access.guard();
  const donation = plan === 'donation';
  if (!donation && !Object.hasOwn(subscription.plans,plan))
    return {ok:false,error:'Выбери тариф Premium'};
  if (!donation && isPremiumActive() && premiumStatus().expiresAt === undefined)
    return {ok:false,error:'Бессрочный Premium уже активен'};
  const amt = donation ? Number(amount) : subscription.plans[plan].price;
  if (donation && (amt > 10000 || amt !== Number(amt.toFixed(2))))
    return {ok:false,error:'Проверь сумму в USDT'};
  if (!Number.isFinite(amt) || amt <= 0) return {ok:false,error:'Проверь сумму в USDT'};
  const config = paymentConfig();
  if (!config.gateway && !config.token) return {ok:false,error:'CryptoBot временно недоступен в этой сборке'};
  stopPaymentPolling();
  const code = crypto.randomBytes(16).toString('hex');
  const generation = paymentGeneration;
  const account = currentAccountId();
  if (!donation && typeof app!=='undefined' && app.isPackaged && !premiumKey)
    return {ok:false,error:'Проверка квитанций не настроена'};
  const proof=!donation && typeof premiumKey!=='undefined' && premiumKey ?
    {subject:receipts.subject(account,computeHwid()),previous:premiumStatus().active?store.premium?.receipt:undefined}:null;
  if (proof && premiumStatus().active && !proof.previous)
    return {ok:false,error:'Дождитесь окончания действующей подписки перед переходом на подписанные квитанции'};
  const invoice = await transact({code,amount:amt,plan,...proof},config).catch(() => null);
  if (generation !== paymentGeneration || account !== currentAccountId())
    return {ok:false,error:'Платёж отменён'};
  if (!invoice?.url) {
    return { ok: false, error: 'CryptoBot не создал счёт оплаты' };
  }
  paymentSession = { code, amount: amt, plan, proof, invoiceId: invoice.id, account, checking:false, pollTimer: null, timeoutTimer: null };
  paymentSession.pollTimer = setInterval(() => { pollPaymentOrder().catch(() => {}); }, 2500);
  paymentSession.timeoutTimer = setTimeout(() => {
    stopPaymentPolling();
    if (win && !win.isDestroyed()) win.webContents.send('support:activated', { ok: false, error: 'Время ожидания оплаты истекло (10 минут)' });
  }, 10 * 60 * 1000);
  return { ok: true, url: invoice.url };
}

/* ИИ-проверка лирики/таймингов: облачная модель (OpenAI-совместимый chat API Groq) с откатом на эвристики.
   Раньше тут был локальный LM Studio на 127.0.0.1:8888 — у пользователей такого сервера нет,
   и проверка всегда падала в heuristic. Модель 'whisper' на chat/completions не работает
   (404 model_not_found: это STT-модель, а не чат), актуальные chat-модели — GET /v1/models.
   BLISS_LOCAL_AI_URL / BLISS_LOCAL_AI_MODEL позволяют переопределить адрес и модели без пересборки. */
const {SYSTEM, MODELS, SERVICES_URL, REDIRECT, AUTH_PORT, TOKEN_URL} = require('./service-contract');
const serviceFile = path.join(__dirname,'services.json');
const releaseServices = !app.isPackaged ? null : fs.existsSync(serviceFile)
  ? JSON.parse(fs.readFileSync(serviceFile,'utf8')) : {clients:{},lyrics:false};
const LOCAL_AI_URL = releaseServices ? SERVICES_URL+'/lyrics' :
  (process.env.BLISS_LOCAL_AI_URL || 'https://api.groq.com/openai/v1/chat/completions').trim();
const LOCAL_AI_MODELS = !releaseServices && process.env.BLISS_LOCAL_AI_MODEL ?
  process.env.BLISS_LOCAL_AI_MODEL.split(',').map(s=>s.trim()).filter(Boolean) : MODELS;
const LOCAL_AI_TIMEOUT_MS = 60000;

function parseJsonLoose(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/<think>[\s\S]*?<\/think>/g, '');
  try { return JSON.parse(cleaned); } catch {}
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

async function aiCheckViaLocalModel(track, synced, durationSec) {
  const lines = Array.isArray(synced) ? synced : [];
  if (!lines.length) return null;
  if (!LOCAL_AI_MODELS.length) throw new Error('не задана модель ИИ (BLISS_LOCAL_AI_MODEL)');
  const dur = Number(durationSec) || 0;
  const listing = lines.map((l, i) => `${i + 1}. [${(Number(l?.t) || 0).toFixed(2)}s] ${String(l?.text || '')}`).join('\n');
  const system = SYSTEM;
  const user = `Трек: ${track?.artist || 'неизвестен'} — ${track?.title || 'неизвестен'}\nДлительность трека: ${dur ? dur.toFixed(1) + 's' : 'неизвестна'}\nСтроки (номер, тайминг, текст):\n${listing}`;
  const isGroq = !!releaseServices || new URL(LOCAL_AI_URL).origin === 'https://api.groq.com';
  const aiKey = releaseServices ? null : cfg('BLISS_LOCAL_AI_KEY');
  if (isGroq && !(releaseServices?.lyrics || aiKey)) throw Error('ИИ-сервис не настроен');
  let lastError = 'ИИ-сервер недоступен';
  for (const model of LOCAL_AI_MODELS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), LOCAL_AI_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(LOCAL_AI_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(aiKey ? {Authorization: 'Bearer '+aiKey} : {}) },
        redirect: 'error',
        body: JSON.stringify(releaseServices ? {model,user} : {
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user }
          ],
          temperature: 0.2,
          // gpt-oss — reasoning-модель: при max_tokens 700 рассуждения съедали весь бюджет,
          // content приходил оборванным (finish_reason=length) и JSON не парсился.
          max_tokens: 2048,
          ...(isGroq ? { response_format: { type: 'json_object' } } : {})
        }),
        signal: ctrl.signal
      });
    } catch (e) {
      clearTimeout(timer);
      lastError = e?.name === 'AbortError' ? `${model}: тайм-аут ИИ-сервера` : `${model}: ${e?.message || e}`;
      console.warn('[ai-check]', lastError);
      if (e?.name === 'AbortError') break; // следующая модель тем же путём вряд ли уложится в тайм-аут
      continue;
    }
    clearTimeout(timer);
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      let apiMsg = body;
      try { apiMsg = JSON.parse(body)?.error?.message || body; } catch {}
      lastError = `${model}: HTTP ${res.status} ${String(apiMsg).trim().slice(0, 200)}`;
      console.warn('[ai-check]', lastError);
      continue;
    }
    const data = await res.json().catch(() => null);
    const content = data?.choices?.[0]?.message?.content || '';
    const parsed = parseJsonLoose(content);
    if (!parsed || typeof parsed.score !== 'number' || !Number.isFinite(parsed.score)) {
      lastError = `${model}: модель вернула ответ без JSON (finish=${data?.choices?.[0]?.finish_reason || '?'})`;
      console.warn('[ai-check]', lastError);
      continue;
    }
    const score = Math.max(0, Math.min(100, Math.round(parsed.score)));
    const verdict = ['ok', 'warn', 'fail'].includes(parsed.verdict) ? parsed.verdict : (score >= 80 ? 'ok' : score >= 50 ? 'warn' : 'fail');
    const confidence = Math.max(0, Math.min(1, Number(parsed.confidence) || 0.75));
    const issues = Array.isArray(parsed.issues) ? parsed.issues.map(x => String(x)).filter(Boolean).slice(0, 8) : [];
    const suggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions.map(x => String(x)).filter(Boolean).slice(0, 8) : [];
    return { score, verdict, confidence, issues, suggestions, lines: lines.length, checkedAt: Date.now(), source: 'local-model', model: data.model || model };
  }
  throw new Error(lastError);
}

async function aiCheckLyrics(track, synced, durationSec) {
  try {
    const modelResult = await aiCheckViaLocalModel(track, synced, durationSec);
    if (modelResult) return modelResult;
  } catch (e) {
    // Не молчим: раньше любая ошибка (404 модели, 401 ключа, оборванный JSON) превращалась
    // в «эвристика (сервер недоступен)» без причины ни в UI, ни в логах main-процесса.
    const aiError = String(e?.message || e).slice(0, 300);
    console.warn('[ai-check] ИИ недоступен, откат на эвристику:', aiError);
    dlog('ai-check failed');
    return { ...heuristicAiCheckLyrics(track, synced, durationSec), aiError };
  }
  return heuristicAiCheckLyrics(track, synced, durationSec);
}

function heuristicAiCheckLyrics(track, synced, durationSec) {
  const issues = [];
  let score = 100;
  const lines = Array.isArray(synced) ? synced : [];
  const dur = Number(durationSec) || 0;
  if (!lines.length) return { score: 0, verdict: 'fail', confidence: 0.4, issues: ['Нет синхронизированных строк'], lines: 0, checkedAt: Date.now(), source: 'heuristic' };
  const flag = (cond, msg, pts) => { if (cond) { issues.push(msg); score -= pts; } };
  let nonMono = false, outOfRange = false, emptyCount = 0, dupCount = 0, hugeGaps = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] || {};
    const t = Number(l.t) || 0;
    if (!String(l.text || '').trim()) emptyCount++;
    if (t < 0) nonMono = true;
    if (i > 0) {
      const prev = Number(lines[i - 1]?.t) || 0;
      if (t < prev) nonMono = true;
      if (t - prev > 20) hugeGaps++;
      if (String(l.text || '') && String(l.text) === String(lines[i - 1]?.text || '')) dupCount++;
    }
    if (dur > 0 && t > dur + 1) outOfRange = true;
  }
  flag(nonMono, 'Тайминги не монотонны или уходят в минус', 25);
  flag(outOfRange, 'Есть строки за пределами длительности трека', 15);
  flag(lines[0] && (Number(lines[0].t) || 0) > 30, 'Поздний старт текста (больше 30с)', 10);
  flag(emptyCount / lines.length > 0.35, 'Много пустых строк — возможно, пропущен вокал', 10);
  flag(hugeGaps > 2, 'Большие разрывы между строками без вокала (>20с)', 5);
  flag(dupCount >= 3, 'Много подряд дублирующихся строк', 5);
  score = Math.max(0, Math.min(100, score));
  return {
    score,
    verdict: score >= 80 ? 'ok' : score >= 50 ? 'warn' : 'fail',
    confidence: lines.length >= 12 ? 0.85 : 0.6,
    issues: [...new Set(issues)].slice(0, 8),
    lines: lines.length,
    checkedAt: Date.now(),
    source: 'heuristic'
  };
}

/* Совместное прослушивание */
const { openRoom } = require('./rooms');
const { generateCode, validCode, rateLimit, busy, limited } = require('./room-channel');
const allowJoin = rateLimit(6);
const allowCreate = rateLimit(5);
let liveRoom = null;
function closeRoom() {
  const previous = liveRoom;
  liveRoom = null;
  store.room = null;
  previous?.close();
}
app.on('before-quit', closeRoom);

async function startRoom(host, input) {
  access.guard();
  if (liveRoom) throw Error('Сначала покиньте текущую комнату');
  if (!(host ? allowCreate() : allowJoin())) throw Error(limited);
  const url = store.settings?.roomServerUrl?.trim();
  if (url && !/^wss:\/\//i.test(url)) throw Error('Укажите адрес MQTT по WSS или очистите его в настройках');
  const name = store.discord?.user?.name || store.google?.user?.name || store.soundcloud?.user?.name || 'Гость';
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = host ? generateCode() : String(input || '').trim();
    if (!validCode(code)) throw Error('Введите 6 латинских букв или цифр с учётом регистра');
    const notify = message => {
      if (liveRoom !== connection) return;
      if (message.__closed) { liveRoom=null; store.room=null; }
      else if (message.__membersOnly && store.room) store.room.members=message.members;
      if (win && !win.isDestroyed()) win.webContents.send('room:state',{...message,code});
    };
    const connection = openRoom({code,host,name,notify,url});
    liveRoom = connection;
    try {
      const room = await connection.ready;
      if (liveRoom !== connection) throw Error('Соединение закрыто');
      store.room = room;
      return room;
    } catch (err) {
      if (liveRoom !== connection) throw err;
      closeRoom();
      if (!host || err.message !== busy) throw err;
    }
  }
  throw Error(busy);
}

/* ---------------------------------------------------------------- lyrics */
async function lyrics(track) {
  // Локальные файлы: сначала свои тексты (sidecar .lrc и встроенные теги) — без сети и нейронок.
  if (track?.path) {
    try {
      const lrcPath = track.path.replace(/\.[^.]+$/, '.lrc');
      if (fs.existsSync(lrcPath) && !fs.lstatSync(lrcPath).isSymbolicLink() && fs.statSync(lrcPath).size<2*1024*1024) {
        const synced = parseLrc(await fsp.readFile(lrcPath, 'utf8')).filter(l => l.text);
        if (synced.length) return { synced, plain: synced.map(l => l.text).join('\n'), instrumental: false, autoSynced: false, source: 'Файл (.lrc)' };
      }
    } catch {}
    try {
      const mm = await import('music-metadata');
      const meta = await mm.parseFile(track.path, { duration: false });
      const embedded = (meta.common.lyrics || []).map(l => l.text || '').filter(Boolean).join('\n');
      if (embedded) {
        const synced = parseLrc(embedded).filter(l => l.text);
        if (synced.length) return { synced, plain: synced.map(l => l.text).join('\n'), instrumental: false, autoSynced: false, source: 'Файл (теги)' };
        const auto = buildAutoSyncedFromPlain(embedded, track.duration || 0, []);
        return { synced: auto ? auto.synced : [], plain: embedded, instrumental: false, autoSynced: !!auto, startsWithIntro: auto ? auto.startsWithIntro : false, syncedForDur: auto ? auto.syncedForDur : 0, source: 'Файл (теги)' };
      }
    } catch {}
  }
  return resolveLyrics(track);
}

/* ------------------------------------------------------------ local files */
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.flac', '.wav', '.ogg', '.opus', '.aac', '.webm']);
const media=boundary.mediaPolicy(CACHE_DIR,COVERS_DIR,AUDIO_EXT);
async function walk(dir, acc = []) {
  for (const ent of await fsp.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) await walk(p, acc);
    else if (AUDIO_EXT.has(path.extname(ent.name).toLowerCase())) acc.push(p);
  }
  return acc;
}
async function readLocal(file) {
  const mm = await import('music-metadata');
  const id = 'local:' + crypto.createHash('md5').update(file).digest('hex').slice(0, 16);
  const base = path.basename(file, path.extname(file));
  let title = base, artist = 'Неизвестный артист', duration = 0, cover = '';
  try {
    const meta = await mm.parseFile(file, { duration: true });
    title = meta.common.title || base;
    artist = meta.common.artist || artist;
    duration = Math.round(meta.format.duration || 0);
    const pic = meta.common.picture && meta.common.picture[0];
    if (pic) {
      const fmt = (pic.format || '').toLowerCase();
      const ext = fmt.includes('png') ? '.png' : fmt.includes('webp') ? '.webp' : '.jpg';
      const cf = path.join(COVERS_DIR, id.slice(6) + ext);
      if (!fs.existsSync(cf)) await fsp.writeFile(cf, pic.data);
      cover = mediaUrl(cf);
    }
  } catch { /* без тегов */ }
  if (title === base) { const m = base.match(/^(.+?)\s+-\s+(.+)$/); if (m) { artist = m[1]; title = m[2]; } }
  return { id, source: 'local', title, artist, duration, cover, path: file };
}

/* ------------------------------------------------------------- protocol */
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.webm': 'audio/webm', '.aac': 'audio/aac' };

async function serveFile(file, request) {
  const stat = await fsp.stat(file);
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = request.headers.get('range');
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    if (m) {
      let start, end;
      if (!m[1] && m[2]) {
        const suffix = parseInt(m[2], 10);
        start = Math.max(0, stat.size - suffix);
        end = stat.size - 1;
      } else {
        start = m[1] ? parseInt(m[1], 10) : 0;
        end = m[2] ? parseInt(m[2], 10) : stat.size - 1;
      }
      if (start >= stat.size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } });
      end = Math.min(end, stat.size - 1);
      return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
        status: 206,
        headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes' }
      });
    }
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(stat.size), 'Accept-Ranges': 'bytes' } });
}

function setupProtocol() {
  protocol.handle('bliss', async request => {
    try {
      const u = new URL(request.url);
      if (u.host!=='app'||u.username||u.password||!['GET','HEAD'].includes(request.method)) return new Response(null,{status:403});
      if(u.host==='app' && u.pathname==='/cover'){
        return coverResponse(u.searchParams.get('url'), request.signal, (url,options)=>net.fetch(url,options));
      }
      if(u.pathname.startsWith('/stream/')){
        const url=streams.get(u.pathname.slice(8));
        if(!url) return new Response(null,{status:404});
        const range=request.headers.get('range');
        const upstream=await net.fetch(url,{redirect:'error',credentials:'omit',cache:'no-store',signal:request.signal,headers:range?{Range:range}:{}});
        const headers=new Headers({'Cache-Control':'no-store'});
        for(const name of ['content-type','content-length','content-range','accept-ranges'])
          if(upstream.headers.has(name)) headers.set(name,upstream.headers.get(name));
        return new Response(upstream.body,{status:upstream.status,headers});
      }
      if (u.pathname === '/media') {
        const file = media.resolve(u.searchParams.get('p'));
        if (!file) return new Response('forbidden', { status: 403 });
        const ext = path.extname(file).toLowerCase();
        if (!(AUDIO_EXT.has(ext) || ['.jpg', '.png', '.jpeg', '.webp'].includes(ext))) return new Response('forbidden', { status: 403 });
        return await serveFile(file, request);
      }
      // Chromium normalises bliss:///renderer/index.html -> bliss://renderer/index.html
      // (first segment becomes the host), while bliss://app/renderer/index.html keeps
      // 'app' as host. Accept both: drop the synthetic 'app' host, otherwise prepend host.
      let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
      if (u.host && u.host !== 'app') rel = `${u.host}/${rel}`;
      rel = rel || 'renderer/index.html';
      if (!boundary.resource(rel)) return new Response(null,{status:403});
      const file = path.normalize(path.join(ROOT, rel));
      const relCheck = path.relative(ROOT, file);
      if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) return new Response('forbidden', { status: 403 });
      return await serveFile(file, request);
    } catch (e) {
      console.warn('[bliss-proto]',e.code||'unavailable');
      return new Response('not found', { status: 404 });
    }
  });
}

/* ----------------------------------------------------------------- setup */
function installYtdlp(send) {
  return installJob??=downloadYtdlp(send).finally(()=>{installJob=null;});
}
async function downloadYtdlp(send) {
  send({ stage: 'download', progress: 0 });
  const res = await net.fetch(YTDLP_URL,{signal:AbortSignal.timeout(120000)});
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const total = +res.headers.get('content-length') || 18e6;
  const tmp = YTDLP + '.'+crypto.randomUUID()+'.download';
  try {
  const fh = await fsp.open(tmp, 'wx');
  try {
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got+value.length>100*1024*1024) throw Error('Размер файла превышен');
    await fh.writeFile(value);
    got += value.length;
    send({ stage: 'download', progress: Math.min(0.97, got / total) });
  }
  } finally { await fh.close(); }
  if (!await verified(tmp)) throw Error('Не совпала контрольная сумма yt-dlp');
  await fsp.rename(tmp, YTDLP);
  } finally { await fsp.rm(tmp,{force:true}).catch(()=>{}); }
  send({ stage: 'verify', progress: 0.98 });
  const ver = (await runYtdlp(['--version'])).trim();
  store.installed = true; saveStore();
  send({ stage: 'done', progress: 1, version: ver });
  return ver;
}

/* ------------------------------------------------------------------- ipc */
/* --------------------------------------------------------------- accounts
   Вход в Nuk через Discord + подключение YouTube (Google) и SoundCloud.
   В упакованном клиенте хранятся только публичные идентификаторы OAuth. */

function loadEnvFile(p) {
  try {
    const out = {};
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      if (line.trim().startsWith('#')) continue;
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
    return out;
  } catch { return {}; }
}
const ENV = app.isPackaged ? {} : Object.assign({}, loadEnvFile(path.join(ROOT, '.env')), loadEnvFile(path.join(USER, '.env')));
const cfg = k => app.isPackaged ? null : (process.env[k] || ENV[k] || '').trim() || null;
const authKeys = svc => ({
  id: releaseServices ? releaseServices.clients[svc] : cfg(svc.toUpperCase()+'_CLIENT_ID'),
  secret: cfg(svc.toUpperCase()+'_CLIENT_SECRET')
});
const hasKeys = svc => { const k = authKeys(svc); return !!(k.id && (releaseServices || k.secret)); };
function exchangeToken(svc, params) {
  if (!releaseServices) return postForm(TOKEN_URL[svc],params);
  const {grant_type,code,refresh_token}=params;
  const fields=grant_type==='authorization_code' ? {code,...(params.code_verifier?{code_verifier:params.code_verifier}:{})} : {refresh_token};
  return postForm(SERVICES_URL+'/token/'+svc,{grant_type,...fields});
}
const noKeysMsg = svc => ({
  discord: 'Ключи Discord не настроены',
  google: 'Ключи Google не настроены',
  soundcloud: 'Ключи SoundCloud не настроены'
})[svc];

const pubSession = s => (s ? { user: s.user || null, expires: s.expires || 0 } : null);
const admins = require('./admins.json');
const { roleFor } = require('./roles');
const accessPolicy = require('./access-policy');
const access = require('./access-client').createClient(store,accessToken,saveStore,accessChanged,endDeviceSession);
function endDeviceSession() {
  locked=false;
  closeRoom();
  stopPaymentPolling();
  logoutService('discord');
  store.google=store.soundcloud=store.session=null;
  store.remote={};
  store.pinned=[];
  flushStore();
  if (win && !win.isDestroyed()) win.loadURL('bliss://app/renderer/index.html');
}
const cloud=require('./library-sync').createSync(store,access.request,saveStore);
const donorStatus = () => access.row().donor ?? !!(store.support?.donor || Number(store.support?.total)>=5);
function currentRole() {
  if (access.banned()) return 'user';
  const allowed=access.delegated() ? [...admins,store.discord.user.id] : admins;
  if (roleFor(store,allowed)==='admin') return 'admin';
  return donorStatus() ? 'donor' : 'user';
}
let showingBan=false,locked=false;
function lockProfile() {
  if (locked||showingBan||authBusy||!store.profiles?.[profileIdOf()]?.pinHash||!win||win.isDestroyed()) return;
  locked=true;
  closeRoom();
  win.loadURL('bliss://app/renderer/locked.html');
}
function accessChanged() {
  if (!win || win.isDestroyed()) return;
  const blocked=access.banned();
  if (blocked!==showingBan) {
    showingBan=blocked;
    if (blocked) { locked=false; closeRoom(); stopPaymentPolling(); }
    if (!blocked) lockProfile();
    if (!locked) win.loadURL('bliss://app/renderer/'+(blocked?'blocked':'index')+'.html').catch(()=>{});
  } else win.webContents.send('access:changed');
}


async function requireAdmin() {
  if (access.configured) await access.refresh();
  if (currentRole() !== 'admin') throw new Error('Требуются права администратора');
  const { discord, google } = store;
  const token = await accessToken('discord');
  const response = await fetch('https://discord.com/api/users/@me', {
    headers: { Authorization: 'Bearer ' + token }
  });
  if (!response.ok || (await response.json()).id !== discord.user.id)
    throw new Error('Не удалось подтвердить Discord');
  const yt = await gApi('/youtube/v3/channels', { part: 'id', mine: 'true', maxResults: '1' });
  if (!yt.items?.[0]?.id) throw Error('Подключите канал YouTube');
  if (discord !== store.discord || google !== store.google || currentRole() !== 'admin')
    throw new Error('Аккаунт изменился');
}

function publicStore() {
  const { discord, google, soundcloud, moderation, accessRecord, cloudState, librarySlots, ...rest } = store;
  return Object.assign(rest, {
    premium: premiumStatus(), premiumPlans: subscription.plans,
    role: currentRole(),
    cloudEnabled:cloud.enabled(),
    support:{...store.support,donor:donorStatus()},
    accessConfigured:access.configured, accessOwner:admins.includes(discord?.user?.id),
    restriction:access.banned()?{banUntil:access.row().banUntil, reason:access.row().reason}:null,
    accounts: { discord: pubSession(discord), google: pubSession(google), soundcloud: pubSession(soundcloud) },
    profiles: pubProfiles(),
    hasKeys: { discord: hasKeys('discord'), google: hasKeys('google'), soundcloud: hasKeys('soundcloud') }
  });
}

function discordAvatar(u) {
  if (u.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128`;
  try { return `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(u.id) >> 22n) % 6}.png`; } catch { return ''; }
}

function buildAuthorize(svc, id, st, verifier) {
  if (svc === 'discord') {
    return 'https://discord.com/api/oauth2/authorize?' + new URLSearchParams({
      client_id: id, response_type: 'code', scope: 'identify',
      redirect_uri: REDIRECT.discord, state: st, prompt: 'consent'
    });
  }
  if (svc === 'google') {
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: id, response_type: 'code', redirect_uri: REDIRECT.google, state: st,
      code_challenge_method:'S256',code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),
      scope: 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/userinfo.profile',
      access_type: 'offline', prompt: 'consent'
    });
  }
  return 'https://soundcloud.com/connect?' + new URLSearchParams({
    client_id: id, response_type: 'code', redirect_uri: REDIRECT.soundcloud, state: st
  });
}

let authBusy = false;
async function loginService(svc) {
  if (authBusy) throw new Error('Окно авторизации уже открыто');
  const k = authKeys(svc);
  if (!hasKeys(svc)) throw new Error(noKeysMsg(svc));
  authBusy = true;
  try {
    const st = crypto.randomBytes(16).toString('hex');
    const verifier=svc==='google'?crypto.randomBytes(32).toString('base64url'):null;
    const { code, state: got } = await loopbackAuth({
      authorizeUrl: buildAuthorize(svc, k.id, st, verifier),
      port: AUTH_PORT[svc],
      parent: win
    });
    if (got !== st) throw new Error('Защитный код не совпал — попробуй ещё раз');

    const tok = await exchangeToken(svc, {
      client_id: k.id, client_secret: k.secret,
      grant_type: 'authorization_code', code, redirect_uri: REDIRECT[svc], ...(verifier?{code_verifier:verifier}:{})
    });
    const session = {
      access: tok.access_token,
      refresh: tok.refresh_token || null,
      expires: Date.now() + (Number(tok.expires_in) || 3600) * 1000
    };

    if (svc === 'discord') {
      const r = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${session.access}` } });
      if (!r.ok) throw new Error(`Discord не отдал профиль (HTTP ${r.status})`);
      const u = await r.json();
      session.user = { id: u.id, name: u.global_name || u.username || 'User', login: u.username || '', avatar: discordAvatar(u) };
    } else if (svc === 'google') {
      const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { redirect:'error',signal:AbortSignal.timeout(20000),headers: { Authorization: `Bearer ${session.access}` } });
      const u = r.ok ? await r.json() : {};
      if (!u.sub) throw Error('Не удалось подтвердить профиль Google');
      session.user = { id: u.sub || '', name: u.name || u.email || 'Google', login: u.email || '', avatar: u.picture || '' };
    } else {
      const r = await fetch('https://api.soundcloud.com/me', { headers: { Authorization: `OAuth ${session.access}` } });
      if (!r.ok) throw new Error(`SoundCloud не отдал профиль (HTTP ${r.status})`);
      const u = await r.json();
      session.user = { id: String(u.id || ''), name: u.username || 'SoundCloud', login: u.username || '', avatar: u.avatar_url || (u.avatar_url_template || '').replace('{size}', '200') || '' };
    }

    rememberProfile(); // сохранить профиль уходящего аккаунта со свежими токенами
    if(svc==='discord' && typeof cloud!=='undefined' && cloud.id()!==session.user.id) {
      const target=store.profiles?.['discord:'+session.user.id];
      const replacing=!!store.discord;
      closeRoom();
      stopPaymentPolling();
      cloud.select(session.user.id,DEFAULT_STORE);
      if (replacing || target) {
        store.google=structuredClone(target?.google??null);
        store.soundcloud=structuredClone(target?.soundcloud??null);
        store.support=structuredClone(target?.support??DEFAULT_STORE.support);
        store.premium=structuredClone(target?.premium??DEFAULT_STORE.premium);
        store.session=null;
      }
    }
    store[svc] = session;
    if (svc==='discord') await access.refresh().catch(()=>{});
    if (svc === 'discord') store.account = { seen: true, via: 'discord' }; // вход в приложение
    rememberProfile(); // и новый профиль — для быстрого свапа без повторного входа
    saveStore();
    return { user: session.user };
  } finally {
    authBusy = false;
  }
}

const refreshing=new WeakMap();
async function accessToken(svc) {
  const s = store[svc];
  if (!s) throw new Error('Аккаунт не подключён');
  if (Date.now() < (s.expires || 0) - 60000) return s.access;
  if (!s.refresh) throw new Error('Сессия истекла — подключи аккаунт заново');
  if (!refreshing.has(s)) refreshing.set(s,refreshSession(svc,s).finally(()=>refreshing.delete(s)));
  return refreshing.get(s);
}
async function refreshSession(svc,s) {
  const k = authKeys(svc);
  if (!hasKeys(svc)) throw new Error(noKeysMsg(svc));
  const params = { client_id: k.id, client_secret: k.secret, grant_type: 'refresh_token', refresh_token: s.refresh };
  if (svc !== 'google') params.redirect_uri = REDIRECT[svc];
  try {
    const tok = await exchangeToken(svc, params);
    if (store[svc]!==s) throw Error('Аккаунт изменился');
    s.access = tok.access_token;
    if (tok.refresh_token) s.refresh = tok.refresh_token;
    s.expires = Date.now() + (Number(tok.expires_in) || 3600) * 1000;
    const profile=store.profiles?.[profileIdOf()];
    if (profile) profile[svc]=structuredClone(s);
    saveStore();
    return s.access;
  } catch (e) {
    if (e.code==='invalid_grant' && store[svc]===s) {
      if (svc==='discord') endDeviceSession(); else logoutService(svc);
    }
    throw new Error('Сессия истекла — подключи аккаунт заново');
  }
}

function logoutService(svc) {
  const activeProfile=profileIdOf();
  const saved=store.profiles?.[activeProfile];
  if (saved) {
    saved[svc]=null;
    if (activeProfile.startsWith(svc+':')) delete store.profiles[activeProfile];
    else if (saved.remote) delete saved.remote[svc==='google'?'yt':'sc'];
  }
  if(svc==='discord') {
    closeRoom();
    stopPaymentPolling();
    cloud.select('guest',DEFAULT_STORE);
    store.google=store.soundcloud=store.session=null;
    store.accessRecord=null;
  }
  const pid = svc === 'discord' ? profileIdOf() : null;
  store[svc] = null;
  if (svc==='discord') accessChanged();
  const remoteKey = svc === 'google' ? 'yt' : svc === 'soundcloud' ? 'sc' : null;
  if (remoteKey && store.remote) {
    const ids = new Set((store.remote[remoteKey]?.playlists || []).map(p => p.id));
    store.pinned = (store.pinned || []).filter(id => !ids.has(id));
    delete store.remote[remoteKey];
  }
  if (svc === 'discord') {
    store.account = { seen: false, via: '' }; // снова экран входа
    if (pid && store.profiles) delete store.profiles[pid]; // явный выход убирает и сохранённый аккаунт из свапа
  }
  flushStore();
  return true;
}

/* ------------------------------------------- быстрый свап аккаунтов (Steam-style) */
function profileIdOf() {
  const id = currentAccountId();
  return !id || id.startsWith('guest:') ? null : id;
}
function rememberProfile() {
  const id = profileIdOf();
  if (!id || !(store.discord || store.google || store.soundcloud)) return null;
  (store.profiles ||= {});
  const previous=store.profiles[id];
  const prevPin = previous?.pinHash;
  store.profiles[id] = { savedAt: Date.now(), ...structuredClone({
    discord: store.discord, google: store.google, soundcloud: store.soundcloud,
    account: store.account, premium: store.premium, support: store.support,
    accessRecord: store.accessRecord, remote: store.remote, pinned: store.pinned,
    likes: store.likes, playlists: store.playlists, history: store.history, settings: store.settings
  })};
  if (prevPin) Object.assign(store.profiles[id],{pinHash:prevPin,attempts:previous.attempts,lockUntil:previous.lockUntil});
  return id;
}
function pubProfiles() {
  const activeId = profileIdOf();
  return Object.entries(store.profiles || {})
    .map(([id, b]) => {
      const user = b.discord?.user || b.google?.user || b.soundcloud?.user || {};
      return { id, name: user.name || 'Аккаунт', login: user.login || '', avatar: user.avatar || '', active: id === activeId, savedAt: b.savedAt || 0, hasPin: !!b.pinHash,
        services: { discord: !!b.discord, google: !!b.google, soundcloud: !!b.soundcloud } };
    })
    .sort((a, b) => b.savedAt - a.savedAt);
}
function switchProfile(id, pin) {
  const bundle = store.profiles?.[id];
  if (!bundle || !Object.hasOwn(store.profiles,id)) throw new Error('Аккаунт не найден');
  if (id === profileIdOf()) return pubProfiles();
  vault.unlock(bundle,id,String(pin||''),flushStore);
  rememberProfile(); // текущий аккаунт уезжает в сохранённые со свежими токенами
  closeRoom(); stopPaymentPolling();
  const b = structuredClone(bundle);
  cloud.select(b.discord?.user?.id||'guest',DEFAULT_STORE);
  store.discord = b.discord || null;
  store.google = b.google || null;
  store.soundcloud = b.soundcloud || null;
  store.account = b.account?.seen ? b.account : { seen: !!b.discord, via: b.discord ? 'discord' : '' };
  store.premium = b.premium || { active: false, since: 0, accountId: '', hwid: '' };
  store.support = b.support || { total: 0, donor: false, history: [] };
  store.accessRecord = b.accessRecord;
  store.remote = b.remote || {};
  store.pinned = b.pinned || [];
  store.session=null;
  flushStore();
  if (store.discord) access.refresh().catch(() => {});
  if (win && !win.isDestroyed()) win.webContents.send('access:changed');
  return pubProfiles();
}
function removeProfile(id,pin) {
  if (id===profileIdOf()) throw Error('Сначала выйдите из текущего аккаунта');
  if (store.profiles?.[id]) vault.unlock(store.profiles[id],id,String(pin||''),flushStore);
  if (store.profiles) delete store.profiles[id];
  flushStore();
  return pubProfiles();
}
function setProfilePin(pin,previous) {
  const existing=store.profiles?.[profileIdOf()];
  if (existing) vault.unlock(existing,profileIdOf(),String(previous||''),flushStore);
  if (pin && !/^\d{4,12}$/.test(pin)) throw Error('PIN: от 4 до 12 цифр');
  const id = rememberProfile() || profileIdOf();
  if (!id) throw new Error('Сначала войдите в аккаунт');
  if (pin) store.profiles[id].pinHash = vault.hash(pin);
  else delete store.profiles[id].pinHash;
  flushStore();
  return pubProfiles();
}

/* ------------------------------------------------ Discord Rich Presence (локальный IPC, без токенов) */
const rpcNet = require('node:net');
let rpcSock = null, rpcReady = false, rpcRetryTimer = null, rpcLast = null, rpcLastKey = '';
function rpcEnabled() { return store.settings?.discordRpc !== false; }
function rpcFrame(op, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const head = Buffer.alloc(8);
  head.writeUInt32LE(op, 0);
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
function rpcSendLast() {
  if (!rpcSock || !rpcReady || !rpcLast) return;
  try {
    rpcSock.write(rpcFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: rpcLast }, nonce: crypto.randomUUID() }));
  } catch {}
}
function rpcConnect() {
  if (rpcSock || !rpcEnabled()) return;
  const clientId = cfg('DISCORD_CLIENT_ID');
  if (!clientId) return;
  let attempt = 0;
  const tryNext = () => {
    if (!rpcEnabled()) return;
    const sock = rpcNet.createConnection('\\\\.\\pipe\\discord-ipc-' + attempt);
    rpcSock = sock;
    let buf = Buffer.alloc(0), handshook = false;
    sock.on('connect', () => {
      try { sock.write(rpcFrame(0, { v: 1, client_id: clientId })); } catch {}
    });
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 8) {
        const op = buf.readUInt32LE(0), len = buf.readUInt32LE(4);
        if (buf.length < 8 + len) break;
        const raw = buf.subarray(8, 8 + len).toString('utf8');
        buf = buf.subarray(8 + len);
        try {
          const msg = JSON.parse(raw);
          if (!handshook && op === 1 && msg.evt === 'READY') {
            handshook = true;
            rpcReady = true;
            rpcLastKey = '';
            rpcSendLast();
          }
        } catch {}
      }
    });
    const fail = () => {
      if (rpcSock === sock) { rpcSock = null; rpcReady = false; }
      try { sock.destroy(); } catch {}
      if (++attempt < 10 && rpcEnabled()) rpcRetryTimer = setTimeout(tryNext, 2000);
    };
    sock.on('error', fail);
    sock.on('close', () => {
      if (rpcSock === sock) {
        rpcSock = null; rpcReady = false;
        if (rpcEnabled()) rpcRetryTimer = setTimeout(rpcConnect, 5000);
      }
    });
  };
  tryNext();
}
function presenceUpdate(p) {
  if (!rpcEnabled() || !p || !p.title) {
    rpcLast = null;
    if (rpcSock && rpcReady) { try { rpcSock.write(rpcFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: null }, nonce: crypto.randomUUID() })); } catch {} }
    return;
  }
  const key = [p.title, p.artist || '', p.paused ? 'p' : 'a', Math.round(Number(p.position) || 0)].join('|');
  if (key === rpcLastKey) return;
  rpcLastKey = key;
  const start = Date.now() - Math.round((Number(p.position) || 0) * 1000);
  const activity = { details: String(p.title).slice(0, 128) };
  if (p.artist) activity.state = String(p.artist).slice(0, 128);
  if (p.album) activity.assets = { large_text: String(p.album).slice(0, 128) };
  if (!p.paused) activity.timestamps = { start, ...(Number(p.duration) > 0 ? { end: start + Math.round(Number(p.duration) * 1000) } : {}) };
  rpcLast = activity;
  if (!rpcSock) rpcConnect();
  else rpcSendLast();
}

/* ---------------------------------------------------- YouTube Data API v3 */
function isoToSec(iso) {
  const m = String(iso || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

async function gApi(pathname, params, retry=true) {
  const account=store.google;
  const token = await accessToken('google');
  const u = new URL('https://www.googleapis.com' + pathname);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v);
  const key = cfg('GOOGLE_API_KEY');
  if (key) u.searchParams.set('key', key);
  const r = await fetch(u, { redirect:'error',signal:AbortSignal.timeout(20000),headers: { Authorization: `Bearer ${token}` } });
  if (account!==store.google) throw Error('Аккаунт изменился');
  if (r.status===401 && retry && account.refresh) {
    if (account.access===token) account.expires=0;
    return gApi(pathname,params,false);
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error?.message || `YouTube API HTTP ${r.status}`);
  return data;
}

async function ytTracksByIds(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const data = await gApi('/youtube/v3/videos', { part: 'snippet,contentDetails', id: ids.slice(i, i + 50).join(',') });
    for (const v of data.items || []) {
      const t = mapYt({ id: v.id, title: v.snippet?.title, channel: v.snippet?.channelTitle, duration: isoToSec(v.contentDetails?.duration) });
      if (t) out.push(t);
    }
  }
  return out;
}

async function ytPlaylistItems(playlistId, max = 120) {
  const ids = [];
  let pageToken = '';
  do {
    const data = await gApi('/youtube/v3/playlistItems', { part: 'contentDetails', playlistId, maxResults: '50', ...(pageToken ? { pageToken } : {}) });
    for (const it of data.items || []) { const vid = it.contentDetails?.videoId; if (vid) ids.push(vid); }
    pageToken = data.nextPageToken || '';
  } while (pageToken && ids.length < max);
  return ytTracksByIds(ids.slice(0, max));
}

function mergeLikes(tracks) {
  const seen = new Set(store.likes.map(t => t.id));
  let added = 0;
  for (const t of tracks) {
    if (!t || !t.id || seen.has(t.id)) continue;
    seen.add(t.id);
    store.likes.unshift(t);
    added++;
  }
  if (store.likes.length > 400) store.likes.length = 400;
  return added;
}

async function syncGoogle() {
  const {discord,google}=store;
  const list = [];
  let pageToken = '';
  do {
    const data = await gApi('/youtube/v3/playlists', { part: 'snippet,contentDetails', mine: 'true', maxResults: '50', ...(pageToken ? { pageToken } : {}) });
    list.push(...(data.items || []));
    pageToken = data.nextPageToken || '';
  } while (pageToken && list.length < 50);

  const playlists = [];
  for (const p of list.slice(0, 15)) {
    const tracks = await ytPlaylistItems(p.id, 120);
    playlists.push({
      id: 'yt:' + p.id, svc: 'yt', remoteId: p.id,
      title: p.snippet?.title || 'Плейлист',
      cover: p.snippet?.thumbnails?.medium?.url || p.snippet?.thumbnails?.default?.url || '',
      count: p.contentDetails?.itemCount || tracks.length,
      tracks, at: Date.now()
    });
  }
  const likeTracks = await ytPlaylistItems('LL', 120);
  if(discord!==store.discord || google!==store.google) throw Error('Аккаунт изменился');
  const added = mergeLikes(likeTracks);
  store.remote = store.remote || {};
  store.remote.yt = { playlists, at: Date.now() };
  saveStore();
  return { playlists: playlists.length, tracks: playlists.reduce((s, p) => s + p.tracks.length, 0), likes: added };
}

/* ------------------------------------------------------------ SoundCloud */
async function scApi(pathname, params = {}) {
  const token = await accessToken('soundcloud');
  const u = new URL('https://api.soundcloud.com' + pathname);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v);
  const r = await fetch(u, { redirect:'error',signal:AbortSignal.timeout(20000),headers: { Authorization: `OAuth ${token}` } });
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    throw new Error((data && (data.message || data.errors?.[0]?.error_message)) || `SoundCloud API HTTP ${r.status}`);
  }
  return data;
}

function scTrack(t) {
  if (!t || !t.id) return null;
  const url = t.permalink_url || t.uri || '';
  if (!/soundcloud\.com\/[^/]+\/[^/]+/.test(url)) return null;
  return {
    id: 'sc:' + t.id, source: 'sc',
    title: cleanTitle(t.title),
    artist: (t.user && t.user.username) || 'SoundCloud',
    duration: Math.round((t.duration || 0) / 1000),
    cover: t.artwork_url || (t.artwork_url_template || '').replace('{size}', 't500x500') || (t.user && t.user.avatar_url) || '',
    url
  };
}

async function syncSoundCloud() {
  const {discord,soundcloud}=store;
  const rawList = await scApi('/me/playlists', { limit: 60 });
  const raw = Array.isArray(rawList) ? rawList : (rawList?.collection || []);
  const playlists = [];
  for (const p of raw.slice(0, 15)) {
    let tracks = (Array.isArray(p.tracks) ? p.tracks : []).map(scTrack).filter(Boolean);
    if (!tracks.length && p.track_count) {
      try {
        const more = await scApi(`/playlists/${p.id}/tracks`, { limit: 100 });
        tracks = (Array.isArray(more) ? more : more?.collection || []).map(scTrack).filter(Boolean);
      } catch {}
    }
    playlists.push({
      id: 'sc:' + p.id, svc: 'sc', remoteId: String(p.id),
      title: p.title || 'Плейлист',
      cover: p.artwork_url || (p.user && p.user.avatar_url) || '',
      count: p.track_count || tracks.length,
      tracks, at: Date.now()
    });
  }
  const likesRaw = await scApi('/me/track_likes', { limit: 200 });
  if(discord!==store.discord || soundcloud!==store.soundcloud) throw Error('Аккаунт изменился');
  const likeTracks = (Array.isArray(likesRaw) ? likesRaw : likesRaw?.collection || [])
    .map(x => scTrack(x && (x.track || x))).filter(Boolean);
  const added = mergeLikes(likeTracks);
  store.remote = store.remote || {};
  store.remote.sc = { playlists, at: Date.now() };
  saveStore();
  return { playlists: playlists.length, tracks: playlists.reduce((s, p) => s + p.tracks.length, 0), likes: added };
}

function setupIpc() {
  const ipcMain=boundary.bridge(electronIpc,()=>win,media,()=>locked);
  ipcMain.handle('link:lookup', async (e,url) => lookupLink(url));
  let lastLinkOffer='', linkReading=false;
  setInterval(async()=>{
    if(linkReading||!win||win.isDestroyed()||locked) return;
    linkReading=true;
    try{
      const text=String(await clipboard.readText()||'').trim().split(/\s+/)[0]||'';
      if(!text||text===lastLinkOffer) return;
      lastLinkOffer=text;
      if(boundary.linkUrl(text)) win.webContents.send('link:offer',{url:text});
    }catch{}finally{linkReading=false;}
  },1500);
  ipcMain.handle('auth:unlock',(event,pin)=>{
    if (!locked || showingBan) throw Error('Профиль недоступен');
    vault.unlock(store.profiles[profileIdOf()],profileIdOf(),String(pin||''),flushStore);
    locked=false;
    setImmediate(()=>win.loadURL('bliss://app/renderer/index.html'));
    return true;
  });
  ipcMain.on('win', (e, act) => {
    if (!win) return;
    if (act === 'min') win.minimize();
    else if (act === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (act === 'close') win.close();
  });
  ipcMain.handle('store:get', () => showingBan?{restriction:publicStore().restriction}:publicStore());
  ipcMain.handle('cloud:sync',(_,mode,id)=>{
    access.guard();
    if(id!==cloud.id() || !['upload','download','auto','off'].includes(mode)) throw Error('Проверьте аккаунт');
    return cloud.sync(mode);
  });
  ipcMain.handle('access:manage', async (event,input) => {
    if (event.sender!==win?.webContents || event.senderFrame!==win.webContents.mainFrame ||
        !accessPolicy.validId(input?.target) || input.action==='self') throw Error('Проверьте Discord ID');
    if (!access.configured) throw Error('Сервер прав не подключён к сборке');
    await requireAdmin();
    const {target,action,minutes,reason}=input;
    return access.request({target,action,minutes,reason});
  });
  ipcMain.handle('store:set', (e, key, value,account) => {
    if(['likes','playlists','history','settings'].includes(key) && account!==cloud.id()) return false;
    if (typeof key !== 'string' || PROTECTED_STORE_KEYS.has(key)) return false;
    if (key==='settings') value.roomServerUrl=store.settings.roomServerUrl;
    store[key] = value; saveStore(); return true;
  });
  ipcMain.handle('auth:login', (e, svc) => {
    if (!['discord', 'google', 'soundcloud'].includes(svc)) throw new Error('Неизвестный сервис');
    return loginService(svc);
  });
  ipcMain.handle('auth:logout', (e, svc) => {
    if (!['discord', 'google', 'soundcloud'].includes(svc)) throw new Error('Неизвестный сервис');
    return logoutService(svc);
  });
  ipcMain.handle('auth:logout-all',async()=>{
    const account=store.discord;
    if (!account || !access.configured) throw Error('Подключите Discord');
    const {response}=await dialog.showMessageBox(win,{type:'question',message:'Выйти из этого аккаунта на всех подключённых устройствах Nuk?',detail:'Другие устройства выйдут при следующей проверке сети. Авторизация в браузере сохранится.',buttons:['Отмена','Выйти'],cancelId:0,defaultId:0});
    if (response!==1 || store.discord!==account) return;
    await access.refresh();
    if (store.discord!==account || account.sessionEpoch==null) throw Error('Сервер не поддерживает завершение сессий');
    await access.request({action:'logoutAll'});
    if (store.discord===account) endDeviceSession();
  });
  ipcMain.handle('auth:switch-profile', (e, id, pin) => switchProfile(id, pin));
  ipcMain.handle('auth:remove-profile', (e, id,pin) => removeProfile(id,pin));
  ipcMain.handle('auth:set-profile-pin', (e, pin,previous) => setProfilePin(pin,previous));
  ipcMain.handle('diag:collect', async () => {
    let storeBytes = null;
    try { storeBytes = fs.statSync(STORE_FILE).size; } catch {}
    let pending = null;
    try {
      const updDir = process.platform === 'win32' ? path.join(path.dirname(app.getPath('appData')), 'bliss-updater', 'pending') : null;
      pending = updDir ? fs.readdirSync(updDir) : null;
    } catch {}
    let encrypted = false;
    try { encrypted = typeof safeStorage.isAsyncEncryptionAvailable === 'function'
      ? await safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable(); } catch {}
    const who = s => !!s;
    return JSON.stringify({
      app: 'Nuk', version: app.getVersion(), packaged: app.isPackaged,
      electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
      os: `${os.platform()} ${os.arch()} ${os.release()}`, uptimeMin: Math.round(process.uptime() / 60),
      storeBytes, storeEncrypted: encrypted,
      accounts: { discord: who(store.discord), google: who(store.google), soundcloud: who(store.soundcloud) },
      profiles: pubProfiles().length,
      pendingUpdateFiles: pending?.length,
      logs: diagLog.slice(-50)
    }, null, 2);
  });
  ipcMain.on('presence:update', (e, p) => presenceUpdate(p));
  ipcMain.handle('library:export', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(win, { title: 'Экспорт библиотеки Nuk', defaultPath: 'nuk-library.json', filters: [{ name: 'Nuk library', extensions: ['json'] }] });
    if (canceled || !filePath) return { ok: false };
    const data=Object.fromEntries(['likes','history','playlists','settings','localFiles','pinned'].map(k=>[k,store[k]]));
    data.settings={...data.settings,roomServerUrl:''};
    const payload = { app: 'Nuk', kind: 'bliss-library', version: app.getVersion(), exportedAt: new Date().toISOString(), store: data };
    await fsp.writeFile(filePath, JSON.stringify(payload, null, 2));
    return { ok: true, filePath };
  });
  ipcMain.handle('library:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Импорт библиотеки Nuk', filters: [{ name: 'Nuk library', extensions: ['json'] }], properties: ['openFile'] });
    if (canceled || !filePaths?.length) return { ok: false };
    try {
      if ((await fsp.stat(filePaths[0])).size>16*1024*1024) throw Error('Лимит библиотеки 16 МБ');
      const payload = JSON.parse(await fsp.readFile(filePaths[0], 'utf8'));
      const src = payload?.store || payload;
      if (!boundary.plain(src)) throw Error('Некорректная библиотека');
      const patch={};
      for (const k of ['likes', 'playlists', 'history', 'settings', 'localFiles', 'pinned']) {
        if (src[k]===undefined) continue;
        if (!boundary.libraryValue(k,src[k])) throw Error('Некорректные данные: '+k);
        patch[k]=src[k];
      }
      if (!Object.keys(patch).length) throw Error('Файл не содержит библиотеки');
      if (patch.settings) patch.settings={...store.settings,...patch.settings,roomServerUrl:store.settings.roomServerUrl};
      if (patch.localFiles?.some(t=>!media.local(t))) {
        const {response}=await dialog.showMessageBox(win,{type:'question',message:'Разрешить доступ к локальным аудиофайлам из этой библиотеки?',detail:'Продолжайте только для своей резервной копии.',buttons:['Отмена','Разрешить'],defaultId:0,cancelId:0});
        if (response!==1) return {ok:false};
        patch.localFiles.forEach(media.grant);
        if (!patch.localFiles.every(media.local)) throw Error('Некорректные локальные треки');
      }
      Object.assign(store,patch);
      saveStore();
      return { ok: true, likes: (store.likes || []).length, playlists: (store.playlists || []).length };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });
  ipcMain.handle('auth:sync', async (e, svc) => {
    if (svc === 'google') return syncGoogle();
    if (svc === 'soundcloud') return syncSoundCloud();
    throw new Error('Синхронизация доступна для YouTube и SoundCloud');
  });
  ipcMain.handle('auth:pin', (e, id, on) => {
    if (!id || typeof id !== 'string') return store.pinned || [];
    const pinned = new Set(Array.isArray(store.pinned) ? store.pinned : []);
    if (on) pinned.add(id);
    else pinned.delete(id);
    store.pinned = [...pinned];
    saveStore();
    return store.pinned;
  });
  ipcMain.handle('setup:status', () => ({
    version: app.getVersion(), setupMode, hasBinary: fs.existsSync(YTDLP),
    installed: store.installed && (store.localOnly || fs.existsSync(YTDLP))
  }));
  ipcMain.handle('setup:finish', async (_, localOnly) => {
    store.localOnly = !!localOnly;
    store.installed = true;
    flushStore();
    // Only explicit confirmation lets the launcher commit the staged application.
    if (setupMode) app.exit(42);
  });
  ipcMain.handle('setup:install', async e => {
    const send = p => e.sender.send('setup:progress', p);
    if (fs.existsSync(YTDLP) && await verified(YTDLP)) {
      for (let i = 0; i <= 20; i++) { send({ stage: 'download', progress: i / 21 }); await new Promise(r => setTimeout(r, 45)); }
      store.installed = true; saveStore(); send({ stage: 'done', progress: 1 }); return true;
    }
    await installYtdlp(send); return true;
  });
  const interactive=new Map();
  ipcMain.handle('search', async (e,q,src,scope)=>{
    if(!['main','picker'].includes(scope)||!['yt','sc'].includes(src)) return search(q,src);
    const key=scope+src, previous=interactive.get(key);
    if(previous?.q===q) return previous.job;
    previous?.controller.abort();
    const controller=new AbortController();
    const job=search(q,src,20,controller.signal,scope);
    interactive.set(key,{q,controller,job});
    try{return await job;}finally{if(interactive.get(key)?.job===job) interactive.delete(key);}
  });
  ipcMain.handle('related', (e, t) => related(t));
  ipcMain.handle('resolve', async (e, t) => {
    try { return await resolveTrack(t); }
    catch (err) {
      const raw = String(err?.message || err);
      const unavailable = /video unavailable|this video is not available|private video|has been removed|removed by|account.*terminated/i.test(raw);
      return { src: null, error: unavailable ? 'Видео недоступно на YouTube' : 'Не удалось открыть трек', unavailable };
    }
  });
  ipcMain.handle('lyrics', async (e, t) => (!t?.path && await access.pinned(t?.id)) || lyrics(t));
  ipcMain.handle('lyrics:pin', async (e,id,lines) => {
    access.guard();
    await requireAdmin();
    return access.request({action:'pinLyrics',track:id,lines:require('./lyric-pin').validate(id,lines)});
  });
  ipcMain.handle('lyrics:search', (e, q) => searchGeniusCandidates(q));
  ipcMain.handle('lyrics:repair',async(_,payload)=>{
    access.guard();
    await requireAdmin();
    const res=await fetch(SERVICES_URL+'/repair',{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(90000)});
    if(!res.ok) throw Error(res.status===429?'Лимит ИИ. Повторите через минуту':'Не удалось исправить тайминги ('+res.status+')');
    return (await res.json()).changes;
  });
  ipcMain.handle('lyrics:translate',async(_,lines)=>{
    access.guard();
    const res=await fetch(SERVICES_URL+'/translate',{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({lines}),signal:AbortSignal.timeout(110000)});
    if(!res.ok) throw Error(res.status===429?'Слишком много запросов. Повторите через минуту':'Перевод недоступен ('+res.status+')');
    const data=await res.json();
    if(data.translations?.length!==lines.length) throw Error('Перевод неполный');
    return data.translations;
  });
  ipcMain.handle('lyrics:pick', (e, choice, t) => resolveLyricsByGenius(choice, t));
  ipcMain.handle('trending', async (e, force) => {
    // Кэш на 45 минут: повторные запуски и рестарты не гоняют yt-dlp заново
    const TTL = 45 * 60 * 1000;
    const cached = store.trendingCache;
    if (!force && cached && Array.isArray(cached.tracks) && cached.tracks.length && Date.now() - (cached.ts || 0) < TTL) {
      return cached.tracks;
    }
    // Формируем персональный блок «Для тебя» на основе истории, лайков и времени суток
    const hour = new Date().getHours();
    const isNight = hour >= 23 || hour < 7;
    const isEvening = hour >= 18 && hour < 23;
    const isMorning = hour >= 7 && hour < 12;

    const history = Array.isArray(store.history) ? store.history : [];
    const likes = Array.isArray(store.likes) ? store.likes : [];
    const locals = Array.isArray(store.localFiles) ? store.localFiles : [];
    const userPool = [...likes, ...history, ...locals];

    // Имена исполнителей — вырезаем их из названий, чтобы ловить ту же песню
    const artistNames = [...new Set(userPool
      .map(t => String(t.artist || '').trim())
      .filter(a => a && a !== 'Неизвестный артист' && a.length >= 3))];

    // Честная статистика по авторам: прослушивания, лайки и РАЗНЫЕ песни.
    // Версии одной песни (slowed / nightcore / speed up) считаются одной,
    // а одно единственное прослушивание не делает автора любимым.
    const artistStats = new Map();
    const statFor = name => {
      const k = String(name || '').trim();
      if (!k || k === 'Неизвестный артист') return null;
      let s = artistStats.get(k);
      if (!s) { s = { plays: 0, likes: 0, songs: new Set() }; artistStats.set(k, s); }
      return s;
    };
    const addSong = (t, s) => { const k = songKey(t.title, artistNames); if (k) s.songs.add(k); };
    for (const t of history) { const s = statFor(t.artist); if (s) { s.plays++; addSong(t, s); } }
    for (const t of likes)   { const s = statFor(t.artist); if (s) { s.likes++;  addSong(t, s); } }
    for (const t of locals)  { const s = statFor(t.artist); if (s) addSong(t, s); }

    const rank = s => s.likes * 4 + Math.min(s.plays, 8) + s.songs.size * 2;
    const topArtists = [...artistStats.entries()]
      .filter(([, s]) => s.likes >= 1 || s.plays >= 2 || s.songs.size >= 2)
      .sort((a, b) => rank(b[1]) - rank(a[1]))
      .slice(0, 5)
      .map(([name]) => name);

    // Темы поисковых запросов в зависимости от времени суток и предпочтений
    const timeVibes = isNight
      ? ['chillout acoustic', 'ambient lofi', 'slowed relaxation', 'night drive synthwave', 'calm indie']
      : isEvening
      ? ['melodic house', 'rnb hits', 'deep electro', 'pop rap', 'indie rock']
      : isMorning
      ? ['morning coffee jazz', 'acoustic pop', 'chill hip hop', 'upbeat indie', 'light house']
      : ['energetic phonk', 'pop dance hits', 'electronic vibe', 'hip hop 2026', 'house mix'];

    const searchQueries = [];
    // До двух авторов вместо одного — иначе вся подборка схлопывается в одно имя
    const shuffledArtists = [...topArtists].sort(() => Math.random() - 0.5);
    searchQueries.push(...shuffledArtists.slice(0, 2));
    searchQueries.push(timeVibes[Math.floor(Math.random() * timeVibes.length)]);
    searchQueries.push(timeVibes[(Math.floor(Math.random() * timeVibes.length) + 1) % timeVibes.length]);

    const SPAM_REGEX = /(сборник|микс|mix|compilation|топ\b|top\b|хиты|hits|лучшее|best of|full album|альбом|дискография|дискотека|20\d\d|100%|\uD83C[\uDF00-\uDFFF]|\uD83D[\uDC00-\uDDFF]|\uD83E[\uDD00-\uDDFF])/i;

    const results = [];
    const seen = new Set();
    const songSeen = [];   // [{ key, tokens }] — одна песня, одна версия
    const quota = new Map(); // «Артист - Песня» / исполнитель → сколько уже взято
    const MAX_PER_ARTIST = 3;

    const songAlready = key => {
      if (!key) return false;
      if (songSeen.some(s => s.key === key)) return true;
      const tok = keyTokens(key);
      if (!tok.length) return false;
      const set = new Set(tok);
      // «розовое вино» ⊂ «элджей федук розовое вино» — та же песня,
      // просто у кого-то в названии остался автор или теги перезалива
      return songSeen.some(s => {
        if (!s.tokens.length) return false;
        const min = Math.min(s.tokens.length, tok.length);
        let hit = 0;
        for (const w of s.tokens) if (set.has(w)) hit++;
        if (min === 1) {
          // Одиночное слово сравниваем только если оно весомое (≥4 букв),
          // иначе «pop» склеило бы разные песни.
          const single = s.tokens.length === 1 ? s.tokens[0] : tok[0];
          return hit === 1 && single.length >= 4;
        }
        return hit / min >= 0.8;
      });
    };

    const quotaKeys = t => {
      const ks = [];
      const a = String(t.artist || '').trim().toLowerCase();
      if (a && a !== 'неизвестный артист') ks.push('a:' + a);
      const m = String(t.title || '').split(/\s+[-–—]\s+/)[0].trim().toLowerCase();
      if (m && m.length >= 3 && m.length <= 60 && /\p{L}{3,}/u.test(m)) ks.push('t:' + m);
      return ks;
    };

    const accept = t => {
      if (!t || !t.id || seen.has(t.id)) return false;
      if (t.duration && (t.duration < 45 || t.duration > 600)) return false; // не короче 45с и не длиннее 10 мин
      if (SPAM_REGEX.test(`${t.title} ${t.artist}`)) return false;           // сборники и спам-заголовки
      const key = songKey(t.title, artistNames);
      if (!key) return false;                                      // в названии нет букв — мусор
      if (songAlready(key)) return false;                          // версии одной песни не плодим
      const ks = quotaKeys(t);
      if (ks.some(k => (quota.get(k) || 0) >= MAX_PER_ARTIST)) return false; // одного автора не забиваем
      seen.add(t.id);
      if (key) songSeen.push({ key, tokens: keyTokens(key) });
      for (const k of ks) quota.set(k, (quota.get(k) || 0) + 1);
      results.push(t);
      return true;
    };

    for (const q of searchQueries) {
      if (results.length >= 16) break;
      try {
        const items = await search(q, 'sc', 25);
        for (const t of items) accept(t);
      } catch {}
    }

    // Если мало результатов из SoundCloud, добираем из YouTube с той же строгой фильтрацией
    if (results.length < 10) {
      for (const q of searchQueries) {
        if (results.length >= 14) break;
        try {
          const items = await search(q, 'yt', 20);
          for (const t of items) accept(t);
        } catch {}
      }
    }

    // Перемешиваем, чтобы порядок не зависел от того, чей запрос пришёл первым
    for (let i = results.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [results[i], results[j]] = [results[j], results[i]];
    }
    const out = results.slice(0, 12);
    if (out.length) { store.trendingCache = { ts: Date.now(), tracks: out }; saveStore(); }
    return out;
  });
  ipcMain.handle('files:import', async (e, mode) => {
    const r = await dialog.showOpenDialog(win, mode === 'folder'
      ? { properties: ['openDirectory'] }
      : { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Аудио', extensions: [...AUDIO_EXT].map(x => x.slice(1)) }] });
    if (r.canceled) return [];
    let files = [];
    for (const p of r.filePaths) { const st = await fsp.stat(p); files = files.concat(st.isDirectory() ? await walk(p) : [p]); }
    const tracks = [];
    for (const f of files.slice(0, 2000)) {
      if (!AUDIO_EXT.has(path.extname(f).toLowerCase())) continue;
      const track=await readLocal(await fsp.realpath(f));
      media.grant(track);
      tracks.push(track);
    }
    return tracks;
  });
  ipcMain.handle('cache:info', async () => {
    let size = 0, count = 0;
    for (const f of audioFiles(CACHE_DIR)) { try { size += (await fsp.stat(path.join(CACHE_DIR, f))).size; count++; } catch {} }
    return { size, count, dir: CACHE_DIR };
  });
  ipcMain.handle('cache:list', () => {
    const saved=new Set(store.downloads);
    return audioFiles(CACHE_DIR).map(f=>f.replace(/\.[^.]+$/, '').replace('_', ':')).filter(id=>saved.has(id));
  });
  ipcMain.handle('cache:lookup', (e, track) => {
    if (!track || !track.id) return null;
    if (track.source === 'local') {
      return track.path && fs.existsSync(track.path) ? { src: mediaUrl(track.path), cached: true } : null;
    }
    const hit = store.downloads.includes(track.id) && cachedFile(track);
    return hit ? { src: mediaUrl(hit), cached: true } : null;
  });
  ipcMain.handle('cache:clear', async () => {
    for (const f of audioFiles(CACHE_DIR)) await fsp.unlink(path.join(CACHE_DIR, f));
    return true;
  });
  ipcMain.handle('cache:download', async (e, track) => {
    access.guard();
    if (!track || !track.id) return { ok: false, error: 'Трек не выбран' };
    if (track.source === 'local') return { ok: false, error: 'Локальный файл уже на диске' };
    store.downloads = Array.isArray(store.downloads) ? store.downloads : [];
    if (!store.downloads.includes(track.id) && !isPremiumActive() && store.downloads.length >= FREE_DOWNLOAD_LIMIT) {
      return { ok: false, limit: true, error: `Лимит Free-версии: ${FREE_DOWNLOAD_LIMIT} скачиваний. Оформите Premium для безлимитного офлайна` };
    }
    try {
      const res = await resolveTrack(track,true);
      if (!res?.src) return { ok: false, error: res?.error || 'Не удалось скачать трек' };
      if (!store.downloads.includes(track.id)) store.downloads.push(track.id);
      saveStore();
      return { ok: true, src: res.src, premium: isPremiumActive(), downloads: store.downloads.length, limit: isPremiumActive() ? 0 : FREE_DOWNLOAD_LIMIT };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });
  ipcMain.handle('support:status', () => supportStatus());
    ipcMain.handle('support:pay-start', (e, amount, plan) => startPaymentFlow(amount, plan));
  ipcMain.handle('support:pay-cancel', () => { stopPaymentServer(); return true; });
  ipcMain.handle('lyrics:ai-check', async (e, track, synced, durationSec) => {
    access.guard();
    await requireAdmin();
    return aiCheckLyrics(track, synced, durationSec);
  });
  ipcMain.handle('lyrics:report', async (e, track, kind, comment, synced, durationSec) => {
    const ai = await aiCheckLyrics(track, synced, durationSec);
    store.moderation = Array.isArray(store.moderation) ? store.moderation : [];
    const report = {
      id: crypto.randomBytes(4).toString('hex'),
      trackId: track?.id || '', title: track?.title || '', artist: track?.artist || '',
      kind: kind === 'timing' ? 'timing' : 'text',
      comment: String(comment || '').slice(0, 500),
      ai, status: 'ai_checked', at: Date.now()
    };
    store.moderation.push(report);
    store.moderation = store.moderation.slice(-200);
    saveStore();
    return { ok: true, reportId: report.id, ai };
  });
  ipcMain.handle('moderation:list', async () => {
    try { await requireAdmin(); }
    catch { return []; } // без живой сессии/прав список просто пуст, а не ошибка в логе
    return Array.isArray(store.moderation) ? store.moderation.slice(-50).reverse() : [];
  });
  ipcMain.handle('moderation:decide', async (e, id, decision) => {
    await requireAdmin();
    const r = (store.moderation || []).find(x => x.id === id);
    if (r) { r.status = decision === 'approved' ? 'approved' : 'rejected'; r.decidedAt = Date.now(); saveStore(); }
    return (store.moderation || []).slice(-50).reverse();
  });
  ipcMain.handle('room:create', () => startRoom(true));
  ipcMain.handle('room:join', async (_, code) => {
    try { return {ok:true,room:await startRoom(false,code)}; }
    catch (err) { return {ok:false,error:err.message}; }
  });
  ipcMain.handle('room:leave', closeRoom);
  ipcMain.handle('room:state-get', () => store.room);
  ipcMain.handle('room:publish', (_, state) => ({ok:!!liveRoom?.publish(state)}));
  ipcMain.handle('room:set-server', (_, url) => {
    if (liveRoom) closeRoom();
    store.settings.roomServerUrl = String(url || '').trim().slice(0,300);
    saveStore();
    return null;
  });
  ipcMain.handle('updater:check', async () => {
    const au = getAutoUpdater();
    if (!au) return { ok: false, current: app.getVersion(), error: 'Модуль обновлений недоступен' };
    if (!app.isPackaged) return { ok: false, current: app.getVersion(), error: 'Автообновление работает в установленной версии Nuk (npm start — dev-режим)' };
    try {
      const r = await au.checkForUpdates();
      return { ok: true, current: app.getVersion(), latest: r?.updateInfo?.version || null };
    } catch (e) {
      return { ok: false, current: app.getVersion(), error: String(e?.message || e) };
    }
  });
  ipcMain.handle('updater:download', async () => {
    const au = getAutoUpdater();
    if (!au || !app.isPackaged) return { ok: false, error: 'Обновление доступно только в установленной версии' };
    try { await au.downloadUpdate(); return { ok: true }; }
    catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  ipcMain.handle('updater:install', async () => {
    const au = getAutoUpdater();
    const candidate=verifiedUpdate;
    if (!candidate || !au || !app.isPackaged) return false;
    await checkInstaller(candidate);
    if (candidate!==verifiedUpdate) return false;
    verifiedUpdate=null;
    au.quitAndInstall(false, true);
    return true;
  });
  ipcMain.handle('ytdlp:update', async () => {
    if (!fs.existsSync(YTDLP)||!await verified(YTDLP)) return installYtdlp(()=>{});
    return (await runYtdlp(['--version'])).trim();
  });
  ipcMain.handle('ytdlp:version', async () => { try { return (await runYtdlp(['--version'])).trim(); } catch { return null; } });
  ipcMain.handle('open:external', (e, url) => shell.openExternal(url));
  ipcMain.handle('open:folder', (e, dir) => dir===CACHE_DIR && shell.openPath(CACHE_DIR));
}

/* ------------------------------------------------------- auto-update
   Работает только в упакованной сборке: electron-updater сверяется с
   GitHub Releases (latest.yml), баннер в UI показывает доступность и прогресс. */
let _autoUpdater = null,verifiedUpdate=null;
function checkInstaller(info) {
  return require('./update-trust').verifyUpdate(info.downloadedFile,require('./trust.json').signer,info.sha512||info.files?.[0]?.sha512);
}
function getAutoUpdater() {
  if (_autoUpdater !== null) return _autoUpdater;
  try { _autoUpdater = require('electron-updater').autoUpdater; } catch { _autoUpdater = false; }
  return _autoUpdater || null;
}

function setupAutoUpdater() {
  const au = getAutoUpdater();
  if (!au || !app.isPackaged) return;
  au.autoDownload = false;          // сначала спрашиваем пользователя (баннер «Обновить»)
  au.allowDowngrade=false;
  au.allowPrerelease=false;
  au.disableDifferentialDownload = true; // The standalone installer ships as a full executable.
  au.autoInstallOnAppQuit = false;  // установка — по кнопке «Перезапустить»
  const send = (type, data = {}) => { if (win && !win.isDestroyed()) win.webContents.send('updater:event', { type, ...data }); };
  au.on('checking-for-update', () => send('checking'));
  au.on('update-available', info => send('available', {
    version: info.version || '',
    releaseNotes: String(info.releaseNotes || '').slice(0, 2000),
    releaseDate: info.releaseDate || ''
  }));
  au.on('update-not-available', info => send('not-available', { version: info.version || '' }));
  au.on('download-progress', p => send('progress', {
    percent: Math.round(p.percent || 0),
    transferred: p.transferred || 0,
    total: p.total || 0
  }));
  au.on('update-downloaded', async info => {
    verifiedUpdate=null;
    try {
      await checkInstaller(info);
      verifiedUpdate=info;
      send('downloaded',{version:info.version});
    } catch {send('error',{message:'Подпись или целостность обновления не подтверждена'});}
  });
  au.on('error', () => { dlog('update failed'); send('error', { message: 'Не удалось проверить обновление' }); });
  au.checkForUpdates().catch(() => {});
  setInterval(() => { au.checkForUpdates().catch(() => {}); }, 4 * 60 * 60 * 1000);
}

/* ---------------------------------------------------------------- window */
function setupYoutubeWebviewSession() {
  const ytSes = session.fromPartition('persist:bliss-yt');
  for (const s of [session.defaultSession,ytSes]) {
    const allow=(wc,permission)=>permission==='clipboard-sanitized-write' && wc===win?.webContents &&
      wc?.getURL()==='bliss://app/renderer/index.html' && !locked;
    s.setPermissionRequestHandler((wc,permission,answer)=>answer(allow(wc,permission)));
    s.setPermissionCheckHandler(allow);
    s.on('will-download',e=>e.preventDefault());
  }
  const cleanUA = (ytSes.getUserAgent() || '')
    .replace(/\s*Electron\/\S+/gi, '')
    .replace(/\s*Bliss\/\S+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (cleanUA) ytSes.setUserAgent(cleanUA);
  ytSes.cookies.set({
    url: 'https://www.youtube.com',
    name: 'SOCS',
    value: 'CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg',
    domain: '.youtube.com',
    path: '/',
    secure: true,
    sameSite: 'lax',
    expirationDate: Math.floor(Date.now() / 1000) + 365 * 86400
  }).catch(() => {});
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 380, minHeight: 620,
    frame: false, backgroundColor: '#000000', show: false,
    title: 'Nuk', icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox:true,webSecurity:true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required'
    }
  });
  win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    if (!boundary.guest(params.src)||params.partition!=='persist:bliss-yt') return event.preventDefault();
    webPreferences.preload = path.join(__dirname, 'yt-bundle.js');
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    Object.assign(webPreferences,{sandbox:true,webSecurity:true,nodeIntegrationInSubFrames:false,nodeIntegrationInWorker:false,allowRunningInsecureContent:false,webviewTag:false});
    webPreferences.autoplayPolicy = 'no-user-gesture-required';
    webPreferences.backgroundThrottling = false;
  });
  win.once('ready-to-show', () => win.show());
  win.on('maximize', () => win.webContents.send('win:state', 'max'));
  win.on('unmaximize', () => win.webContents.send('win:state', 'normal'));
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  for (const key of ['will-navigate','will-redirect']) win.webContents.on(key,e=>e.preventDefault());
  showingBan=access.banned();
  lockProfile();
  if (!locked) win.loadURL('bliss://app/renderer/'+(showingBan?'blocked':'index')+'.html');
  const {powerMonitor}=require('electron');
  powerMonitor.on('lock-screen',lockProfile);
  const idle=setInterval(()=>{
    if (!win.webContents.isCurrentlyAudible() && powerMonitor.getSystemIdleTime()>=900) lockProfile();
  },30000);
  win.once('closed',()=>{clearInterval(idle);powerMonitor.removeListener('lock-screen',lockProfile);});
  const checkAccess=async()=>{
    await access.refresh().catch(()=>{});
    if (showingBan!==access.banned()) accessChanged();
  };
  checkAccess();
  const refreshTimer=setInterval(checkAccess,30000);
  win.once('closed',()=>clearInterval(refreshTimer));
  win.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    console.error('Nuk: page load failed', errorCode);
  });
}

app.on('web-contents-created', (event, contents) => {
  if (contents.getType() === 'webview') {
    contents.setBackgroundThrottling(false);
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    for (const key of ['will-navigate','will-redirect']) contents.on(key,(e,url)=>{
      if (e.isMainFrame!==false && !boundary.guest(e.url||url)) e.preventDefault();
    });
  }
});

app.setAppUserModelId('app.bliss.player');
app.whenReady().then(async () => {
  try { await loadStore(); }
  catch (error) {
    console.error('Nuk store open failed:', error);
    dialog.showErrorBox('Nuk','Не удалось открыть защищённое хранилище. Исходный файл сохранён. Проверьте профиль Windows и доступ к диску.\n\n'+(error?.message || 'Unknown storage error'));
    return app.exit(1);
  }
  store.localFiles.forEach(media.grant);
  setupProtocol();
  setupYoutubeWebviewSession();
  setupIpc();
  createWindow();
  if (!setupMode) setupAutoUpdater();
});
app.on('window-all-closed', () => app.quit());
