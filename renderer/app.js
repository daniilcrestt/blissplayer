import { createCoverRing, createHomeSilk, createPulse, PULSE_MODES } from './visualizer.js';
import { rememberRelease, showRelease } from './release.mjs';
import { createYtEngine } from './yt-engine.js';
import {problemRows,planTiming,stamp} from './timing.mjs';
import { appearanceControls, cloudControls, bindExtras, artwork, backdrop } from './extras.mjs';
import { matchingTracks, personalShelves } from './library.mjs';

const bliss = window.bliss;
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

/* ---------------------------------------------------------------- helpers */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cssUrl = value => {
  try {
    const url=new URL(value);
    if (url.protocol!=='https:' && !(url.protocol==='bliss:' && url.host==='app') &&
        !/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(url.href)) return '';
    // This value is used both in CSSOM and inside double-quoted HTML attributes.
    return `url('${url.href.replace(/['"\\<>`]/g,c=>'%'+c.charCodeAt(0).toString(16)).replace(/&/g,'\\26 ')}')`;
  } catch {return '';}
};
const icon = id => `<svg class="i"><use href="#i-${id}"/></svg>`;
const fmtTime = sec => {
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const fmtBytes = b => {
  if (!b) return '0 Б';
  const u = ['Б', 'КБ', 'МБ', 'ГБ'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
  return (b / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i];
};
const plural = (n, a, b, c) => {
  const m = Math.abs(n) % 100, d = m % 10;
  if (m > 10 && m < 20) return c;
  if (d > 1 && d < 5) return b;
  if (d === 1) return a;
  return c;
};
const trackWord = n => `${n} ${plural(n, 'трек', 'трека', 'треков')}`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const srcBadge = t => t.source === 'yt' ? '<span class="badge">YT</span>' : t.source === 'sc' ? '<span class="badge">SC</span>' : '<span class="badge local">FILE</span>';
let indexedLikes, likedIds;
function isLiked(id) {
  if (indexedLikes!==state.store.likes) {
    indexedLikes=state.store.likes;
    likedIds=new Set(indexedLikes.map(t=>t.id));
  }
  return likedIds.has(id);
}
const isCached = id => state.cachedIds.has(id);
// Electron оборачивает ошибки IPC в «Error invoking remote method …» — убираем
const ipcErr = e => String(e?.message || '').replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '') || 'Неизвестная ошибка';

/* ------------------------------------------------------- accounts helpers */
function avaHtml(user, cls = '') {
  if (user && user.avatar) return `<span class="pf-ava ${cls}" style="background-image:${cssUrl(user.avatar)}"></span>`;
  if (user) return `<span class="pf-ava ${cls}">${esc(String(user.name || '?').trim()[0] || '?').toUpperCase()}</span>`;
  return `<span class="pf-ava ${cls} guest">${icon('user')}</span>`;
}
const acct = () => state.store.accounts || {};
const accountKey=()=>acct().discord?.user?.id||'guest';
const pinnedIds = () => (Array.isArray(state.store.pinned) ? state.store.pinned : []);
function remotePlaylists() {
  const remote = state.store.remote || {};
  const out = [];
  for (const svc of ['yt', 'sc']) for (const pl of (remote[svc] && remote[svc].playlists) || []) out.push(pl);
  return out;
}
const findRemote = id => remotePlaylists().find(p => p.id === id) || null;
async function reloadStore() {
  try {
    const fresh = await bliss.store.get();
    if (!fresh || typeof fresh !== 'object') return;
    // The open equalizer edits this same object during asynchronous library refreshes.
    if (winEq && fresh.settings && state.store.settings?.eq) fresh.settings.eq = state.store.settings.eq;
    Object.assign(state.store, fresh);
    applyTheme(state.store.settings?.theme);
    if (!isAdmin() && $('#modal .lyrics-ai-box, #ly-edit-save')) closeModal();
    refreshLyricActions();
    applyPerformanceMode();
    applyRate(state.store.settings?.playbackRate || 1, false);
  } catch {}
}
function plCardHtml(pl, withBadge = false) {
  const tracks = pl.tracks || [];
  const cov = pl.cover || (tracks.find(t => t.cover) || {}).cover || '';
  const badge = withBadge ? `<span class="badge">${pl.svc === 'yt' ? 'YT' : 'SC'}</span> ` : '';
  return `<div class="pl-card" data-open-pl="${esc(pl.id)}">
    ${cov ? `<div class="lib-thumb" style="width:56px;height:56px;background-image:${cssUrl(cov)}"></div>` : stackImgHtml(tracks, 'stack')}
    <div class="grow"><b>${esc(pl.title)}</b><small>${badge}${trackWord(tracks.length)}</small></div>
    <button class="play-btn" data-play-pl="${esc(pl.id)}" title="Играть">${icon('play')}</button>
  </div>`;
}

function toast(msg, ms = 2400) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), ms);
}

function coverHtml(cover, cls = '', fallbackIcon = 'disc') {
  if (cover) return `<div class="${cls}" style="background-image:${cssUrl(cover)}"></div>`;
  return `<div class="${cls} cover-ph">${icon(fallbackIcon)}</div>`;
}

function setCoverEl(el, cover, fallbackIcon = 'disc') {
  if (!el) return;
  if (cover) {
    el.classList.remove('cover-ph');
    el.style.backgroundImage = cssUrl(cover);
    el.innerHTML = '';
  } else {
    el.classList.add('cover-ph');
    el.style.backgroundImage = '';
    el.innerHTML = icon(fallbackIcon);
  }
}

/* ------------------------------------------------------------------- eq */
const EQ_FREQS = globalThis.BlissWindowsEQ.bands;
const EQ_LABELS = EQ_FREQS.map(f=>f>=1000?f/1000+'k':String(f));
const EQ_PRESETS = [
  { id: 'flat', name: 'Ровный', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'bass', name: 'Басы', gains: [6, 5, 4, 2, 0, 0, 0, 1, 2, 2] },
  { id: 'vocal', name: 'Вокал', gains: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1] },
  { id: 'rock', name: 'Рок', gains: [4, 3, 1, -1, -2, -1, 1, 3, 4, 4] },
  { id: 'electronic', name: 'Электро', gains: [5, 4, 1, 0, -2, 1, 0, 2, 4, 5] },
  { id: 'night', name: 'Ночь', gains: [2, 3, 1, 0, 0, -1, -2, -3, -4, -5] },
  { id: 'bright', name: 'Яркость', gains: [-1, -1, 0, 0, 1, 2, 3, 4, 5, 5] }
];
const QUICK_SEARCHES = ['The Weeknd', 'phonk 2026', 'synthwave', 'Miyagi', 'lo-fi chill', 'electronic'];
for(const preset of EQ_PRESETS) preset.gains=globalThis.BlissWindowsEQ.expand(preset.gains);

function parseTimeInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(':').map(p => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some(p => !/^\d+$/.test(p))) return null;
  const nums = parts.map(Number);
  return nums.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : nums[0] * 60 + nums[1];
}

/* ------------------------------------------------------------------ state */
const audio = $('#audio');
const state = {
  store: {
    installed: false,
    likes: [],
    history: [],
    playlists: [],
    localFiles: [],
    settings: { volume: 0.8, eq: { enabled: false, preset: 'flat', gains: Array(EQ_FREQS.length).fill(0) }, sources: { yt: true, sc: true }, lyricsOpen: true, autoWave: true, ytWebview: true, pulseMode: 0, offsets: {}, lyricEdits: {}, audioQuality: 'max', roomServerUrl: '' }
  },
  backend: 'audio', // 'audio' | 'yt'
  route: 'home',
  playlistId: null,
  libTab: 'playlists',
  panelOpen: false,
  panelTab: 'lyrics',
  queue: [],
  origQueue: [],
  index: -1,
  current: null,
  shuffle: false,
  repeat: 'off', // 'off' | 'all' | 'one'
  wave: false,
  waveLoading: false,
  muted: false,
  prevVol: 0.8,
  loadToken: 0,
  cachedIds: new Set(),
  ytFailedIds: new Set(),
  autoSourceTried: new Set(),
  linkOfferUrl: '',
  trending: [],
  trendingLoading: false,
  trendingErr: '',
  acctBusy: '', // 'in:discord' | 'sync:google' | …
  searchQuery: '',
  searchSource: 'all',
  searchResults: [],
  searchLoading: false,
  searchErr: '',
  lyricsCache: new Map(),
  lyricsData: null,
  lyricsLoading: false,
  lyricsTrackId: null,
  activeLyricIdx: -1,
  npLyricsOpen: false,
  roomApplying: false,
  roomMeId: '',
  roomBound: false,
  sleep: { mode: 0, endAt: 0, timer: null, interval: null },
  setupScene: null,
  homeSilk: null,
  coverRing: null,
  pulse: null,
  pulseOpen: false,
  pulseMode: 0,
  seeking: false,
  popType: null,
  listContexts: {},
  currentTracksMap: new Map(),
  selTracks: new Set(),
  selAnchor: null,
  closedFolders: new Set(),
  setupProgressBound: false
};

/* ---------------------------------------------------------- audio engine */
let audioCtx = null, mediaSrc = null, eqFilters = [], analyser = null;
let freqBuf = null, waveBuf = null, smoothLevel = 0;

const winEq = globalThis.BlissWindowsEQ;
let lastEqWarning = -Infinity;
const makeGraph = () => winEq?.create({
  isPlaying: () => state.backend === 'audio' && !audio.paused,
  onError(error) {
    console.warn('Nuk EQ', error);
    if (state.store.settings.eq?.enabled && performance.now() - lastEqWarning > 5000) {
      toast('Не удалось подключить эквалайзер к аудиоустройству');
      lastEqWarning = performance.now();
    }
  }
});

const ytEngine = createYtEngine($('#yt-webview'), {
  async onEqError() {
    const token = state.loadToken;
    const track = state.current;
    const valid = () => token === state.loadToken && state.backend === 'yt' &&
      state.current?.id === track?.id && state.store.settings.eq?.enabled;
    if (!track || !valid()) return;
    toast('Эквалайзер YouTube недоступен. Подключаем аудиодорожку…');
    try {
      const result = await bliss.resolve(track);
      if (!valid()) return;
      if (!result?.src) throw Error('No audio source');
      const start = { pos: ytEngine.currentTime, playing: ytEngine.wantsPlayback };
      ytEngine.stop();
      state.backend = 'audio';
      ensureAudioGraph();
      await loadAudioSource(result.src, start);
    } catch {
      if (token === state.loadToken && state.store.settings.eq?.enabled)
        toast('Не удалось подключить аудиодорожку с эквалайзером');
    }
  },
  onPlay() {
    if (state.backend !== 'yt') return;
    publishRoomState();
  },
  onPause() {
    if (state.backend !== 'yt') return;
    publishRoomState();
    document.body.classList.remove('playing');
    updateHeroWaveLabel();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
  },
  onWaiting() {
    if (state.backend !== 'yt') return;
    document.body.classList.remove('playing');
    document.body.classList.add('loading');
  },
  onPlaying() {
    if (state.backend !== 'yt') return;
    document.body.classList.remove('loading');
    document.body.classList.add('playing');
    highlightCurrentRows();
    updateHeroWaveLabel();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
  },
  onTimeUpdate() {
    if (state.backend !== 'yt') return;
    updateProgressUI();
    syncLyricTime();
  },
  onEnded() {
    if (state.backend !== 'yt') return;
    playNext(true);
  },
  async onError(reason) {
    if (state.backend !== 'yt' || !state.current) return;
    const track = state.current;
    state.ytFailedIds.add(track.id);
    const token=state.loadToken;
    const start={pos:ytEngine.currentTime,playing:ytEngine.wantsPlayback};
    ytEngine.stop();
    state.backend='audio';
    try {
      const stream=await bliss.resolve(track);
      if(token!==state.loadToken) return;
      if(!stream?.src) throw Error(stream?.error || reason || 'Поток недоступен');
      ensureAudioGraph();
      await loadAudioSource(stream.src,start);
    } catch(e) {
      if(token===state.loadToken) {
        document.body.classList.remove('playing');
        if(!await autoFallback(track,token,start)) toast(ipcErr(e));
      }
    } finally { if(token===state.loadToken) document.body.classList.remove('loading'); }
  }
});

const desktopGraph=makeGraph();
function curTime() {
  return state.backend === 'yt' ? ytEngine.currentTime : (audio.currentTime || 0);
}

function curDuration() {
  if (state.backend === 'yt') {
    return ytEngine.duration > 0 ? ytEngine.duration : (state.current?.duration || 0);
  }
  return (isFinite(audio.duration) && audio.duration > 0) ? audio.duration : (state.current?.duration || 0);
}

function isPaused() {
  return state.backend === 'yt' ? ytEngine.paused : audio.paused;
}

function pausePlayback() {
  if (state.backend === 'yt') ytEngine.pause();
  else audio.pause();
}

function seekTo(sec) {
  const dur = curDuration();
  if (!state.current || dur <= 0) return;
  const target = Math.max(0, Math.min(dur, Number(sec) || 0));
  if (state.backend === 'yt') {
    ytEngine.seek(target);
  } else if (isFinite(audio.duration) && audio.duration > 0) {
    audio.currentTime = Math.min(audio.duration, target);
  }
  updateProgressUI();
  syncLyricTime();
  publishRoomState();
}

function ensureAudioGraph() {
  if (desktopGraph) {
    desktopGraph.set(state.store.settings.eq);
    const next = desktopGraph.attach(audio);
    if (next && next !== analyser) {
      analyser = next;
      freqBuf = new Uint8Array(next.frequencyBinCount);
      waveBuf = new Uint8Array(next.fftSize);
    }
    return;
  }
  if (audioCtx) {
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audioCtx = new AC();
  mediaSrc = audioCtx.createMediaElementSource(audio);
  eqFilters = EQ_FREQS.map((freq, i) => {
    const f = audioCtx.createBiquadFilter();
    f.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
    f.frequency.value = freq;
    f.Q.value = i === 0 || i === EQ_FREQS.length - 1 ? 0.7 : 1.4;
    f.gain.value = 0;
    return f;
  });
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.8;
  freqBuf = new Uint8Array(analyser.frequencyBinCount);
  waveBuf = new Uint8Array(analyser.fftSize);

  let node = mediaSrc;
  for (const f of eqFilters) { node.connect(f); node = f; }
  node.connect(analyser);
  analyser.connect(audioCtx.destination);
  applyEq();
}

function applyEq() {
  const eq = state.store.settings.eq || { enabled: false, gains: Array(EQ_FREQS.length).fill(0) };
  const summary = $('#eq-summary');
  if (summary) summary.textContent = eqSummary(eq);
  ytEngine.setEq(eq);
  desktopGraph?.set(eq);
  if (desktopGraph && eq.enabled && state.backend === 'audio' && !audio.paused) ensureAudioGraph();
  if (!eqFilters.length) return;
  eqFilters.forEach((f, i) => {
    const g = eq.enabled ? (Number(eq.gains?.[i]) || 0) : 0;
    f.gain.value = Math.max(-12, Math.min(12, g));
  });
}

const silentSpectrum = new Uint8Array(256), silentWave = new Uint8Array(512).fill(128);
let _freqCacheAt = 0, _freqCacheVal = null;
function getFreq() {
  const nowMs = performance.now();
  if (_freqCacheVal && nowMs - _freqCacheAt < 20) return _freqCacheVal; // несколько вызовов за кадр — один анализ вместо трёх
  const result = getFreqRaw();
  _freqCacheAt = nowMs;
  _freqCacheVal = result;
  return result;
}
function getFreqRaw() {
  if (state.backend === 'yt') return ytEngine.getFreq();
  if (!analyser || audio.paused) {
    smoothLevel *= 0.9;
    return { data: silentSpectrum, level: smoothLevel };
  }
  analyser.getByteFrequencyData(freqBuf);
  let bass = 0, mid = 0;
  for (let i = 1; i <= 14; i++) bass += freqBuf[i];
  for (let i = 15; i <= 50; i++) mid += freqBuf[i];
  const raw = Math.min(1, ((bass / 14) * 0.72 + (mid / 36) * 0.28) / 210);
  smoothLevel += (raw - smoothLevel) * 0.25;
  return { data: freqBuf, level: smoothLevel };
}

function getWave() {
  if (state.backend === 'yt') return ytEngine.getWave();
  if (!analyser) return silentWave;
  analyser.getByteTimeDomainData(waveBuf);
  return waveBuf;
}

/* Сессия: очередь/позиция/скорость переживают перезапуск (продолжить с того же места). */
let sessionSaveTimer = null;
function captureSession() {
  if (!state.current || !state.queue.length) return;
  state.store.session = {
    queue: state.queue.map(stripTrack),
    index: state.index,
    position: curTime(),
    savedAt: Date.now()
  };
  save('session');
}
function captureSessionSoon() {
  clearTimeout(sessionSaveTimer);
  sessionSaveTimer = setTimeout(captureSession, 400);
}
function restoreSession() {
  const s = state.store.session;
  if (!s || !Array.isArray(s.queue) || !s.queue.length || state.current) return;
  const idx = Math.max(0, Math.min(Number(s.index) || 0, s.queue.length - 1));
  state.origQueue = s.queue.slice();
  state.queue = s.queue.slice();
  state.index = idx;
  state.shuffle = false;
  loadAndPlay(state.queue[idx], { pos: Number(s.position) || 0, playing: false });
}
setInterval(() => {
  const playing = state.backend === 'yt' ? !ytEngine.paused : !audio.paused;
  if (state.current && playing) captureSession();
}, 10000);
window.addEventListener('beforeunload', () => captureSession());

const SPEED_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
function syncSpeedButtons() {
  const r = state.playbackRate || 1;
  $$('[data-ctl="speed"]').forEach(b => {
    ($('[data-rate]', b) || b).textContent = r + 'x';
    b.classList.toggle('on', r !== 1);
  });
}
function applyRate(rate, persist = true) {
  const r = SPEED_RATES.includes(rate) ? rate : 1;
  state.playbackRate = r;
  try { audio.playbackRate = r; } catch {}
  if (state.backend === 'yt') ytEngine.setRate?.(r);
  if (persist) { state.store.settings.playbackRate = r; saveSettings(); }
  syncSpeedButtons();
}
function cycleSpeed() {
  const i = SPEED_RATES.indexOf(state.playbackRate || 1);
  const next = SPEED_RATES[(i + 1) % SPEED_RATES.length];
  applyRate(next);
  toast(`Скорость: ${next}x`);
}
function setLyricLineTiming(idx) {
  const d = state.lyricsData;
  if (!d?.synced || !Number.isInteger(idx) || idx < 0 || idx >= d.synced.length || !state.current) return;
  let t = curTime();
  const prev = idx > 0 ? Number(d.synced[idx - 1]?.t) || 0 : 0;
  const nextT = idx + 1 < d.synced.length ? Number(d.synced[idx + 1]?.t) : curDuration();
  if (isFinite(nextT) && nextT > 0) t = Math.min(t, Math.max(prev + 0.05, nextT - 0.05));
  t = Math.max(prev + 0.05, t);
  d.synced[idx].t = +t.toFixed(2);
  d.aligned = true; // ручная правка замораживает авто-рефит
  const trackId = lyricKey();
  state.store.settings.lyricEdits = state.store.settings.lyricEdits || {};
  let arr = state.store.settings.lyricEdits[trackId];
  if (!Array.isArray(arr) || arr.length !== d.synced.length) arr = d.synced.map(l => Number(l.t) || 0);
  arr[idx] = +t.toFixed(2);
  state.store.settings.lyricEdits[trackId] = arr;
  syncLyricTime._edits = arr;
  saveSettings();
  state.activeLyricIdx = -1;
  syncLyricTime();
  toast('Тайминг строки сохранён');
}

function notifyPresence() {
  const t = state.current;
  if (!t) { bliss.presence?.update(null); return; }
  const paused = state.backend === 'yt' ? !!ytEngine.paused : audio.paused;
  bliss.presence?.update({ title: t.title || '', artist: t.artist || '', album: t.album || '', duration: curDuration(), position: curTime(), paused });
}

/* ----------------------------------------------------------- persistence */
function save(key) {
  if (key==='likes') indexedLikes=null;
  bliss.store.set(key, state.store[key],accountKey()).catch(() => {});
}
function saveSettings() { save('settings'); }

/* Производительность: auto — замер кадра на старте, low — упрощённые анимации, full — без ограничений. */
let perfAutoLow = null, perfDetecting = false;
function applyPerformanceMode() {
  const mode = state.store.settings?.performance || 'auto';
  if (mode === 'low') { document.body.classList.add('lowperf'); return; }
  if (mode === 'full') { document.body.classList.remove('lowperf'); return; }
  if (perfAutoLow !== null) { document.body.classList.toggle('lowperf', perfAutoLow); return; }
  if (perfDetecting) return;
  perfDetecting = true;
  let frames = 0, acc = 0, last = performance.now();
  const step = now => {
    const d = now - last; last = now;
    if (d < 100) { acc += d; frames++; }
    if (frames >= 90) {
      perfAutoLow = acc / frames > 24;
      if (perfAutoLow) document.body.classList.add('lowperf');
      return;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

async function refreshCachedIds() {
  try { state.cachedIds = new Set(await bliss.cache.list()); } catch {}
}

function pushHistory(track) {
  if (!track || !track.id) return;
  const clean = stripTrack(track);
  state.store.history = [clean, ...state.store.history.filter(t => t.id !== clean.id)].slice(0, 120);
  save('history');
}

function stripTrack(t) {
  const o = { id: t.id, source: t.source, title: t.title, artist: t.artist, duration: t.duration || 0, cover: t.cover || '' };
  if (t.url) o.url = t.url;
  if (t.path) o.path = t.path;
  return o;
}

function toggleLike(track) {
  if (!track) return;
  const idx = state.store.likes.findIndex(t => t.id === track.id);
  if (idx >= 0) {
    state.store.likes.splice(idx,1);
    toast('Убрано из любимого');
  } else {
    state.store.likes.unshift(stripTrack(track));
    toast('Добавлено в любимое');
  }
  save('likes');
  syncLikeButtons();
  renderSideLib();
  if (state.route === 'library' && ['likes','playlists'].includes(state.libTab)) renderView();
  if (state.route === 'playlist' && (state.playlistId === 'likes' || getPlaylistObj(state.playlistId)?.smart)) renderView();
}

function syncLikeButtons() {
  const curLiked = state.current && isLiked(state.current.id);
  $('#pl-like')?.classList.toggle('liked', !!curLiked);
  $('#pulse-like')?.classList.toggle('liked', !!curLiked);
  $$('[data-like-id]').forEach(btn => {
    btn.classList.toggle('liked', isLiked(btn.dataset.likeId));
  });
}

/* -------------------------------------------------------- media session */
function updateMediaSession(track) {
  if (!('mediaSession' in navigator) || !track) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || '',
      artist: track.artist || '',
      artwork: track.cover && /^https?:/.test(track.cover) ? [{ src: track.cover, sizes: '512x512', type: 'image/jpeg' }] : []
    });
    navigator.mediaSession.setActionHandler('play', () => togglePlay());
    navigator.mediaSession.setActionHandler('pause', () => togglePlay());
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrev());
    navigator.mediaSession.setActionHandler('nexttrack', () => playNext(false));
    navigator.mediaSession.setActionHandler('seekto', d => {
      if (typeof d.seekTime === 'number') seekTo(d.seekTime);
    });
  } catch {}
}

/* -------------------------------------------------------------- playback */
function shuffleArr(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function playQueue(tracks, startIdx = 0, { wave = false } = {}) {
  if (!tracks || !tracks.length) return;
  const list = tracks.map(stripTrack);
  state.wave = wave;
  document.body.classList.toggle('wave', wave);
  state.origQueue = list.slice();
  const chosen = list[Math.max(0, Math.min(startIdx, list.length - 1))];
  if (state.shuffle && !wave) {
    const rest = list.filter((_, i) => i !== startIdx);
    state.queue = [chosen, ...shuffleArr(rest)];
    state.index = 0;
  } else {
    state.queue = list;
    state.index = Math.max(0, Math.min(startIdx, list.length - 1));
  }
  await loadAndPlay(state.queue[state.index]);
}

function updateDownloadStatusUI() {
  const t = state.current;
  for (const el of [$('#pl-dl-pill'), $('#pulse-dl-pill')]) {
    if (!el) continue;
    if (!t) {
      el.hidden = true;
      continue;
    }
    const cached = isCached(t.id);
    if (state.backend === 'yt' && cached) {
      el.hidden = false;
      el.className = 'dl-pill offline';
      el.textContent = 'YT · сохранено оффлайн';
    } else if (state.backend === 'yt') {
      el.hidden = false;
      el.className = 'dl-pill live';
      el.textContent = 'YT WebView';
    } else if (t.source !== 'local' && cached) {
      el.hidden = false;
      el.className = 'dl-pill offline';
      el.textContent = 'Оффлайн';
    } else {
      el.hidden = true;
    }
  }
}


async function playSoundCloudHls(src,roomStart,token) {
  const {default:Hls}=await import('../node_modules/hls.js/dist/hls.light.mjs');
  if(token!==state.loadToken) return;
  if(!Hls.isSupported()) throw Error('HLS не поддерживается');
  const player=state.hlsPlayer=new Hls({
    enableWorker:false,maxBufferLength:24,startPosition:Math.max(0,roomStart?.pos||0),
    xhrSetup(xhr,target){
      const u=new URL(target);
      if(u.protocol!=='https:' || u.username || u.password || u.port ||
        !(u.hostname==='playback.media-streaming.soundcloud.cloud' || u.hostname.endsWith('.sndcdn.com')))
        throw Error('Недопустимый источник SoundCloud');
    }
  });
  const current=()=>state.hlsPlayer===player && token===state.loadToken;
  player.on(Hls.Events.ERROR,(_,error)=>{
    if(!error.fatal || !current()) return;
    state.hlsPlayer=null;
    player.destroy();
    document.body.classList.remove('loading','playing');
    toast('Не удалось воспроизвести поток SoundCloud');
  });
  try {
    await new Promise(resolve=>{
      player.once(Hls.Events.DESTROYING,resolve);
      player.once(Hls.Events.MEDIA_ATTACHED,resolve);
      player.attachMedia(audio);
    });
    if(!current()) return;
    player.loadSource(src);
    if(roomStart?.playing!==false) await audio.play();
    return current();
  } catch(e) {
    if(!current()) return;
    state.hlsPlayer=null;
    player.destroy();
    throw e;
  }
}

async function loadAudioSource(src, roomStart) {
  audio.src = src;
  if (roomStart?.playing === false) audio.load();
  if (roomStart?.pos > 0) audio.currentTime = roomStart.pos;
  if (roomStart?.playing !== false) await audio.play();
}

function prefetchNext(){
  const next=state.queue?.[state.index+1];
  if(!next||next.source==='local'||isCached(next.id)||state.repeat==='one') return;
  if(next.source==='yt'&&state.backend!=='yt') ytEngine.warm?.(String(next.id).replace(/^yt:/,''));
  bliss.resolve(next).catch(()=>{});
}

function normKey(s){
  return String(s||'').toLowerCase().replace(/\(.*?\)|\[.*?\]/g,' ')
    .replace(/[^\p{L}\p{N} ]+/gu,' ').replace(/\s+/g,' ').trim();
}
async function alternateSource(track){
  if(!track||!['yt','sc'].includes(track.source)) return null;
  const other=track.source==='yt'?'sc':'yt';
  const q=[track.artist,track.title].filter(Boolean).join(' ').trim();
  if(!q) return null;
  const rows=await bliss.search(q,other).catch(()=>[]);
  if(!Array.isArray(rows)) return null;
  const tt=normKey(track.title), ta=normKey(track.artist);
  let best=null, bestScore=0;
  for(const r of rows){
    if(!r?.id||r.id===track.id) continue;
    const rt=normKey(r.title), ra=normKey(r.artist);
    let score=0;
    if(tt&&rt&&(rt===tt||rt.includes(tt)||tt.includes(rt))) score+=3;
    if(ta&&ra&&(ra===ta||ra.includes(ta)||ta.includes(ra))) score+=2;
    if(track.duration&&r.duration){
      const d=Math.abs(track.duration-r.duration);
      score+=d<=3?3:d<=8?1:-2;
    }
    if(score>bestScore){bestScore=score;best=r;}
  }
  return bestScore>=5?best:null;
}
async function autoFallback(track,token,start){
  (state.autoSourceTried??=new Set());
  if(state.autoSourceTried.has(track.id)) return false;
  state.autoSourceTried.add(track.id);
  const alt=await alternateSource(track).catch(()=>null);
  if(!alt||token!==state.loadToken) return false;
  state.autoSourceTried.add(alt.id);
  toast('Источник недоступен — включаю версию с другого сервиса');
  await loadAndPlay(alt,start);
  return true;
}

const linkRe=/^https:\/\/(?:[\w-]+\.)?(?:youtube\.com|youtu\.be|soundcloud\.com)\//i;
function showLinkOffer(url){
  if(!url||!linkRe.test(url)) return;
  state.linkOfferUrl=url;
  const el=$('#link-offer');
  if(!el) return;
  $('#link-offer-text').textContent=url.includes('soundcloud')
    ? 'Ссылка SoundCloud — добавить в Nuk?'
    : 'Ссылка YouTube — добавить в Nuk?';
  el.hidden=false;
}
function hideLinkOffer(){
  const el=$('#link-offer');
  if(el) el.hidden=true;
}
async function playLinked(enqueue){
  const url=state.linkOfferUrl;
  hideLinkOffer();
  const t=await bliss.lookupLink(url).catch(()=>null);
  if(!t){toast('Не удалось распознать ссылку');return;}
  if(!state.queue.length||!state.current){playQueue([t],0);return;}
  addToQueue(t,true);
  if(enqueue) prefetchNext();
  else await playNext(false);
}

async function loadAndPlay(track, roomStart = null) {
  if (!track) return;
  const token = ++state.loadToken;
  state.backend='pending';
  state.hlsPlayer?.destroy();
  state.hlsPlayer=null;
  ytEngine.stop();
  audio.pause();
  document.body.classList.remove('playing');
  if (audio.hasAttribute('src')) {
    audio.removeAttribute('src');
    audio.load();
  }
  state.current = track;
  state.currentTracksMap.set(track.id, track);
  document.body.classList.remove('no-track');
  document.body.classList.add('loading');
  updatePlayerChrome();
  highlightCurrentRows();
  if (state.panelOpen && state.panelTab !== 'lyrics') renderPanel();
  fetchLyricsFor(track);
  updateMediaSession(track);
  notifyPresence();
  captureSessionSoon();

  try {
    const cached = track.source==='local'||isCached(track.id) ? await bliss.cache.lookup(track).catch(()=>null) : null;
    if (token !== state.loadToken) return;

    if (cached && cached.src) {
      state.backend = 'audio';
      ensureAudioGraph();
      if (track.source !== 'local') state.cachedIds.add(track.id);
      await loadAudioSource(cached.src, roomStart);
      if (token !== state.loadToken) return;
      pushHistory(track);
      document.body.classList.remove('loading');
      updateDownloadStatusUI();
      highlightCurrentRows();
      prefetchNext();
      return;
    }

    if (track.source === 'yt' && state.store.settings.ytWebview !== false) {
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch {}
      state.backend = 'yt';
      state.ytFailedIds.delete(track.id);
      const vid = String(track.id).replace(/^yt:/, '');
      ytEngine.setVolume(audio.volume, state.muted);
      ytEngine.setEq(state.store.settings.eq);
      ytEngine.load(vid, { startAt: roomStart?.pos || 0, autoplay: roomStart?.playing ?? true });
      pushHistory(track);
      updateDownloadStatusUI();
      highlightCurrentRows();
      prefetchNext();
      return;
    }

    const res = await bliss.resolve(track);
    if (token !== state.loadToken) return;
    state.backend = 'audio';
    ensureAudioGraph();
    if (!res || !res.src) throw new Error(res?.error || 'Не удалось получить поток');
    if(res.hls) {
      if(!await playSoundCloudHls(res.src,roomStart,token)){
        if(token===state.loadToken) await autoFallback(track,token,roomStart);
        return;
      }
    } else await loadAudioSource(res.src, roomStart);
    if (token !== state.loadToken) return;
    pushHistory(track);
    document.body.classList.remove('loading');
    updateDownloadStatusUI();
    highlightCurrentRows();
    prefetchNext();
  } catch (e) {
    if (token !== state.loadToken) return;
    document.body.classList.remove('loading');
    document.body.classList.remove('playing');
    updateDownloadStatusUI();
    if(state.backend==='pending') state.backend='audio';
    if(!await autoFallback(track,token,roomStart)) toast(ipcErr(e), 3500);
  }
}

function profileKey(){
  return (state.store.settings.eqDevice||'default')+'/all';
}
function profileFor(){
  const s=state.store.settings;
  return s.eqProfiles?.[profileKey()] ?? s.eqProfiles?.['default/all'] ?? s.eq;
}
function loadSoundProfile(){
  const s=state.store.settings;
  s.eq=structuredClone(profileFor());
  applyEq();
  syncControlStates();
  const pop=document.querySelector('.pop-eq')?.parentElement;
  if(pop) renderEqPop(pop);
}
async function togglePlay() {
  if(state.backend==='pending') return;
  if (!state.current) {
    if (state.queue.length) return loadAndPlay(state.queue[Math.max(0, state.index)]);
    return startWave();
  }
  if (state.backend === 'yt') {
    if (ytEngine.paused) ytEngine.play();
    else ytEngine.pause();
    publishRoomState();
    notifyPresence();
    captureSession();
    return;
  }
  ensureAudioGraph();
  if (audio.paused) {
    const token=state.loadToken;
    try { await audio.play(); } catch (e) { if(token===state.loadToken && e.name!=='AbortError') toast(ipcErr(e)); }
  } else {
    audio.pause();
  }
  publishRoomState();
}

async function playPrev() {
  if (!state.current) return;
  if (curTime() > 3) {
    seekTo(0);
    return;
  }
  if (state.index > 0) {
    state.index--;
    await loadAndPlay(state.queue[state.index]);
  } else if (state.repeat === 'all' && state.queue.length) {
    state.index = state.queue.length - 1;
    await loadAndPlay(state.queue[state.index]);
  } else {
    seekTo(0);
  }
}

async function playNext(auto = false) {
  if (auto && state.store.room?.role === 'guest') return;
  if (auto && state.sleep.mode === 'track') {
    clearSleep();
    pausePlayback();
    toast('Таймер сна: трек завершён');
    return;
  }
  if (auto && state.repeat === 'one' && state.current) {
    if (state.backend === 'yt' && isCached(state.current.id)) {
      await loadAndPlay(state.current);
      return;
    }
    seekTo(0);
    if (state.backend === 'yt') ytEngine.play();
    else audio.play().catch(() => {});
    return;
  }
  if (state.index + 1 < state.queue.length) {
    state.index++;
    await loadAndPlay(state.queue[state.index]);
    return;
  }
  if (state.repeat === 'all' && state.queue.length) {
    state.index = 0;
    await loadAndPlay(state.queue[0]);
    return;
  }
  if (state.wave || state.store.settings.autoWave) {
    const token = state.loadToken;
    const added = await extendWave(state.current);
    if (token !== state.loadToken) return;
    if (added) {
      state.index++;
      await loadAndPlay(state.queue[state.index]);
      return;
    }
  }
  if (!auto) toast('Конец очереди');
  if (auto) {
    document.body.classList.remove('playing');
    pausePlayback();
    seekTo(0);
  }
}

async function startWave(seedTrack = null) {
  if (state.waveLoading) return;
  const token = state.loadToken;
  state.waveLoading = true;
  document.body.classList.add('loading');
  try {
    const enabled=state.store.settings.sources || {};
    let seed = seedTrack;
    if (!seed) {
      const pool = [...state.store.likes, ...state.store.history].filter(t => (t.source === 'sc' || t.source === 'yt') && enabled[t.source]!==false);
      if (pool.length) seed = pool[Math.floor(Math.random() * Math.min(pool.length, 15))];
    }
    if (!seed && enabled.sc!==false) {
      if (!state.trending.length) await loadTrending();
      if (token !== state.loadToken) return;
      if (state.trending.length) seed = state.trending[Math.floor(Math.random() * state.trending.length)];
    }
    if (!seed) {
      const fallback = state.store.localFiles;
      if (fallback.length) {
        toast('Запускаю поток из локальных файлов');
        return playQueue(shuffleArr(fallback), 0, { wave: true });
      }
      throw new Error('Добавь треки или проверь подключение');
    }
    // Start the seed immediately; only append suggestions to this queue.
    const playback = playQueue([seed], 0, { wave: true });
    const queue = state.queue;
    const related = seed.source === 'yt' || seed.source === 'sc'
      ? bliss.related(seed) : seed.artist ? bliss.search(seed.artist, 'all') : Promise.resolve([]);
    const [, rows] = await Promise.all([playback, related.catch(() => [])]);
    if (state.queue !== queue || !Array.isArray(rows)) return;
    const seen = new Set(queue.map(t => t.id));
    const extra = rows.filter(t => t?.id && !seen.has(t.id) && seen.add(t.id)).map(stripTrack);
    if (!extra.length) return;
    queue.push(...extra);
    state.origQueue.push(...extra);
    prefetchNext();
    publishRoomState();
    if (state.panelOpen && state.panelTab === 'queue') renderPanel();
  } catch (e) {
    document.body.classList.remove('loading');
    toast(e?.message || 'Не удалось запустить волну');
  } finally {
    state.waveLoading = false;
  }
}

async function extendWave(seed) {
  if (state.waveLoading || !seed) return false;
  if (seed.source !== 'yt' && seed.source !== 'sc') return false;
  state.waveLoading = true;
  try {
    const queue = state.queue;
    const rel = await bliss.related(seed);
    if (state.queue !== queue || state.current !== seed) return false;
    const seen = new Set(state.queue.map(t => t.id));
    for (const h of state.store.history.slice(0, 15)) seen.add(h.id);
    const fresh = (rel || []).filter(t => t && !seen.has(t.id) && seen.add(t.id)).slice(0, 15);
    if (fresh.length) {
      state.queue.push(...fresh);
      state.origQueue.push(...fresh);
      publishRoomState();
      if (state.panelOpen && state.panelTab === 'queue') renderPanel();
      return true;
    }
    return false;
  } catch { return false; }
  finally { state.waveLoading = false; }
}

function toggleShuffle() {
  state.shuffle = !state.shuffle;
  if (state.queue.length > 1 && state.current) {
    if (state.shuffle) {
      const rest = state.queue.filter((_, i) => i !== state.index);
      state.queue = [state.current, ...shuffleArr(rest)];
      state.index = 0;
    } else {
      state.queue = state.origQueue.slice();
      const exact = state.queue.indexOf(state.current);
      state.index = exact >= 0 ? exact : Math.max(0, state.queue.findIndex(t => t.id === state.current.id));
    }
  }
  syncControlStates();
  if (state.panelOpen && state.panelTab === 'queue') renderPanel();
  toast(state.shuffle ? 'Перемешивание включено' : 'Обычный порядок');
  captureSessionSoon();
  publishRoomState();
}

function cycleRepeat() {
  state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
  syncControlStates();
  if (state.panelOpen && state.panelTab === 'queue') renderPanel();
  toast(state.repeat === 'off' ? 'Повтор выключен' : state.repeat === 'all' ? 'Повторять список' : 'Повторять трек');
}

function syncControlStates() {
  syncSpeedButtons();
  $$('[data-ctl="shuffle"]').forEach(b => b.classList.toggle('on', state.shuffle));
  $$('[data-ctl="repeat"]').forEach(b => {
    b.classList.toggle('on', state.repeat !== 'off');
    b.classList.toggle('one', state.repeat === 'one');
  });
  $$('[data-pop="sleep"]').forEach(b => b.classList.toggle('on', !!state.sleep.mode));
  $$('[data-pop="eq"]').forEach(b => b.classList.toggle('on', !!state.store.settings.eq?.enabled));
  $$('[data-panel="lyrics"]').forEach(b => b.classList.toggle('on', state.panelOpen && state.panelTab === 'lyrics'));
  $$('[data-panel="queue"]').forEach(b => b.classList.toggle('on', state.panelOpen && state.panelTab === 'queue'));
  const volIc = icon(state.muted || audio.volume === 0 ? 'mute' : 'vol');
  if ($('#vol-btn')) $('#vol-btn').innerHTML = volIc;
  if ($('#np-vol-btn')) $('#np-vol-btn').innerHTML = volIc;
  if ($('#pulse-vol-btn')) $('#pulse-vol-btn').innerHTML = volIc;
}

function removeQueueItem(idx) {
  if (!Number.isInteger(idx) || idx < 0 || idx >= state.queue.length || idx === state.index) return;
  const [removed] = state.queue.splice(idx, 1);
  const original = state.origQueue.indexOf(removed);
  if (original !== -1) state.origQueue.splice(original, 1);
  if (idx < state.index) state.index--;
  captureSessionSoon();
  renderPanel();
  publishRoomState();
}

function moveUpNext(idx) {
  const next=state.index+1;
  if (!Number.isInteger(idx) || idx<=next || idx>=state.queue.length) return;
  const [track]=state.queue.splice(idx,1);
  state.queue.splice(next,0,track);
  if (!state.shuffle) state.origQueue=state.queue.slice();
  renderPanel();
  captureSessionSoon();
  publishRoomState();
  prefetchNext();
}

function clearUpcoming() {
  // Replace the array so a pending recommendation cannot repopulate it.
  state.queue=state.queue.slice(0,state.index+1);
  const retained=new Set(state.queue);
  state.origQueue=state.origQueue.filter(t=>retained.has(t));
  state.wave=false;
  document.body.classList.remove('wave');
  updateHeroWaveLabel();
  captureSessionSoon();
  renderPanel();
  publishRoomState();
}

function addToQueue(track, playNextPos = false) {
  if (!track) return;
  const batch = (Array.isArray(track)?track:[track]).map(t=>stripTrack(t));
  if(!batch.length) return;
  if (!state.queue.length || !state.current) {
    playQueue(batch, 0);
    return;
  }
  if (playNextPos) {
    state.queue.splice(state.index + 1, 0, ...batch);
    const current = state.origQueue.indexOf(state.current);
    state.origQueue.splice(current < 0 ? state.origQueue.length : current + 1, 0, ...batch);
    toast(batch.length===1?'Сыграет следующим':`После текущего трека · ${batch.length}`);
  } else {
    state.queue.push(...batch);
    state.origQueue.push(...batch);
    toast('Добавлено в очередь');
  }
  captureSessionSoon();
  if (state.panelOpen && state.panelTab === 'queue') renderPanel();
  publishRoomState();
}

function updatePlayerChrome() {
  artwork(state.store.settings,state.current?.cover);
  const t = state.current;
  $('#pl-title').textContent = t ? t.title : 'Ничего не играет';
  $('#pl-title').title = t?.title || '';
  $('#pl-artist').textContent = t ? t.artist : 'Выбери трек или запусти поток';
  setCoverEl($('#pl-cover'), t?.cover || '');
  $('#mini-title').textContent = t ? t.title : '—';
  $('#mini-artist').textContent = t ? t.artist : '';
  setCoverEl($('#mini-cover'), t?.cover || '');
  $('#pulse-title').textContent = t ? t.title : 'Ничего не играет';
  $('#pulse-artist').textContent = t ? t.artist : 'Выбери трек';
  setCoverEl($('#pulse-cover'), t?.cover || '');
  if (state.route === 'now') {
    $('.np')?.style.setProperty('--np-art', cssUrl(t?.cover) || 'none');
    const nt = $('.np-title'), na = $('.np-artist'), nc = $('.np-cover'), nl = $('.np-info [data-like-id]');
    if (nt) nt.title = nt.textContent = t ? t.title : 'Ничего не играет';
    if (na) na.textContent = t ? t.artist : 'Выбери трек';
    if (nc) setCoverEl(nc, t?.cover || '');
    if (nl) nl.dataset.likeId = t?.id || '';
  }
  updateDownloadStatusUI();
  updateProgressUI();
  syncLikeButtons();
  updateHeroWaveLabel();
}

function updateProgressUI() {
  const cur = curTime();
  const dur = curDuration();
  const pct = dur > 0 ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;
  $('#t-cur').textContent = fmtTime(cur);
  $('#t-dur').textContent = fmtTime(dur);
  if (!state.seeking) {
    setSlider($('#seek'), pct);
    const npSeek = $('#np-seek');
    if (npSeek) setSlider(npSeek, pct);
    const pulseSeek = $('#pulse-seek');
    if (pulseSeek) setSlider(pulseSeek, pct);
  }
  $('#mini-prog').style.width = pct + '%';
  $('#player').style.setProperty('--glow-x', `${pct}%`);
  const ntCur = $('#np-t-cur'), ntDur = $('#np-t-dur');
  if (ntCur && !state.seeking) ntCur.textContent = fmtTime(cur);
  if (ntDur) ntDur.textContent = fmtTime(dur);
  const ptCur = $('#pulse-t-cur'), ptDur = $('#pulse-t-dur');
  if (ptCur && !state.seeking) ptCur.textContent = fmtTime(cur);
  if (ptDur) ptDur.textContent = fmtTime(dur);
}

function setSlider(el, pct) {
  if (!el) return;
  const p = Math.max(0, Math.min(100, pct));
  const f = el.querySelector('.fill'), k = el.querySelector('.knob');
  if (f) f.style.width = p + '%';
  if (k) k.style.left = p + '%';
}

function bindSlider(el, onChange, onEnd, tipFormatter = null) {
  if (!el) return;
  let dragging = false;
  const tip = el.querySelector('.seek-tip');
  const calc = e => {
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
  };
  const updateTip = v => {
    if (!tip || !tipFormatter) return;
    tip.style.left = (v * 100) + '%';
    tip.textContent = tipFormatter(v);
  };
  el.addEventListener('pointermove', e => {
    const v = calc(e);
    updateTip(v);
    if (!dragging) return;
    setSlider(el, v * 100);
    onChange(v);
  });
  el.addEventListener('pointerdown', e => {
    dragging = true;
    el.classList.add('drag');
    el.setPointerCapture(e.pointerId);
    const v = calc(e);
    updateTip(v);
    setSlider(el, v * 100);
    onChange(v);
  });
  const finish = e => {
    if (!dragging) return;
    dragging = false;
    el.classList.remove('drag');
    const v = calc(e);
    setSlider(el, v * 100);
    onEnd?.(v);
  };
  el.addEventListener('pointerup', finish);
  el.addEventListener('pointercancel', finish);
}

function setVolume(v) {
  v = Math.max(0, Math.min(1, v));
  audio.volume = v;
  state.muted = v === 0;
  ytEngine.setVolume(v, state.muted);
  state.store.settings.volume = v;
  if (v > 0) state.prevVol = v;
  setSlider($('#vol'), v * 100);
  if ($('#np-vol')) setSlider($('#np-vol'), v * 100);
  setSlider($('#pulse-vol'), v * 100);
  syncControlStates();
  saveSettings();
}

function highlightCurrentRows() {
  const curId = state.current?.id;
  $$('.trk[data-id], .card[data-id]').forEach(el => {
    el.classList.toggle('current', !!curId && el.dataset.id === curId);
  });
}

/* ---------------------------------------------------------------- lyrics */
async function fetchLyricsFor(track) {
  if (track?.id===state.lyricsTrackId && state.lyricsLoading) return;
  if (!track || (track.id === state.lyricsTrackId && state.lyricsData &&
      (track.path || Date.now()-state.lyricsData.checkedAt<60000))) return;
  state.lyricsTrackId = track.id;
  state.activeLyricIdx = -1;
  if (state.lyricsCache.has(track.id) && (track.path || Date.now()-state.lyricsCache.get(track.id)?.checkedAt < 60000)) {
    state.lyricsData = state.lyricsCache.get(track.id);
    state.lyricsLoading = false;
    renderLyricsTargets();
    return;
  }
  state.lyricsLoading = true;
  state.lyricsData = null;
  renderLyricsTargets();
  try {
    const data = await bliss.lyrics(track);
    if(data) data.checkedAt=Date.now();
    state.lyricsCache.set(track.id, data);
    if (state.lyricsCache.size>32) state.lyricsCache.delete(state.lyricsCache.keys().next().value);
    if (state.lyricsTrackId !== track.id) return;
    state.lyricsData = data;
  } catch {
    if (state.lyricsTrackId !== track.id) return;
    state.lyricsData = null;
  }
  state.lyricsLoading = false;
  renderLyricsTargets();
}

function formatGeniusPlain(plain) {
  const lines = String(plain || '').split(/\r?\n/);
  return lines.map(raw => {
    const line = raw.trim();
    if (!line) return '<div class="ly-gap"></div>';
    if (/^\[[^\]]+\]$/.test(line)) return `<div class="ly-sec">${esc(line.slice(1, -1))}</div>`;
    return `<div class="ly-line">${esc(line)}</div>`;
  }).join('');
}

/* ------------------------------------------------- support / premium */
const FREE_DOWNLOAD_LIMIT = 10;
const isPremium = () => isAdmin() || (!!state.store.premium?.active &&
  (state.store.premium.expiresAt === undefined || state.store.premium.expiresAt > Date.now()));
const premiumUntil = p => p.expiresAt ? 'Активна до ' + new Date(p.expiresAt).toLocaleString('ru-RU', {dateStyle:'medium',timeStyle:'short'}) : 'Активна бессрочно';
const isDonor = () => !!(state.store.support?.donor ?? (Number(state.store.support?.total) >= 5));
const isAdmin = () => state.store.role === 'admin';
function profileBadges() {
  return (isAdmin() ? '<span class="donor-badge admin-badge">Администратор</span>' : '') + donorBadgeHtml();
}
function donorBadgeHtml() {
  return isDonor() ? '<span class="donor-badge" title="Поддерживает разработку Nuk">◆ Донатер</span>' : '';
}

/* Автообновление: баннер сверху при появлении новой версии на GitHub Releases */
function wireUpdater() {
  const banner = $('#update-banner');
  if (!banner) return;
  const title = $('#upd-title'), sub = $('#upd-sub');
  const barWrap = $('#upd-bar-wrap'), bar = $('#upd-bar');
  const btnDl = $('#upd-download'), btnInst = $('#upd-install'), btnLater = $('#upd-later');
  let latestVersion = '';
  btnDl?.addEventListener('click', async () => {
    btnDl.disabled = true;
    btnDl.textContent = 'Загружаю…';
    barWrap.hidden = false;
    if (sub) sub.textContent = 'Скачиваю обновление…';
    const r = await bliss.updater.download().catch(() => null);
    if (r && !r.ok) {
      btnDl.disabled = false;
      btnDl.textContent = 'Обновить';
      barWrap.hidden = true;
      toast(r.error || 'Не удалось скачать обновление', 3500);
    }
  });
  btnInst?.addEventListener('click', () => bliss.updater.install());
  btnLater?.addEventListener('click', () => { banner.hidden = true; });
  bliss.updater.onEvent(ev => {
    if (!ev) return;
    if (ev.type === 'available') {
      rememberRelease(ev);
      latestVersion = ev.version || '';
      if (title) title.textContent = `Доступно обновление Nuk ${latestVersion}`;
      if (sub) sub.textContent = 'Нажми «Обновить» — новая версия скачается и установится после перезапуска';
      btnDl.hidden = false;
      btnDl.disabled = false;
      btnDl.textContent = 'Обновить';
      btnInst.hidden = true;
      barWrap.hidden = true;
      banner.hidden = false;
    } else if (ev.type === 'progress') {
      barWrap.hidden = false;
      if (bar) bar.style.width = (ev.percent || 0) + '%';
      if (sub) sub.textContent = `Скачиваю обновление… ${ev.percent || 0}%`;
    } else if (ev.type === 'downloaded') {
      if (title) title.textContent = `Обновление ${ev.version || latestVersion} готово`;
      if (sub) sub.textContent = 'Перезапусти Nuk, чтобы установить новую версию';
      btnDl.hidden = true;
      btnInst.hidden = false;
      barWrap.hidden = true;
      banner.hidden = false;
    } else if (ev.type === 'error') {
      if (sub && ev.message) sub.textContent = ev.message;
    }
  });
}

function lyricKey() {
  const id=state.current?.id;
  return id && state.lyricsData?.revision ? id+'@'+state.lyricsData.revision : id;
}
function adjustedLines(d) {
  const offset=getOffsetSec();
  return d.synced.map(({t,text})=>({t:Math.max(0,+(t-offset).toFixed(3)),text}));
}
function confirmLyrics() {
  const track=state.current, data=state.lyricsData;
  if(!isAdmin() || !track || track.path || !data?.synced?.length) return;
  const lines=adjustedLines(data);
  const confirmedKey=lyricKey(),confirmedOwner=accountKey();
  confirmModal('Закрепить текст для всех?', [track.artist,track.title].filter(Boolean).join(' — ')+
    '. Текущий текст и тайминги с учётом сдвига заменят общую версию.', 'Закрепить', async()=>{
    if(state.current!==track || state.lyricsData!==data || !isAdmin()) return toast('Трек или аккаунт изменился');
    try {
      const {revision}=await bliss.pinLyrics(track.id,lines);
      if(accountKey()!==confirmedOwner) return;
      if(state.store.settings.timingFlags){
        delete state.store.settings.timingFlags[confirmedKey];
        saveSettings();
      }
      const pinned={source:'Закреплено',synced:lines,revision,checkedAt:Date.now()};
      state.lyricsCache.set(track.id,pinned);
      if(state.lyricsData===data && state.current===track) {
        state.lyricsData=pinned;
        renderLyricsTargets();
      }
      toast('Текст закреплён для всех');
    } catch(e) { toast(ipcErr(e),4500); }
  });
}
function refreshLyricActions() {
  if (!state.lyricsData) return;
  for(const header of $$('.ly-head')) header.outerHTML=lyricsHeaderMarkup(state.lyricsData);
}
async function toggleTranslation(){
  const d=state.lyricsData;
  if(!d?.synced?.length || d.translating) return;
  if(d.translations){d.showRu=!d.showRu;renderLyricsTargets();return;}
  const unique=[...new Set(d.synced.map(l=>l.text).filter(s=>s?.trim()))];
  if(!unique.length) return;
  d.translating=true;refreshLyricActions();
  try{
    const translated=await bliss.translate(unique);
    d.translations=d.synced.map(l=>translated[unique.indexOf(l.text)]||'');
    d.showRu=true;
    if(d===state.lyricsData) renderLyricsTargets();
  }catch(e){if(d===state.lyricsData) toast(ipcErr(e),4500);}
  finally{d.translating=false;if(d===state.lyricsData) refreshLyricActions();}
}
function lyricsHeaderMarkup(d) {
  const label = [d.canonicalArtist, d.canonicalTitle].filter(Boolean).join(' — ');
  const curOffset = getOffsetSec().toFixed(1);
  return `<div class="ly-head">
    <div class="ly-src" ${d.url ? `data-ext-url="${esc(d.url)}" title="Открыть на Genius"` : ''}>
      <span class="badge">${esc(d.source || 'Genius')}</span>
      ${label ? `<span class="ly-canon">${esc(label)}</span>` : ''}
    </div>
    <div class="ly-head-acts">
      ${d.synced?.length?'<button class="btn btn-ghost sm" data-action="lyrics-ru" title="Отправить текст в Nuk для перевода на русский">'+(d.translating?'Перевожу…':d.showRu?'Скрыть перевод':'Перевести')+'</button>':''}
      ${!isAdmin() ? '<button class="icon-btn sm" data-action="lyrics-report" title="Пожаловаться на текст или тайминг">'+icon('flag')+'</button>' : ''}
      <button class="icon-btn sm" data-action="lyrics-search" title="Уточнить песню на Genius">${icon('search')}</button>
      ${isAdmin() ? `<details class="ly-tools">
        <summary>Редактирование</summary>
        <div class="ly-offset">
        <button class="icon-btn sm" data-action="lyrics-ai" title="Проверить текст и тайминги (ИИ)">${icon('sparkle')}</button>
        <button class="icon-btn sm" data-action="lyrics-pin" title="Подтвердить и закрепить текст для всех">${icon('check')}</button>
        <button class="icon-btn sm xsmall" data-action="offset-minus" title="Сдвинуть текст на -0.5s">-0.5s</button>
        <span class="ly-offset-val" data-offset-val>${curOffset}s</span>
        <button class="icon-btn sm xsmall" data-action="offset-plus" title="Сдвинуть текст на +0.5s">+0.5s</button>
        <button class="icon-btn sm xsmall" data-action="offset-edit" title="Редактировать тайминги строк">${icon('edit')}</button>
      </div></details>` : ''}
    </div>
  </div>`;
}

function fitAutoSyncedDuration(d) {
  if (!d || !d.autoSynced || d.aligned || !Array.isArray(d.synced) || !d.synced.length) return false;
  const dur = curDuration();
  if (!(dur > 10) || Math.abs((d.syncedForDur || 0) - dur) <= 1.2) return false;
  const introFrac = d.startsWithIntro ? 0.032 : 0.062;
  const outroFrac = 0.058;
  const introSec = Math.min(d.startsWithIntro ? 4.5 : 9.5, Math.max(1.5, dur * introFrac));
  const outroSec = Math.min(9.5, Math.max(2.5, dur * outroFrac));
  const span = Math.max(8, dur - introSec - outroSec);
  let lastT = introSec;
  d.synced.forEach(line => {
    if (!line.text) {
      line.t = +(lastT + 0.05).toFixed(2);
    } else {
      const u = typeof line.u === 'number' ? line.u : 0;
      line.t = +(introSec + u * span).toFixed(2);
      lastT = line.t;
    }
  });
  d.syncedForDur = dur;
  for (const container of [state.panelOpen && state.panelTab === 'lyrics' ? $('#panel-body') : null, state.npLyricsOpen ? $('.np-lyrics') : null]) {
    if (!container) continue;
    $$('.ly[data-ly]', container).forEach(el => {
      const idx = Number(el.dataset.ly);
      if (d.synced[idx]) el.dataset.t = String(d.synced[idx].t);
    });
  }
  state.activeLyricIdx = -1;
  return true;
}

function lyricsMarkup() {
  if (!state.current) {
    return `<div class="ly-empty"><div class="glyph">${icon('quote')}</div><b>Текст песни</b><span>Включи трек, чтобы увидеть слова</span></div>`;
  }
  if (state.lyricsLoading) {
    return `<div class="lyrics">${Array(7).fill('<div class="skel" style="height:26px;margin-bottom:10px"></div>').join('')}</div>`;
  }
  const d = state.lyricsData;
  if (!d) {
    return `<div class="ly-empty"><div class="glyph">${icon('quote')}</div><b>Текст не найден</b><span>Не удалось автоматически определить песню на Genius</span><button class="btn btn-ghost sm" data-action="lyrics-search" style="margin-top:6px">${icon('search')}<span>Найти на Genius</span></button></div>`;
  }
  if (d.instrumental) {
    return `${lyricsHeaderMarkup(d)}<div class="ly-empty"><div class="glyph">${icon('wave')}</div><b>Инструментал</b><span>Композиция без слов</span></div>`;
  }
  fitAutoSyncedDuration(d);
  if (d.synced && d.synced.length) {
    return `${lyricsHeaderMarkup(d)}<div class="lyrics">${d.synced.map((l, i) =>
      l.text ? `<div class="ly" data-ly="${i}" data-t="${l.t}">${esc(l.text)}${d.showRu?`<small class="translation">${esc(d.translations[i])}</small>`:""}</div>` : `<div class="ly blank" data-ly="${i}" data-t="${l.t}"></div>`
    ).join('')}</div>`;
  }
  if (d.plain) {
    return `${lyricsHeaderMarkup(d)}<div class="ly-plain">${formatGeniusPlain(d.plain)}</div>`;
  }
  return `<div class="ly-empty"><div class="glyph">${icon('quote')}</div><b>Текст не найден</b><button class="btn btn-ghost sm" data-action="lyrics-search" style="margin-top:6px">${icon('search')}<span>Найти на Genius</span></button></div>`;
}

function openGeniusSearchModal() {
  const track = state.current;
  if (!track) return;
  const rawTitle = String(track.title || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  const hasDash = /\s+[-–—]\s+/.test(rawTitle);
  const rawArtist = String(track.artist || '').trim();
  const defaultQ = hasDash || /^(soundcloud|неизвестный артист)/i.test(rawArtist) || rawArtist.startsWith('@')
    ? rawTitle
    : `${rawArtist} ${rawTitle}`.trim();

  const st = { q: defaultQ, loading: false, items: [], reqId: 0, debounce: null };
  const m = $('#modal');

  const listHtml = () => {
    if (st.loading) return Array(4).fill('<div class="skel" style="height:54px"></div>').join('');
    if (!st.q.trim()) return `<div class="empty" style="padding:32px 10px"><span>Введи примерное название, артиста или строчку из песни</span></div>`;
    if (!st.items.length) return `<div class="empty" style="padding:32px 10px"><b>На Genius ничего не найдено</b><span>Попробуй упростить запрос или ввести строчку из припева</span></div>`;
    return st.items.map((it, idx) => `
      <div class="picker-row" data-g-pick="${idx}" style="cursor:pointer">
        ${coverHtml(it.cover, 'trk-img')}
        <div class="trk-meta">
          <div class="trk-t">${esc(it.title)}</div>
          <div class="trk-s"><span class="badge">GENIUS</span><span>${esc(it.artist)}</span></div>
        </div>
        <div></div>
        <button class="picker-add-btn" type="button" title="Выбрать">${icon('check')}</button>
      </div>`).join('');
  };

  const runQuery = async () => {
    const q = st.q.trim();
    const box = $('#g-lyrics-list', m);
    if (!q) {
      st.items = [];
      st.loading = false;
      if (box) box.innerHTML = listHtml();
      return;
    }
    const req = ++st.reqId;
    st.loading = true;
    if (box) box.innerHTML = listHtml();
    try {
      const res = await bliss.lyricsSearch(q);
      if (req !== st.reqId) return;
      st.items = Array.isArray(res) ? res : [];
    } catch {
      if (req !== st.reqId) return;
      st.items = [];
    }
    st.loading = false;
    const b2 = $('#g-lyrics-list', m);
    if (b2) b2.innerHTML = listHtml();
  };

  m.innerHTML = `<div class="modal-box modal-wide">
    <div class="picker-head">
      <h3>Поиск текста на Genius</h3>
      <button class="icon-btn sm" id="g-lyrics-close" title="Закрыть">${icon('x')}</button>
    </div>
    <div class="search-box picker-search">
      ${icon('search')}
      <input id="g-lyrics-q" type="text" placeholder="Название песни, артист или строчка из текста…" value="${esc(st.q)}" autocomplete="off" spellcheck="false">
      <button class="search-clear" id="g-lyrics-clear" ${st.q ? '' : 'hidden'}>${icon('x')}</button>
    </div>
    <div class="picker-list" id="g-lyrics-list" style="margin-top:12px">${listHtml()}</div>
  </div>`;

  m.hidden = false;
  $('#g-lyrics-close', m).onclick = closeModal;
  const inp = $('#g-lyrics-q', m);
  const clr = $('#g-lyrics-clear', m);
  inp.focus();
  inp.select();

  inp.addEventListener('input', () => {
    st.q = inp.value;
    clr.hidden = !st.q;
    clearTimeout(st.debounce);
    st.debounce = setTimeout(runQuery, 360);
  });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      clearTimeout(st.debounce);
      runQuery();
    }
  });
  clr.addEventListener('click', () => {
    st.q = '';
    inp.value = '';
    clr.hidden = true;
    runQuery();
    inp.focus();
  });

  m.onclick = async e => {
    const row = e.target.closest('[data-g-pick]');
    if (!row) return;
    const choice = st.items[Number(row.dataset.gPick)];
    if (!choice || !state.current) return;
    const curTrack = state.current;
    closeModal();
    state.lyricsLoading = true;
    renderLyricsTargets();
    try {
      const data = await bliss.lyricsPick(choice, curTrack);
      if(data) data.checkedAt=Date.now();
      state.lyricsCache.set(curTrack.id, data);
      if (state.current?.id === curTrack.id) {
        state.lyricsData = data;
      }
    } catch {
      toast('Не удалось загрузить текст с Genius');
    }
    state.lyricsLoading = false;
    renderLyricsTargets();
  };

  if (st.q.trim()) runQuery();
}

function openLyricEditorModal() {
  if (!isAdmin()) return;
  const d = state.lyricsData;
  if (!d || !d.synced?.length) return;
  const trackId = lyricKey();
  const edits = (state.store.settings.lyricEdits || {})[trackId] || [];
  const draft = (state.store.settings.lyricTimingDrafts || {})[trackId] || [];
  const flagged=new Set(state.store.settings.timingFlags?.[trackId]||[]);
  const m = $('#modal');
  const rows = d.synced.map((l, i) => {
    const curT = (draft[i] !== undefined) ? draft[i] : ((edits[i] !== undefined) ? edits[i] : l.t);
    return `<div class="ly-edit-row ${flagged.has(i)?'ai-flagged':''}" data-seek="${Number(curT || 0)}" title="Нажмите, чтобы перейти к этой строке" style="display:flex;align-items:center;gap:10px;padding:6px 8px;border-bottom:1px solid var(--line);font-size:13px;cursor:pointer;">
      <span style="width:24px;color:var(--dimmer);">${i + 1}</span>
      <div style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text);">${esc(l.text || '')}</div>
      <input type="text" inputmode="decimal" class="ly-edit-t" data-idx="${i}" value="${Number(curT || 0).toFixed(3)}" title="Секунды.миллисекунды, шаг 1 мс" style="width:110px;padding:4px 6px;background:var(--surface-2);border:1px solid var(--line);border-radius:6px;color:var(--text);font-size:12px;">
      <button class="icon-btn sm ly-copy-time" data-time="${Number(curT || 0).toFixed(3)}" title="Скопировать время">⧉</button>
      <span class="ly-edit-sec" style="color:var(--dimmer);font-size:11px;">с</span>
    </div>`;
  }).join('');
  m.innerHTML = `<div class="modal-box modal-wide ly-timing-editor">
    <div class="picker-head">
      <h3>Редактор таймингов текста</h3>
      <button class="icon-btn sm" id="ly-edit-close" title="Закрыть">${icon('x')}</button>
    </div>
    <div style="padding:12px;color:var(--dim);font-size:12px;">Укажите время старта каждой строки в миллисекундах. Изменение сразу применяется к текущему плееру.</div>
    <div class="ly-edit-player" style="display:flex;align-items:center;gap:8px;margin:0 12px 10px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--surface-2);">
      <button class="btn btn-white sm" id="ly-edit-play">${isPaused() ? '▶' : 'Ⅱ'}</button>
      <span id="ly-edit-now" style="font-variant-numeric:tabular-nums;color:var(--text);font-size:12px;min-width:76px;white-space:nowrap">00:00.000</span>
      <input id="ly-edit-seek" type="range" min="0" max="1000" value="0" style="flex:1;accent-color:var(--accent);">
      <span id="ly-edit-duration" style="font-variant-numeric:tabular-nums;color:var(--text);font-size:12px;min-width:76px;text-align:right;white-space:nowrap">00:00.000</span>
    </div>
    <div class="ly-edit-list" style="max-height:40vh;overflow-y:auto;border:1px solid var(--line);border-radius:10px;margin:10px 12px;">${rows}</div>
    <div style="display:flex;justify-content:flex-end;gap:8px;padding:10px 12px;">
      <button class="btn btn-ghost sm" id="ly-edit-cancel">Отмена</button>
      <button class="btn btn-white sm" id="ly-edit-save">Сохранить</button>
    </div>
  </div>`;
  m.hidden = false;
  const fmt = sec => {
    const ms = Math.round(Math.max(0, Number(sec) || 0) * 1000);
    return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
  };
  const playBtn = $('#ly-edit-play', m), seek = $('#ly-edit-seek', m);
  const refreshPlayer = () => {
    if (!playBtn.isConnected) return;
    const now = curTime(), duration = curDuration() || 0;
    $('#ly-edit-now', m).textContent = fmt(now);
    $('#ly-edit-duration', m).textContent = fmt(duration);
    seek.max = String(Math.max(1, Math.round(duration * 1000)));
    seek.value = String(Math.min(Number(seek.max), Math.round(now * 1000)));
    playBtn.textContent = isPaused() ? '▶' : 'Ⅱ';
  };
  let playerFrame = 0;
  const animatePlayerTime = () => {
    if (!playBtn.isConnected) return;
    refreshPlayer();
    playerFrame = requestAnimationFrame(animatePlayerTime);
  };
  playerFrame = requestAnimationFrame(animatePlayerTime);
  playBtn.onclick = async () => { await togglePlay(); refreshPlayer(); };
  seek.oninput = () => seekTo(Number(seek.value) / 1000);
  refreshPlayer();
  let dirty = draft.length > 0;
  let draftSaveTimer = 0;
  const persistDraft = () => {
    if (!playBtn.isConnected || !isAdmin() || d!==state.lyricsData || trackId!==lyricKey()) return;
    const values = [];
    $$('.ly-edit-t', m).forEach(input => { values[Number(input.dataset.idx)] = Number(input.value.replace(',', '.')); });
    const drafts = state.store.settings.lyricTimingDrafts || {};
    drafts[trackId] = values;
    state.store.settings.lyricTimingDrafts = drafts;
    saveSettings();
  };
  $$('.ly-edit-t', m).forEach(input => input.addEventListener('input', () => {
    const idx = Number(input.dataset.idx), ms = Number(input.value.replace(',', '.')) * 1000;
    if (Number.isFinite(ms) && ms >= 0 && d.synced[idx]) { d.synced[idx].t = ms / 1000; syncLyricTime(); renderLyricsTargets(); }
    dirty = true;
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(persistDraft, 250);
  }));
  const closeEditor = () => {
    if (dirty && !confirm('Есть несохранённые тайминги. Закрыть редактор? Черновик сохранится.')) return;
    clearTimeout(draftSaveTimer);
    if (dirty) persistDraft();
    cancelAnimationFrame(playerFrame);
    closeModal();
  };
  const list = $('.ly-edit-list', m);
  const scrollKey = 'lyricEditorScroll:' + trackId;
  const savedScroll = Number((state.store.settings.lyricEditorScroll || {})[trackId]);
  if (Number.isFinite(savedScroll) && savedScroll >= 0) requestAnimationFrame(() => { list.scrollTop = savedScroll; });
  list.addEventListener('scroll', () => {
    const positions = state.store.settings.lyricEditorScroll || {};
    positions[trackId] = list.scrollTop;
    state.store.settings.lyricEditorScroll = positions;
    saveSettings();
  }, { passive: true });
  $$('.ly-edit-row', list).forEach(row => row.addEventListener('click', e => {
    if (e.target.closest('input')) return;
    seekTo(Number(row.dataset.seek));
    $$('.ly-edit-row', list).forEach(item => item.classList.remove('active'));
    row.classList.add('active');
  }));
  $$('.ly-copy-time', list).forEach(button => button.addEventListener('click', async e => {
    e.stopPropagation();
    const seconds = Number(button.dataset.time) || 0;
    const ms = Math.round(seconds * 1000);
    const value = `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
    try { await navigator.clipboard.writeText(value); toast(`Скопировано: ${value}`, 1800); }
    catch { toast('Не удалось скопировать время'); }
  }));
  $('#ly-edit-close').onclick = closeEditor;
  $('#ly-edit-cancel').onclick = closeEditor;
  $('#ly-edit-save').onclick = () => {
    if (!isAdmin()) return closeModal();
    if(d!==state.lyricsData || trackId!==lyricKey()) return closeEditor();
    const inputs = $$('.ly-edit-t', m);
    const newEdits = [];
    inputs.forEach(inp => {
      const idx = Number(inp.dataset.idx);
      const val = inp.value.trim()?Number(inp.value.replace(',','.')):NaN;
      newEdits[idx] = +val.toFixed(3);
    });
    const badIndex = newEdits.findIndex((t,i) => !Number.isFinite(t) || t < 0 || (i > 0 && t < newEdits[i-1]));
    if (badIndex >= 0) {
      const previous = badIndex > 0 ? newEdits[badIndex - 1].toFixed(3) : '0.000';
      const current = Number.isFinite(newEdits[badIndex]) ? newEdits[badIndex].toFixed(3) : 'неверное значение';
      return toast(`Строка ${badIndex + 1}: ${current} раньше предыдущей отметки ${previous}`, 4200);
    }
    d.aligned=true;
    const offs = state.store.settings.lyricEdits || {};
    offs[trackId] = newEdits;
    state.store.settings.lyricEdits = offs;
    clearTimeout(draftSaveTimer);
    const drafts = state.store.settings.lyricTimingDrafts || {};
    delete drafts[trackId];
    state.store.settings.lyricTimingDrafts = drafts;
    saveSettings();
    syncLyricTime();
    renderLyricsTargets();
    toast('Тайминги сохранены');
    // Оставляем редактор открытым, чтобы можно было сразу проверить следующую строку.
    const keepScroll = list.scrollTop;
    cancelAnimationFrame(playerFrame);
    openLyricEditorModal();
    const reopened = $('.ly-edit-list', $('#modal'));
    if (reopened) reopened.scrollTop = keepScroll;
  };
}

function openSupportModal() { openCheckout(false); }
function openPremiumModal() { openCheckout(true); }

function openCheckout(premium) {
  const m = $('#modal');
  const plans = state.store.premiumPlans;
  if (premium && isPremium() && !state.store.premium.expiresAt) {
    toast('Бессрочный Premium уже активен');
    return;
  }
  if (premium && !plans) return toast('Тарифы Premium пока недоступны');
  const planCards = premium ? Object.entries(plans).map(([id,p]) =>
    '<button class="plan-card" data-plan="'+id+'" aria-pressed="'+(id==='month')+'"><span>'+p.label+
    '</span><strong>$'+p.price.toFixed(2)+'</strong><small>'+(id==='year'?'Экономия $3.89':'Разовый платёж')+'</small></button>').join('') : '';
  m.innerHTML = `<div class="modal-box">
    <div class="picker-head"><h3>${premium ? 'Nuk Premium' : 'Поддержать Nuk'}</h3><button class="icon-btn sm" id="sup-close" title="Закрыть">${icon('x')}</button></div>
    ${premium ? `<div class="purchase-intro">Скачивай без лимита и слушай в максимальном качестве источника.</div>
    <div class="plan-grid">${planCards}</div>
    <div class="room-note">${isPremium() ? premiumUntil(state.store.premium) + '. Новый срок добавится к текущему. ' : ''}Без автопродления. Оплата в USDT через CryptoBot.</div>` : `
    <div class="purchase-intro">Пожертвование на создание проекта — на любую сумму. От $5 — значок донатера в профиле.</div>
    <div class="support-chips" style="padding:0 12px" id="sup-chips">${[3, 5, 10, 25].map(v => `<button class="chip ${v === 5 ? 'active' : ''}" data-amt="${v}">$${v}</button>`).join('')}</div>
    <div style="display:flex;gap:8px;padding:0 12px;align-items:center">
      <input id="sup-amount" type="number" min="0.01" max="10000" step="0.01" value="5" class="set-input" style="max-width:140px">
      <span style="color:var(--dim)">USD</span>
    </div>
    <div class="room-note">Разовый донат в USDT через CryptoBot. Premium приобретается отдельно.</div>` }
    <div style="display:flex;justify-content:flex-end;gap:8px;padding:10px 12px">
      <button class="btn btn-ghost sm" id="sup-cancel">Отмена</button>
      <button class="btn btn-white sm" id="sup-go">${icon(premium ? 'crown' : 'heart')}<span>Поддержать</span></button>
    </div>
  </div>`;
  m.hidden = false;
  const inp = $('#sup-amount', m);
  let plan = premium ? 'month' : 'donation';
  const label = () => premium ? (isPremium() ? 'Продлить' : 'Купить') + ' за $' + plans[plan].price.toFixed(2) : 'Поддержать';
  $('#sup-go span').textContent = label();
  $$('.plan-card',m).forEach(card => card.onclick = () => {
    plan = card.dataset.plan;
    $$('.plan-card',m).forEach(c => c.setAttribute('aria-pressed',String(c===card)));
    $('#sup-go span').textContent = label();
  });
  $$('#sup-chips .chip', m).forEach(ch => ch.onclick = () => {
    inp.value = ch.dataset.amt;
    $$('#sup-chips .chip', m).forEach(c => c.classList.toggle('active', c === ch));

  });
  if (inp) inp.oninput = () => $('#sup-chips .chip', m).forEach(c => c.classList.toggle('active', Number(c.dataset.amt) === Number(inp.value)));
  const cancelPay = () => closeModal();
  $('#sup-close').onclick = cancelPay;
  $('#sup-cancel').onclick = cancelPay;
  $('#sup-go').onclick = async () => {
    const amt = premium ? plans[plan].price : Number(inp.value);
    if (!(amt > 0)) { toast('Укажи сумму больше 0'); return; }
    const btn = $('#sup-go');
    btn.disabled = true;
    const controls = $$('.plan-card, #sup-chips button, #sup-amount', m);
    controls.forEach(c => c.disabled = true);
    btn.querySelector('span').textContent = 'Открываю оплату…';
    try {
      const started = await bliss.support.payStart(amt, plan);
      if (!started?.ok || !started.url) throw new Error(started?.error || 'Не удалось создать платёж');
      if (!btn.isConnected || $('#modal').hidden) return;
      await bliss.openExternal(started.url);
      btn.querySelector('span').textContent = 'Ожидаем оплату…';
      toast('Счёт открыт. Оставь окно оплаты Nuk открытым до подтверждения платежа.', 4500);
    } catch (e) {
      if (!btn.isConnected) return;
      await bliss.support.payCancel().catch(() => {});
      btn.disabled = false;
      controls.forEach(c => c.disabled = false);
      btn.querySelector('span').textContent = label();
      toast(ipcErr(e), 4000);
    }
  };
}

function markTiming(indices){
  const settings=state.store.settings;
  const flags=settings.timingFlags??={};
  const key=lyricKey();
  flags[key]=[...new Set([...(flags[key]||[]),...indices])];
  saveSettings();
}
function openTimingChanges(track,data,changes){
  const m=$('#modal');
  m.innerHTML=`<div class="modal-box lyrics-ai-box">
    <div class="picker-head"><h3>Изменения таймингов</h3><button class="icon-btn sm" id="diff-close" title="Закрыть">${icon('x')}</button></div>
    <div class="lyrics-ai-scroll">
      <p class="room-note">${esc(track.title)} · Изменено строк — ${changes.length}. Черновик сохранён на этом устройстве.</p>
      ${changes.map(c=>`<div class="time-change"><b>№ ${c.i+1} · ${esc(c.text||'Пауза')}</b>
      <div>${stamp(c.from)} → <strong>${stamp(c.to)}</strong> · ${c.local?'Разделение наложения':'ИИ'}</div></div>`).join('')}
    </div>
    <div class="lyrics-ai-actions"><button id="diff-edit" class="btn btn-white sm">Проверить в редакторе</button></div>
  </div>`;
  m.hidden=false;
  $('#diff-close').onclick=closeModal;
  $('#diff-edit').onclick=()=>{closeModal();if(state.current===track && state.lyricsData===data) openLyricEditorModal();};
}
function openAiLyricsModal(res, track) {
  if (!isAdmin()) return;
  const m=$('#modal'),data=state.lyricsData,key=lyricKey(),owner=accountKey();
  const current=()=>isAdmin() && state.current===track && state.lyricsData===data && lyricKey()===key && accountKey()===owner;
  const flags=problemRows(res.issues||[],data.synced);
  if(flags.length) markTiming(flags);
  const issues = (res.issues || []).length
    ? res.issues.map(i => `<div class="mod-row"><div class="mod-meta">${esc(i)}</div></div>`).join('')
    : '<div class="room-note">Проблем не найдено.</div>';
  const suggestions = (res.suggestions || []).length
    ? `<div class="mod-meta" style="margin:8px 0 4px">Рекомендации</div>` + res.suggestions.map(s => `<div class="mod-row"><div class="mod-meta">${esc(s)}</div></div>`).join('')
    : '';
  const isModel = res.source === 'local-model';
  const source = isModel ? `ИИ-модель${res.model ? ' (' + esc(res.model) + ')' : ''}` : 'эвристика (ИИ недоступен)';
  const note = isModel
    ? 'ИИ проверил текст и метки времени без прослушивания аудио.'
    : `ИИ-сервер сейчас недоступен, поэтому показана локальная эвристическая проверка таймингов/текста.${res.aiError ? '<br>Причина: ' + esc(res.aiError) : ''}`;
  m.innerHTML = `<div class="modal-box lyrics-ai-box">
    <div class="picker-head"><h3>ИИ-проверка текста</h3><button class="icon-btn sm" id="ai-close" title="Закрыть">${icon('x')}</button></div>
    <div class="lyrics-ai-scroll"><div style="padding:6px 12px;font-size:13px;color:var(--dim);line-height:1.6">${esc(track?.artist || '')} — ${esc(track?.title || '')}<br>
    Оценка: <b style="color:var(--text)">${res.score}/100</b> · вердикт: <b style="color:var(--text)">${esc(res.verdict)}</b> · уверенность: ${Math.round((res.confidence || 0) * 100)}% · строк: ${res.lines || 0}${res.source ? ` · источник: ${source}` : ''}</div>
    <div style="padding:4px 12px">${issues}${suggestions}</div>
    <div class="room-note">${note}</div></div>
    <div class="lyrics-ai-actions"><button class="btn btn-ghost sm" id="ai-manual">Исправить вручную</button><button class="btn btn-white sm" id="ai-fix">Исправить с помощью ИИ</button><button class="btn btn-ghost sm" id="ai-ok">Понятно</button></div>
  </div>`;
  m.hidden = false;
  m.querySelector('.modal-box')?.classList.add('lyrics-ai-box');
  $('#ai-close').onclick = closeModal;
  $('#ai-ok').onclick = closeModal;
  $('#ai-manual').onclick=()=>{closeModal();if(current()) openLyricEditorModal();};
  const fix=$('#ai-fix');
  fix.onclick=async()=>{
    if(!current()) return closeModal();
    const lines=adjustedLines(data),offset=getOffsetSec(),duration=curDuration()||0;
    const onsets=[];
    if(vocalAlign?.trackId===track.id){
      const samples=vocalAlign.samples, threshold=Math.max(...samples.map(s=>s.e))*.35;
      for(let i=1;i<samples.length;i++) if(samples[i-1].e<threshold && samples[i].e>=threshold)
        onsets.push(+(samples[i].t-offset-.15).toFixed(2));
    }
    fix.disabled=true;fix.textContent='Исправляю…';
    try{
      const proposals=await bliss.repairTiming({lines,duration,onsets,issues:res.issues||[]});
      if(!fix.isConnected || m.hidden) return;
      if(!current() || offset!==getOffsetSec() || JSON.stringify(lines)!==JSON.stringify(adjustedLines(data)))
        return toast('Трек или тайминги изменились. Повторите проверку',4500);
      let changes;
      try { changes=planTiming(lines,proposals,duration); }
      catch (error) {
        // Keep valid local overlap fixes when the model returned one bad row.
        changes=planTiming(lines,[],duration);
        if (!changes.length) throw error;
        toast('ИИ вернул одну некорректную строку. Применены проверенные локальные исправления',4200);
      }
      if(!changes.length) return toast('ИИ не предложил изменений. Тайминги остались прежними',5000);
      const times=data.synced.map(l=>l.t);
      for(const c of changes) times[c.i]=+(c.to+offset).toFixed(3);
      if(times.some((t,i)=>t<0||t<times[i-1])) throw Error('Сбросьте сдвиг и повторите проверку');
      (state.store.settings.lyricEdits??={})[key]=times;
      data.aligned=true;
      data.synced.forEach((l,i)=>l.t=times[i]);
      markTiming(changes.map(c=>c.i));
      renderLyricsTargets();
      openTimingChanges(track,data,changes);
    }catch(e){if(fix.isConnected) toast(ipcErr(e),5000);}
    finally{fix.disabled=false;fix.textContent='Исправить с помощью ИИ';}
  };
}

function openReportModal() {
  const track = state.current;
  const d = state.lyricsData;
  if (!track || !d?.synced?.length) { toast('Сначала включи трек с синхронизированным текстом'); return; }
  const m = $('#modal');
  m.innerHTML = `<div class="modal-box">
    <div class="picker-head"><h3>Жалоба на текст / тайминг</h3><button class="icon-btn sm" id="rep-close" title="Закрыть">${icon('x')}</button></div>
    <div style="padding:6px 12px;font-size:13px;color:var(--dim);line-height:1.6">${esc(track.artist || '')} — ${esc(track.title || '')}</div>
    <div style="display:flex;gap:8px;padding:8px 12px" id="rep-kinds">
      <button class="chip active" data-kind="text">Неверный текст</button>
      <button class="chip" data-kind="timing">Сбитый тайминг</button>
    </div>
    <div style="padding:0 12px"><textarea id="rep-comment" class="set-input" rows="3" placeholder="Комментарий (необязательно): что именно не так?" style="width:100%;resize:vertical"></textarea></div>
      <div class="room-note">После автоматической проверки жалобу рассмотрит модератор.</div>
    <div style="display:flex;justify-content:flex-end;gap:8px;padding:10px 12px">
      <button class="btn btn-ghost sm" id="rep-cancel">Отмена</button>
      <button class="btn btn-white sm" id="rep-send">${icon('flag')}<span>Отправить</span></button>
    </div>
  </div>`;
  m.hidden = false;
  let kind = 'text';
  $$('#rep-kinds .chip', m).forEach(ch => ch.onclick = () => {
    kind = ch.dataset.kind;
    $$('#rep-kinds .chip', m).forEach(c => c.classList.toggle('active', c === ch));
  });
  $('#rep-close').onclick = closeModal;
  $('#rep-cancel').onclick = closeModal;
  $('#rep-send').onclick = async () => {
    const btn = $('#rep-send');
    btn.disabled = true;
    try {
      const res = await bliss.lyricsReport(track, kind, $('#rep-comment', m).value, d.synced, curDuration());
      closeModal();
      toast(`Жалоба принята: ИИ-оценка ${res.ai?.score}/100, дальше — ручная модерация`, 3800);
    } catch (e) {
      btn.disabled = false;
      toast(ipcErr(e), 3500);
    }
  };
}

function showLyrics(container,html) {
  container.innerHTML=html;
  container.scrollTop=0;
  container.onwheel=container.ontouchmove=()=>{
    container.dataset.manualUntil=String(performance.now()+3500);
  };
  delete container.dataset.manualUntil;
}

function renderLyricsTargets() {
  const available=!!state.lyricsData?.synced?.some(line=>line.text?.trim());
  for(const el of $$('.pulse-lyric-blur, #pulse-lyric')) el.style.visibility=available?'':'hidden';
  const panel=state.panelOpen && state.panelTab==='lyrics' && $('#panel-body');
  const npLy=state.npLyricsOpen && $('.np-lyrics');
  if (panel || npLy) {
    const html=lyricsMarkup();
    if (panel) showLyrics(panel,html);
    if (npLy) showLyrics(npLy,html);
  }
  if (!state.lyricsData || !state.lyricsData.synced?.length) {
    plyLastIdx = null;
    plyRestTrack(false);
    plySetTexts('', '', '', '', '');
    const plyEllEl = $('#ply-ellipsis');
    if (plyEllEl) plyEllEl.classList.remove('show');
  }
  state.activeLyricIdx = -1;
  syncLyricTime();
}

function getOffsetSec() {
  const trackId = lyricKey();
  return Number((state.store.settings.offsets || {})[trackId] || 0);
}

function setOffsetSec(delta) {
  if (!isAdmin()) return;
  if(!state.lyricsData?.synced?.length) return toast('Нет синхронизированного текста');
  setOffsetSecAbs(getOffsetSec()+delta);
}

function setOffsetSecAbs(val) {
  const trackId = lyricKey();
  if (!trackId) return;
  const offs = state.store.settings.offsets || {};
  offs[trackId] = +Number(val).toFixed(1);
  state.store.settings.offsets = offs;
  for(const label of $$('[data-offset-val]')) label.textContent=offs[trackId].toFixed(1)+'s';
  state.activeLyricIdx=-1;
  saveSettings();
  syncLyricTime();
}

/* ------------------------------------------------- pulse 3-line rolling track
   Track holds 5 slots (spare-top, prev, now, next, spare-bottom), each 26px.
   Resting transform is -26px so the 3 middle slots fill the 78px wrap.
   Роли (far/prev/now/next) едут вместе с текстом: при смене строки классы
   сдвигаются в НАЧАЛЕ анимации, и размер/цвет/блюр плавно перетекают между
   ролями весь путь. В конце тексты и transform атомарно возвращаются в покой —
   уходящие строки к тому моменту за краем wrap (обрезаны overflow:hidden),
   поэтому такой возврат не виден. Раньше классы были привязаны к позициям,
   и стиль строки прыгал в момент возврата — отсюда рывок. */
const PLY_SLOT = 46;
const PLY_IDS = ['#ply-spare-top', '#ply-prev', '#ply-now', '#ply-next', '#ply-spare-bottom'];
const PLY_REST_ROLES = ['slot-far', 'slot-prev', 'slot-now', 'slot-next', 'slot-far'];
let plyLastIdx = null;
let plyPendingIdx = null;
let plyAnimTimer = null;
let plyBlurTimer = null;
let plyAnimating = false;

function plyText(i) {
  const d = state.lyricsData;
  return (d && i >= 0 && i < d.synced.length) ? (d.synced[i]?.text || '') : '';
}

/* Длинные строки ужимаем по шрифту под ширину слота, чтобы не вылезали за кадр (как в Spotify).
   Ширину меряем canvas measureText: scrollWidth у flex-слота сжимается и врёт. Запас — под scale(1.28) текущей строки. */
const plyMeasureCtx = document.createElement('canvas').getContext('2d');
function fitPlyLines() {
  for (const id of PLY_IDS) {
    const el = $(id);
    if (!el) continue;
    const text = el.querySelector('.ply-base')?.textContent || el.textContent;
    if (!text.trim()) continue;
    el.style.fontSize = '';
    const cs = getComputedStyle(el);
    const base = parseFloat(cs.fontSize);
    plyMeasureCtx.font = `${cs.fontWeight} ${base}px ${cs.fontFamily}`;
    const tw = plyMeasureCtx.measureText(text).width * 1.28;
    const cw = el.clientWidth;
    if (cw > 0 && tw > cw) el.style.fontSize = Math.max(11, Math.floor(base * cw / tw)) + 'px';
  }
}
let fitResizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(fitResizeTimer);
  fitResizeTimer = setTimeout(fitPlyLines, 150);
});

function plySetTexts(topText, prevText, curText, nextText, bottomText) {
  const vals = [topText, prevText, curText, nextText, bottomText];
  PLY_IDS.forEach((id, i) => {
    const el = $(id);
    if (!el) return;
    const base = el.querySelector('.ply-base'), fill = el.querySelector('.ply-fill');
    if (base && fill) {
      base.textContent = vals[i] || '';
      fill.textContent = vals[i] || '';
      fill.style.transition = 'none';
      fill.style.clipPath = 'inset(0 100% 0 0)';
      void fill.offsetWidth;
      fill.style.transition = '';
    } else {
      el.textContent = vals[i] || '';
    }
  });
  fitPlyLines();
}

function plySetRoles(roles) {
  PLY_IDS.forEach((id, i) => { const el = $(id); if (el) el.className = 'ply ' + roles[i]; });
  // Заливка живёт только в слоте с ролью slot-now; у остальных слотов сбрасываем мгновенно,
  // иначе белый прогресс «сползает» по предыдущей строке во время перелистывания.
  PLY_IDS.forEach((id, i) => {
    if (roles[i] === 'slot-now') return;
    const fill = $(id)?.querySelector('.ply-fill');
    if (!fill) return;
    fill.style.transition = 'none';
    fill.style.clipPath = 'inset(0 100% 0 0)';
    void fill.offsetWidth;
    fill.style.transition = '';
  });
}

/* Мгновенно выставить состояние покоя для idx: тексты, роли и transform атомарно,
   без переходов — для прыжков (seek, загрузка трека) и доводки прерванного шага. */
function plyShowRest(idx) {
  const track = $('#ply-track');
  const wrap = $('#pulse-lyric');
  if (!track) return;
  clearTimeout(plyAnimTimer);
  clearTimeout(plyBlurTimer);
  plyAnimating = false;
  plyPendingIdx = null;
  if (wrap) wrap.classList.remove('ply-rolling');
  if (wrap) wrap.classList.add('ply-instant');
  plySetTexts(plyText(idx - 2), plyText(idx - 1), plyText(idx), plyText(idx + 1), plyText(idx + 2));
  plySetRoles(PLY_REST_ROLES);
  track.style.transform = `translateY(${-PLY_SLOT}px)`;
  void track.offsetWidth;
  if (wrap) wrap.classList.remove('ply-instant');
}

function plyRestTrack(animate) {
  const track = $('#ply-track');
  if (!track) return;
  clearTimeout(plyAnimTimer);
  clearTimeout(plyBlurTimer);
  plyAnimating = false;
  plyPendingIdx = null;
  $('#pulse-lyric')?.classList.remove('ply-rolling');
  if (!animate) {
    track.style.transition = 'none';
    track.style.transform = `translateY(${-PLY_SLOT}px)`;
    void track.offsetWidth;
    track.style.transition = '';
  }
}

/* Длительность шага от пауз между строками: короткие строки — быстрее, длинные —
   тягучее плавание. CSS-переходы читают --ply-dur с wrap. */
function plyStepDuration(idx, dir) {
  const d = state.lyricsData;
  const cur = Number(d?.synced?.[idx]?.t);
  const other = Number(d?.synced?.[idx - dir]?.t);
  const gap = Number.isFinite(cur) && Number.isFinite(other) ? Math.abs(cur - other) : 0;
  return Math.round(Math.min(950, Math.max(230, (gap || 1.2) * 650)));
}

function plyStep(dir, idx) {
  const track = $('#ply-track');
  const wrap = $('#pulse-lyric');
  if (!track) return;
  const dur = plyStepDuration(idx, dir);
  if (wrap) wrap.style.setProperty('--ply-dur', dur + 'ms');
  void track.offsetWidth;
  plyAnimating = true;
  plyPendingIdx = idx;
  plySetRoles(dir > 0
    ? ['slot-far', 'slot-far', 'slot-prev', 'slot-now', 'slot-next']
    : ['slot-prev', 'slot-now', 'slot-next', 'slot-far', 'slot-far']);
  track.style.transform = `translateY(${dir > 0 ? -2 * PLY_SLOT : 0}px)`;
  // Блюр движения: смазываем весь трек на середине шага и снимаем к концу —
  // в покое filter нет, текст резкий.
  if (wrap) {
    wrap.classList.add('ply-rolling');
    clearTimeout(plyBlurTimer);
    plyBlurTimer = setTimeout(() => wrap.classList.remove('ply-rolling'), Math.round(dur * 0.5));
  }
  plyAnimTimer = setTimeout(() => plyShowRest(idx), dur + 40);
}

function updatePulseLyrics(prevText, curText, nextText, idx) {
  const track = $('#ply-track');
  if (!track) return;
  const last = plyLastIdx;
  plyLastIdx = idx;
  if (last === null || Math.abs(idx - last) !== 1) {
    plyShowRest(idx);
    return;
  }
  if (plyAnimating) {
    // Строка сменилась быстрее анимации: мгновенно доводим предыдущий шаг
    // (роли уже в целевом состоянии, поэтому снап не виден) и шагаем дальше.
    plyShowRest(plyPendingIdx ?? last);
  }
  plyStep(idx > last ? 1 : -1, idx);
}

/* Выравнивание авто-таймингов по вокальной энергии (без нейросетей): собираем огибающую
   мид-диапазона во время воспроизведения и сдвигаем старты строк к ближайшим вокальным атакам. */
let vocalAlign = null;
function sampleVocalEnergy(d, t) {
  const data = getFreq().data;
  let mid = 0;
  for (let i = 15; i <= 50; i++) mid += data[i] || 0;
  mid /= 36 * 255;
  if (!vocalAlign || vocalAlign.trackId !== state.current?.id) {
    vocalAlign = { trackId: state.current?.id, samples: [], ema: mid, lastRecompute: 0 };
  }
  const st = vocalAlign;
  st.ema += (mid - st.ema) * 0.35;
  const lastS = st.samples[st.samples.length - 1];
  if (lastS && t < lastS.t - 2) st.samples.length = 0; // перемотка назад — собранная история недействительна
  if (!lastS || t - lastS.t >= 0.1) st.samples.push({ t, e: st.ema });
  if (st.samples.length > 3600) st.samples.splice(0, 600);
  if (t - st.lastRecompute > 4 && st.samples.length > 40) {
    st.lastRecompute = t;
    realignAutoSynced(d, st.samples);
  }
}
function realignAutoSynced(d, samples) {
  let maxE = 0;
  for (const s of samples) if (s.e > maxE) maxE = s.e;
  if (maxE < 0.05 || !(curDuration() > 10)) return;
  const thr = maxE * 0.35;
  const onsets = [];
  let below = true, belowSince = samples[0].t;
  for (const s of samples) {
    if (s.e < thr) { if (!below) { below = true; belowSince = s.t; } }
    else if (below && s.t - belowSince >= 0.7) { onsets.push(s.t); below = false; }
  }
  if (onsets.length < 3) return;
  let prev = -1, changed = false;
  for (let i = 0; i < d.synced.length; i++) {
    const line = d.synced[i];
    if (!line.text) continue;
    const pred = Number(line.t) || 0;
    let best = null, bd = Infinity;
    for (const o of onsets) { const dd = Math.abs(o - pred); if (dd < bd) { bd = dd; best = o; } }
    let nt = (best !== null && bd <= 2.5) ? Math.max(0, best - 0.08) : pred;
    if (nt <= prev) nt = pred;
    if (nt !== pred) { line.t = +nt.toFixed(2); changed = true; }
    prev = Number(line.t) || 0;
  }
  if (changed) {
    d.aligned = true;
    state.activeLyricIdx = -1;
  }
}

let plyFillRaf = 0, plyFillLast = '';
function updatePlyFill(idx) {
  if (!state.pulseOpen) return;
  const fill = document.querySelector('.ply.slot-now .ply-fill');
  const d = state.lyricsData;
  if (!fill || !d || !d.synced || idx < 0 || idx >= d.synced.length) return;
  const start = Number(d.synced[idx]?.t) || 0;
  const end = idx + 1 < d.synced.length ? Number(d.synced[idx + 1]?.t) : start + 4;
  // Синхронизация начинается с фактического первого слова строки. Ранний
  // запас в 150 мс показывал следующую строку до начала вокала.
  const t = curTime() + getOffsetSec();
  const pr = end > start ? Math.max(0, Math.min(1, (t - start) / (end - start))) : 1;
  const clip = `inset(0 ${(1 - pr) * 100}% 0 0)`;
  if (clip !== plyFillLast) { plyFillLast = clip; fill.style.clipPath = clip; }
}
/* Заливка ведётся своим rAF-циклом в пульсе: бэкенды шлют timeupdate лишь 4-5 раз/сек,
   отчего заливка дёргалась ступенями. */
function plyFillLoop() {
  plyFillRaf = requestAnimationFrame(plyFillLoop);
  updatePlyFill(state.activeLyricIdx);
}

function syncLyricTime() {
  const d = state.lyricsData;
  if (!d || !d.synced || !d.synced.length) return;
  if (!state.pulseOpen && !(state.panelOpen && state.panelTab==='lyrics') &&
      !(state.route==='now' && state.npLyricsOpen) && !d.autoSynced) return;
  const fitted = fitAutoSyncedDuration(d);
  // Apply manually edited timings if any (не пересчитываем каждый кадр — только при смене правок или рефите)
  const trackId = lyricKey();
  const edits = (state.store.settings.lyricEdits || {})[trackId];
  if (Array.isArray(edits) && (edits !== syncLyricTime._edits || fitted || d!==syncLyricTime._data)) {
    syncLyricTime._data=d;
    syncLyricTime._edits = edits;
    edits.forEach((tv, i) => { if (d.synced[i]) d.synced[i].t = Number(tv) || 0; });
  }
  const offset = getOffsetSec();
  // Не опережаем аудио: строка переключается ровно на своём тайминге.
  const t = curTime() + offset;
  if (d.autoSynced && !d.aligned && !edits && !$('#ai-fix')?.disabled) sampleVocalEnergy(d, t);
  let idx = -1;
  for (let i = 0; i < d.synced.length; i++) {
    if (d.synced[i].t <= t) idx = i;
    else break;
  }
  if (idx === state.activeLyricIdx) { updatePlyFill(idx); return; }
  state.activeLyricIdx = idx;

  const plyEll = $('#ply-ellipsis');

  const prevText = idx >= 1 ? (d.synced[idx - 1]?.text || '') : '';
  const curText = idx >= 0 ? (d.synced[idx]?.text || '') : '';
  const nextText = idx + 1 < d.synced.length ? (d.synced[idx + 1]?.text || '') : '';

  // Instrumental pause = blank synced entry is active, or intro before first line.
  // Never hide the center when the current line actually has text.
  let inPause = false;
  if (idx < 0) {
    const firstT = d.synced[0]?.t || 0;
    if (firstT - t > 2) inPause = true;
  } else if (!curText.trim()) {
    inPause = true;
  }

  if (state.pulseOpen) {
    updatePulseLyrics(prevText, curText, nextText, idx);
    updatePlyFill(idx);
    if (plyEll) plyEll.classList.toggle('show', inPause);
  }

  for (const container of [state.panelOpen && state.panelTab === 'lyrics' ? $('#panel-body') : null, state.npLyricsOpen ? $('.np-lyrics') : null]) {
    if (!container) continue;
    const nodes = $$('.ly', container);
    nodes.forEach((n, i) => {
      n.classList.toggle('now', i === idx);
      n.classList.toggle('past', i < idx);
    });
    if (!(Number(container.dataset.manualUntil)>performance.now()) && idx >= 0 && nodes[idx]) {
      const target = nodes[idx];
      const top = target.offsetTop - container.clientHeight * 0.42 + target.clientHeight / 2;
      container.scrollTo({ top: Math.max(0, top), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
  }
}

/* ----------------------------------------------------------------- panel */
function setPanel(open, tab = state.panelTab, persist = true) {
  if (state.route==='now' && open && tab==='lyrics') {
    if (state.panelOpen) setPanel(false,state.panelTab,false);
    if (!state.npLyricsOpen) $('#np-ly-btn')?.click();
    return;
  }
  state.panelOpen = open;
  state.panelTab = tab;
  document.body.classList.toggle('panel-open', open);
  $$('#panel-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  syncControlStates();
  if (open) renderPanel();
  else $('#panel-body').replaceChildren();
  if (persist && tab==='lyrics') {
    state.store.settings.lyricsOpen = open;
    saveSettings();
  }
}

function publishRoomState() {
  if (state.store.room?.role !== 'host') return;
  const queue = state.queue.filter(t => t.source !== 'local');
  if (state.current && state.current.source !== 'local' && !queue.some(t => t.id === state.current.id)) queue.unshift(state.current);
  return bliss.room.publish({
    queue: queue.map(stripTrack), index: queue.indexOf(state.current),
    currentId: state.current?.id || null, pos: curTime(), playing: !isPaused()
  }).catch(() => null);
}

// Correct playback drift and refresh the snapshot available to late joiners.
setInterval(() => {
  if (state.store.room?.role === 'host' && state.current) publishRoomState();
}, 5000);

let pendingPlayback;
async function applyRemoteRoomState(snap) {
  const room = state.store.room;
  if (!room || !snap || (snap.code && snap.code !== room.code)) return;
  if (snap.__closed || snap.__membersOnly) {
    if (snap.__closed) {
      state.store.room = null;
      state.roomMeId = '';
      toast(snap.__closed);
    } else {
      room.members = snap.members;
      publishRoomState();
    }
    if (state.panelOpen && state.panelTab === 'room') renderPanel();
    return;
  }
  if (room.role !== 'guest') return;
  if (state.roomApplying) { pendingPlayback = snap; return; }
  state.roomApplying = true;
  try {
    state.queue = snap.queue.map(stripTrack);
    state.origQueue = state.queue.slice();
    state.index = state.queue[snap.index]?.id === snap.currentId ? snap.index : state.queue.findIndex(t => t.id === snap.currentId);
    if (state.index < 0) {
      if (state.current && !isPaused()) await togglePlay();
      return;
    }
    const changed = state.current?.id !== snap.currentId;
    if (changed) await loadAndPlay(state.queue[state.index], snap);
    if (state.store.room?.code !== room.code || pendingPlayback) return;
    if (changed && state.backend === 'yt') return;
    const pos = snap.pos + (snap.playing ? Math.max(0, Date.now()-snap.at)/1000 : 0);
    if (Math.abs(curTime()-pos) > (changed ? 0.4 : 1.5)) seekTo(pos);
    if (snap.playing === isPaused()) await togglePlay();
    if (state.panelOpen && state.panelTab === 'queue') renderPanel();
  } finally {
    state.roomApplying = false;
    const next = pendingPlayback;
    pendingPlayback = null;
    if (next) applyRemoteRoomState(next);
  }
}

function renderRoomPanel(body) {
  body.onscroll = null;
  const room = state.store.room;
  const serverUrl = state.store.settings?.roomServerUrl || '';
  if (!room?.code) {
    body.innerHTML = `<div class="ly-empty" style="padding:32px 12px 24px"><div class="glyph">${icon('users')}</div><b>Слушайте вместе</b><span>Введите 6 букв или цифр. Регистр важен.</span></div>
    <div style="display:flex;flex-direction:column;gap:8px;padding:0 10px">
      <button class="btn btn-white" id="room-create">Создать комнату</button>
      <div style="display:flex;gap:8px"><input id="room-join-code" class="set-input" placeholder="Код · 6 символов" maxlength="6" autocapitalize="none" style="min-width:0" autocomplete="off" spellcheck="false"><button class="btn btn-ghost" id="room-join">Войти</button></div>
      <div class="room-note">${serverUrl ? 'Подключение через сервер комнат из настроек.' : 'Через HiveMQ передаются зашифрованные имена и очередь YouTube и SoundCloud. Кто знает код, может войти. Локальные файлы не передаются.'}</div>
    </div>`;
    async function connect(host) {
      const create = $('#room-create'), join = $('#room-join');
      const button = host ? create : join;
      const label = button.textContent;
      create.disabled = join.disabled = true;
      button.textContent = 'Подключение…';
      try {
        const result = host ? {room:await bliss.room.create()} : await bliss.room.join($('#room-join-code').value);
        if (!result.room) return toast(result.error || 'Не удалось подключиться', 4500);
        state.store.room = result.room;
        state.roomMeId = result.room.meId;
        if (state.panelOpen) renderPanel();
        if (host) publishRoomState();
        else if (result.room.state) await applyRemoteRoomState({...result.room.state,code:result.room.code});
        toast(host ? 'Комната создана' : 'Вы в комнате');
      } catch (err) { toast(ipcErr(err) || 'Нет связи с комнатой', 4500); }
      finally { create.disabled = join.disabled = false; button.textContent = label; }
    }
    $('#room-create').onclick = () => connect(true);
    $('#room-join').onclick = () => connect(false);
    $('#room-join-code').onkeydown = e => { if (e.key === 'Enter') $('#room-join').click(); };
    return;
  }
  const members = (room.members || []).map(mb => `<div class="room-member">${icon('user')}<b>${esc(mb.name || 'Гость')}</b>${mb.id === (state.roomMeId || room.meId) ? '<span>(вы)</span>' : ''}</div>`).join('');
  body.innerHTML = `<div class="q-label">комната · ${esc(room.role === 'host' ? 'вы создатель' : 'гость')}</div>
  <button class="room-code" id="room-copy" title="Скопировать код">${esc(room.code)}</button>
  <div class="room-note" style="text-align:center">Нажмите на код, чтобы скопировать. Воспроизведением управляет создатель.</div>
  ${room.role === 'host' && state.current?.source === 'local' ? '<div class="room-warning">Этот файл слышите только вы. Чтобы слушать вместе, выберите трек YouTube или SoundCloud.</div>' : ''}
  <div class="q-label">участники (${(room.members || []).length})</div>
  <div class="room-members">${members || '<div class="room-note">Пока только вы</div>'}</div>
  <div style="display:flex;gap:8px;padding:10px">
    ${room.role === 'host' ? '<button class="btn btn-ghost sm" id="room-sync-now" style="flex:1">Обновить очередь</button>' : ''}
    <button class="btn btn-ghost sm" id="room-leave">Покинуть</button>
  </div>`;
  $('#room-copy').onclick = () => navigator.clipboard.writeText(room.code)
    .then(() => toast('Код скопирован')).catch(() => toast('Не удалось скопировать код'));
  $('#room-sync-now')?.addEventListener('click', async () => {
    const result = await publishRoomState();
    toast(!result?.ok ? 'Нет связи с комнатой' : state.current?.source === 'local' ? 'Локальные файлы не передаются' : 'Очередь отправлена');
  });
  $('#room-leave')?.addEventListener('click', async () => {
    await bliss.room.leave().catch(() => {});
    state.store.room = null;
    state.roomMeId = '';
    renderPanel();
    toast('Вы покинули комнату');
  });
}

function renderPanel(limit=60) {
  const body = $('#panel-body');
  body.onwheel=body.ontouchmove=null;
  if (state.panelTab === 'room') {
    renderRoomPanel(body);
    return;
  }
  if (state.panelTab === 'lyrics') {
    showLyrics(body,lyricsMarkup());
    state.activeLyricIdx = -1;
    syncLyricTime();
    return;
  }
  body.onscroll = null;
  if (!state.queue.length && !state.current) {
    body.innerHTML = `<div class="ly-empty"><div class="glyph">${icon('list')}</div><b>Очередь пуста</b><span>Запусти трек или бесконечную волну</span></div>`;
    return;
  }
  const count = state.queue.length-state.index-1;
  const upcoming = state.queue.slice(state.index + 1,state.index + 1 + limit);
  let html = '';
  if (state.current) {
    html += `<div class="q-label">сейчас играет</div>`;
    html += queueRowHtml(state.current, state.index, true);
  }
  const canRecommend = ['yt', 'sc'].includes(state.current?.source);
  html += `<div class="q-label q-next"><span>Далее${count ? ` · ${count}` : ''}</span>
    ${count ? `<button class="ly-sync-btn" id="q-clear">Очистить</button>` : ''}
    ${canRecommend ? `<button class="ly-sync-btn" data-action="fill-related">Похожие</button>` : ''}</div>`;
  if (upcoming.length) {
    html += `<div class="tracks">${upcoming.map((t, k) => queueRowHtml(t, state.index + 1 + k, false)).join('')}</div>`;
    if (count>limit) html+='<button class="btn btn-ghost sm" id="q-more">Показать ещё</button>';
  } else {
    const next = state.repeat === 'all' ? 'Список начнётся сначала'
      : state.repeat === 'one' ? 'Повтор текущего трека'
      : canRecommend && (state.store.settings.autoWave || state.wave) ? 'Подберу похожие треки автоматически' : 'Конец очереди';
    html += `<div class="ly-empty" style="padding:36px 12px"><span>${next}</span></div>`;
  }
  body.innerHTML = html;
  $('#q-more',body)?.addEventListener('click',()=>renderPanel(limit+60));
  $('#q-clear',body)?.addEventListener('click',()=>{
    const queue=state.queue;
    confirmModal('Очистить очередь?', 'Текущий трек продолжит играть.', 'Очистить', ()=>{
      if (queue===state.queue) clearUpcoming();
    });
  });
}

function queueRowHtml(t, qIdx, isCur) {
  return `<div class="trk q-item ${isCur ? 'current' : ''}" data-q-idx="${qIdx}" data-id="${esc(t.id)}">
    ${coverHtml(t.cover, 'trk-img')}
    <div class="trk-meta">
      <div class="trk-t" title="${esc(t.title)}">${esc(t.title)}</div>
      <div class="trk-s">${srcBadge(t)}<span>${esc(t.artist)}</span></div>
    </div>
    <div class="q-item-acts">
      ${qIdx>state.index+1 ? `<button class="icon-btn sm q-up" data-q-next="${qIdx}" title="Сыграть следующим">${icon('down')}</button>` : ''}
      ${isCur ? '' : `<button class="icon-btn sm q-rm" data-q-rm="${qIdx}" title="Убрать">${icon('x')}</button>`}
      <span class="trk-d">${t.duration ? fmtTime(t.duration) : ''}</span>
    </div>
  </div>`;
}

/* --------------------------------------------------------------- sidebar */
function renderProfile() {
  const chip = $('#profile-chip');
  if (!chip) return;
  const d = acct().discord;
  const ava = $('#pf-ava'), name = $('#pf-name'), sub = $('#pf-sub');
  if (!ava || !name || !sub) return;
  if (d && d.user) {
    ava.className = 'pf-ava';
    ava.style.backgroundImage = d.user.avatar ? cssUrl(d.user.avatar) : '';
    ava.innerHTML = d.user.avatar ? '' : esc(String(d.user.name || '?').trim()[0] || '?').toUpperCase();
    name.innerHTML = esc(d.user.name || 'Профиль') + profileBadges();
    sub.textContent = d.user.login ? '@' + d.user.login : 'Discord';
  } else {
    ava.className = 'pf-ava guest';
    ava.style.backgroundImage = '';
    ava.innerHTML = icon('user');
    name.innerHTML = 'Гость' + donorBadgeHtml();
    sub.textContent = 'Войти через Discord';
  }
}

function playlistTracks(pl) {
  if (!pl) return [];
  if (!pl.smart) return pl.tracks || [];
  const manual=pl.tracks||[];
  const merge=auto=>[...new Map([...manual,...auto].map(t=>[t.id,t])).values()];
  if (pl.smart.type === 'liked-recent') return merge(state.store.likes.slice(0,50));
  if (pl.smart.type === 'artist') {
    const needle = String(pl.smart.artist || '').trim().toLowerCase();
    if (!needle) return manual;
    const seen = new Set(), out = [];
    const pool = [...state.store.likes, ...state.store.playlists.flatMap(p => p.tracks || []), ...state.store.localFiles];
    for (const t of pool) {
      if (seen.has(t.id) || !String(t.artist || '').toLowerCase().includes(needle)) continue;
      seen.add(t.id);
      out.push(t);
      if (out.length >= 100) break;
    }
    return merge(out);
  }
  return pl.tracks || [];
}

function selSet() { return (state.selTracks ||= new Set()); }
function selTracksList() { return [...selSet()].map(id => state.currentTracksMap.get(id)).filter(Boolean); }
function refreshSelRows() {
  const set = selSet();
  $$('.trk[data-id]').forEach(el => {
    const on = set.has(el.dataset.id);
    el.classList.toggle('selected', on);
    el.querySelector('.sel-check')?.classList.toggle('on', on);
  });
}
function renderSelBar() {
  let bar = $('#sel-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'sel-bar';
    bar.hidden = true;
    bar.innerHTML = `<span id="sel-count"></span><button class="btn btn-white sm" id="sel-queue">В очередь</button><button class="btn btn-ghost sm" id="sel-playlist">В плейлист</button><button class="btn btn-ghost sm" id="sel-delete">Удалить</button><button class="btn btn-ghost sm" id="sel-clear">✕</button>`;
    document.body.appendChild(bar);
    $('#sel-queue').insertAdjacentHTML('beforebegin','<button class="btn btn-white sm" id="sel-next">После этого</button>');
    $('#sel-next').onclick=()=>{addToQueue(selTracksList(),true);clearSelTracks();};
    $('#sel-queue').addEventListener('click', () => {
      const tracks = selTracksList();
      addToQueue(tracks);
      toast(`Добавлено в очередь: ${tracks.length}`);
      clearSelTracks();
    });
    $('#sel-playlist').addEventListener('click', openSelPlaylistPicker);
    $('#sel-delete').addEventListener('click', deleteSelTracks);
    $('#sel-clear').addEventListener('click', () => clearSelTracks());
  }
  const n = selSet().size;
  bar.hidden = !n;
  document.body.classList.toggle('sel-active', !!n);
  const c = $('#sel-count');
  if (c) c.textContent = n ? `${n} выбрано` : '';
}
function clearSelTracks() {
  selSet().clear();
  state.selAnchor = null;
  refreshSelRows();
  renderSelBar();
}
function toggleSelTrack(id, shift = false) {
  const set = selSet();
  if (shift && state.selAnchor) {
    const ids = [...document.querySelectorAll('.trk[data-id]')].map(el => el.dataset.id);
    const a = ids.indexOf(state.selAnchor), b = ids.indexOf(id);
    if (a >= 0 && b >= 0) {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      for (let k = lo; k <= hi; k++) set.add(ids[k]);
    } else if (set.has(id)) set.delete(id); else set.add(id);
  } else {
    if (set.has(id)) set.delete(id); else set.add(id);
    state.selAnchor = id;
  }
  refreshSelRows();
  renderSelBar();
}
function openSelPlaylistPicker() {
  const tracks = selTracksList();
  if (!tracks.length) return;
  const m = $('#modal');
  const items = state.store.playlists.map(pl => `<button class="btn btn-ghost sm" data-sel-pl="${esc(pl.id)}" style="width:100%;justify-content:flex-start">${esc(pl.name)} · ${trackWord(playlistTracks(pl).length)}</button>`).join('');
  m.innerHTML = `<div class="modal-box"><div class="picker-head"><h3>В какой плейлист?</h3><button class="icon-btn sm" id="sel-pl-close">${icon('x')}</button></div><div style="display:flex;flex-direction:column;gap:6px;padding:4px 12px 12px">${items}<button class="btn btn-white sm" id="sel-pl-new">Новый плейлист</button></div></div>`;
  m.hidden = false;
  $('#sel-pl-close').onclick = closeModal;
  $$('#modal [data-sel-pl]').forEach(b => b.onclick = () => {
    const pl = state.store.playlists.find(p => p.id === b.dataset.selPl);
    if (!pl) return;
    let added = 0;
    for (const t of tracks) {
      if (!pl.tracks.some(x => x.id === t.id)) { pl.tracks.push(stripTrack(t)); added++; }
    }
    save('playlists');
    closeModal();
    toast(`Добавлено в «${pl.name}»: ${added}`);
    clearSelTracks();
    renderSideLib();
    if (state.route === 'playlist' || state.route==='library') renderView();
  });
  $('#sel-pl-new').onclick = () => { closeModal(); createPlaylistModal(tracks); };
}
function deleteSelTracks() {
  const ids = selSet();
  if (!ids.size) return;
  confirmModal(`Удалить ${ids.size} треков?`, 'Убрать из любимых, плейлистов и локального списка. Сами файлы на диске не удаляются.', 'Удалить', () => {
    state.store.likes = state.store.likes.filter(t => !ids.has(t.id));
    save('likes');
    let changedPl = false;
    for (const pl of state.store.playlists) {
      const before = (pl.tracks || []).length;
      pl.tracks = (pl.tracks || []).filter(t => !ids.has(t.id));
      if (pl.tracks.length !== before) changedPl = true;
    }
    if (changedPl) save('playlists');
    const beforeLocal = state.store.localFiles.length;
    state.store.localFiles = state.store.localFiles.filter(t => !ids.has(t.id));
    if (state.store.localFiles.length !== beforeLocal) save('localFiles');
    if (Array.isArray(state.store.downloads)) {
      const nd = state.store.downloads.filter(id => !ids.has(id));
      if (nd.length !== state.store.downloads.length) { state.store.downloads = nd; save('downloads'); }
    }
    for (const id of ids) state.cachedIds.delete(id);
    clearSelTracks();
    renderSideLib();
    renderView();
    toast('Треки удалены из библиотеки');
  });
}

function renderSideLib() {
  const el = $('#side-lib');
  if (!el) return;
  let html = `
    <div class="lib-item ${state.route === 'playlist' && state.playlistId === 'likes' ? 'active' : ''}" data-open-pl="likes" title="Любимое">
      <div class="lib-thumb white">${icon('heart')}</div>
      <div><div class="lib-name">Любимое</div><div class="lib-sub">${trackWord(state.store.likes.length)}</div></div>
    </div>`;
  if (state.store.localFiles.length) {
    html += `
      <div class="lib-item ${state.route === 'playlist' && state.playlistId === 'local' ? 'active' : ''}" data-open-pl="local" title="Мои файлы">
        <div class="lib-thumb">${icon('folder')}</div>
        <div><div class="lib-name">Мои файлы</div><div class="lib-sub">${trackWord(state.store.localFiles.length)}</div></div>
      </div>`;
  }
  // Закреплённые плейлисты из подключённых аккаунтов — игра в один клик
  for (const pl of pinnedIds().map(findRemote).filter(Boolean)) {
    const cov = pl.cover || (pl.tracks || []).find(t => t.cover)?.cover || '';
    html += `
      <div class="lib-item ${state.route === 'playlist' && state.playlistId === pl.id ? 'active' : ''}" data-open-pl="${esc(pl.id)}" title="${esc(pl.title)}">
        <div class="lib-thumb" ${cov ? `style="background-image:${cssUrl(cov)}"` : ''}>${cov ? '' : icon('stack')}</div>
        <div><div class="lib-name">${esc(pl.title)}</div><div class="lib-sub">${trackWord((pl.tracks || []).length)}</div></div>
        <button class="lib-play" data-play-pl="${esc(pl.id)}" title="Играть">${icon('play')}</button>
      </div>`;
  }
  const folderOrder = [];
  for (const pl of state.store.playlists) { const f = pl.folder || ''; if (!folderOrder.includes(f)) folderOrder.push(f); }
  for (const folder of folderOrder) {
    const inFolder = state.store.playlists.filter(p => (p.folder || '') === folder);
    if (folder) {
      const closed = state.closedFolders?.has(folder);
      html += `<div class="lib-folder-head" data-folder="${esc(folder)}" title="${esc(folder)}">${icon('folder')}<span>${esc(folder)}</span><small>${trackWord(inFolder.length)}</small></div>`;
      if (closed) continue;
    }
    for (const pl of inFolder) {
      const pts = playlistTracks(pl);
      const cov = pts.find(t => t.cover)?.cover || '';
      html += `
      <div class="lib-item ${state.route === 'playlist' && state.playlistId === pl.id ? 'active' : ''}" data-open-pl="${esc(pl.id)}" title="${esc(pl.name)}">
        <div class="lib-thumb" ${cov ? `style="background-image:${cssUrl(cov)}"` : ''}>${cov ? '' : icon('stack')}</div>
        <div><div class="lib-name">${esc(pl.name)}</div><div class="lib-sub">${trackWord(pts.length)}</div></div>
      </div>`;
    }
  }
  el.innerHTML = html;
}

function syncNavActive() {
  $$('#sidebar button[data-go], #tabbar button').forEach(el => {
    const g = el.dataset.go;
    if (!g) return;
    const active = g === state.route || (g === 'library' && state.route === 'playlist');
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
}

/* ----------------------------------------------------------- track lists */
function trackRowHtml(t, i, { big = false, ctx = '' } = {}) {
  const cur = state.current?.id === t.id;
  const liked = isLiked(t.id);
  const cached = isCached(t.id);
  state.currentTracksMap.set(t.id, t);
  const selected = state.selTracks?.has(t.id);
  return `<div class="trk ${big ? 'big' : ''} ${cur ? 'current' : ''} ${selected ? 'selected' : ''}" data-id="${esc(t.id)}" data-idx="${i}" data-ctx="${esc(ctx)}">
    <div class="trk-n"><button class="sel-check ${selected ? 'on' : ''}" data-sel="${esc(t.id)}" title="Выбрать">${icon('check')}</button><span>${big ? String(i + 1).padStart(2, '0') : i + 1}</span>${icon('play')}<div class="bars"><i></i><i></i><i></i></div></div>
    ${coverHtml(t.cover, 'trk-img')}
    <div class="trk-meta">
      <div class="trk-t" title="${esc(t.title)}">${esc(t.title)}</div>
      <div class="trk-s">${srcBadge(t)}${cached ? '<i class="cached-dot" title="В кэше"></i>' : ''}<span>${esc(t.artist)}</span></div>
    </div>
    <div class="trk-acts">
      <button class="icon-btn sm ${liked ? 'liked' : ''}" data-like-id="${esc(t.id)}" title="В любимое">${icon('heart')}</button>
      <button class="icon-btn sm mmore" data-more-id="${esc(t.id)}" data-more-idx="${i}" title="Ещё">${icon('more')}</button>
    </div>
    <div class="trk-d">${t.duration ? fmtTime(t.duration) : ''}</div>
  </div>`;
}

function cardHtml(t, i, ctx) {
  state.currentTracksMap.set(t.id, t);
  return `<button class="card ${state.current?.id === t.id ? 'current' : ''}" data-id="${esc(t.id)}" data-card-idx="${i}" data-ctx="${esc(ctx)}" title="${esc(t.title)} — ${esc(t.artist)}">
    ${coverHtml(t.cover, 'card-img')}
    <span class="card-text"><b>${esc(t.title)}</b><small>${esc(t.artist)}</small></span>
    <span class="card-control">${icon('play')}${icon('pause')}</span>
  </button>`;
}

function registerCtx(name, list) {
  state.listContexts[name] = list;
}

// Queue the complete collection, but only build the rows the user has requested.
function trackPage(ctx, offset=0) {
  const tracks=state.listContexts[ctx];
  const end=Math.min(offset+80,tracks.length);
  const rows=tracks.slice(offset,end).map((t,i)=>trackRowHtml(t,offset+i,{ctx})).join('');
  return rows+(end<tracks.length ? `<button class="btn btn-ghost sm more-tracks" data-more-tracks="${esc(ctx)}" data-offset="${end}">Показать ещё · ${end} из ${tracks.length}</button>` : '');
}

/* ---------------------------------------------------------- scene cleanup */
function cleanupViewVisuals() {
  if (state.homeSilk) { state.homeSilk.stop(); state.homeSilk = null; }
  if (state.coverRing) { state.coverRing.stop(); state.coverRing = null; }
}

function startViewVisuals() {
  if (state.pulseOpen) return;
  const silk=$('.home-wave > svg path'), ring=$('#np-ring');
  if (silk && !state.homeSilk) state.homeSilk=createHomeSilk(silk,()=>isPaused()?0:getFreq().level);
  if (ring && !state.npLyricsOpen && !state.coverRing) state.coverRing=createCoverRing(ring,getFreq);
}

function updateHeroWaveLabel() {
  const btn = $('#hero-wave-btn');
  if (!btn) return;
  const active = state.wave && state.current;
  const playing = active && !isPaused();
  btn.setAttribute('aria-label', playing ? 'Приостановить волну' : active ? 'Продолжить волну' : 'Запустить волну');
  $('.play-btn', btn).innerHTML = icon(playing ? 'pause' : 'play');
  $('small', btn).textContent = active ? state.current.title : 'Микс по твоему вкусу';
}

/* ----------------------------------------------------------------- views */
function go(route, opts = {}) {
  if (route==='now' && state.route!=='now') {
    state.beforeNow={route:state.route, scroll:$('#view').scrollTop, panel:state.panelOpen, tab:state.panelTab};
    if (state.panelOpen) setPanel(false,state.panelTab,false);
  }
  const leavingNow=state.route==='now' && route!=='now';
  if (leavingNow && state.panelOpen) setPanel(false,state.panelTab,false);
  if (route === 'playlist' && opts.playlistId) state.playlistId = opts.playlistId;
  state.route = route;
  document.body.classList.toggle('np-open', route === 'now');
  syncNavActive();
  renderSideLib();
  renderView();
  if (leavingNow && state.beforeNow?.route===route) {
    $('#view').scrollTop=state.beforeNow.scroll;
    if(state.beforeNow.panel) setPanel(true,state.beforeNow.tab,false);
  }
  if (route === 'search') {
    $('#search-input')?.focus({ preventScroll: true });
  }
}

function renderView() {
  cleanupViewVisuals();
  resetTrackLists();
  const view = $('#view');
  const scrollTop = state.route === 'settings' && $('.settings-section', view) ? view.scrollTop : 0;
  if (state.route === 'home') renderHome(view);
  else if (state.route === 'search') renderSearch(view);
  else if (state.route === 'now') renderNow(view);
  else if (state.route === 'library') renderLibrary(view);
  else if (state.route === 'playlist') renderPlaylist(view);
  else if (state.route === 'settings') renderSettings(view);
  view.scrollTop = scrollTop;
}

/* HOME */
function resetTrackLists() {
  state.listContexts = {};
  for (const id of state.currentTracksMap.keys()) {
    if (!state.selTracks.has(id) && id !== state.current?.id) state.currentTracksMap.delete(id);
  }
}

function personalHtml() {
  const {favourites, picks} = personalShelves(state.store, state.cachedIds);
  const mixes = picks.map(({title,icon:mark,tracks},i) => {
    registerCtx(`pick-${i}`,tracks);
    return `<button class="pick" data-play-list="pick-${i}" title="Играть: ${esc(title)}">
      <span class="pick-mark">${icon(mark)}</span>
      <span class="card-text"><b>${esc(title)}</b><small>${trackWord(tracks.length)}</small></span>
      ${icon('play')}
    </button>`;
  });
  const artists = favourites.map(({name,cover,tracks},i) => {
    registerCtx(`artist-${i}`,tracks);
    return `<button class="artist" data-play-list="artist-${i}" title="Играть: ${esc(name)}">
      ${coverHtml(cover,'artist-cover','user')}<span>${esc(name)}</span>
    </button>`;
  });
  return `${mixes.length ? `<div class="h2">Для тебя</div><div class="picks">${mixes.join('')}</div>` : ''}
    ${artists.length ? `<div class="h2">Любимые исполнители<button class="more" data-open-lib="artists">Все</button></div>
    <div class="favourites">${artists.join('')}</div>` : ''}`;
}

function renderHome(root) {
  const { history, likes, localFiles } = state.store;
  const pinned = pinnedIds().map(findRemote).filter(Boolean);
  const [tab, title, tracks] = history.length ? ['history', 'Недавно слушали', history]
    : likes.length ? ['likes', 'Любимое', likes] : ['local', 'Мои файлы', localFiles];
  registerCtx('home-picks', tracks);
  root.innerHTML = `<div class="view home">
    <button class="home-wave" id="hero-wave-btn">
      <span class="play-btn"></span>
      <span><b>Твоя волна</b><small></small></span>
      <svg viewBox="0 0 420 100" preserveAspectRatio="none" aria-hidden="true"><path/></svg>
    </button>

    ${tracks.length ? `
      <div class="h2">${title}<button class="more" data-open-lib="${tab}">${tab === 'history' ? 'Вся история' : 'Открыть все'}</button></div>
      <div class="cards">${tracks.slice(0, 6).map((t, i) => cardHtml(t, i, 'home-picks')).join('')}</div>
    ` : `
      <div class="home-start">
        <button class="btn btn-white" data-go="search">${icon('search')}Найти музыку</button>
        <button class="btn btn-ghost" data-action="import">${icon('import')}Добавить файлы</button>
      </div>
    `}

    ${personalHtml()}
    ${pinned.length ? `
      <div class="h2">Закреплённые</div>
      <div class="pl-cards">${pinned.map(pl => plCardHtml(pl, true)).join('')}</div>
    ` : ''}

    ${state.store.settings.sources?.sc !== false ? `
      <div class="h2">Сейчас популярно<button class="more" id="refresh-trend">Обновить</button></div>
      <div id="home-trend-box">${trendingHtml()}</div>` : ''}

  </div>`;

  startViewVisuals();
  updateHeroWaveLabel();
  $('#hero-wave-btn')?.addEventListener('click', () => {
    if (state.wave && state.current) togglePlay();
    else startWave();
  });
  $('#refresh-trend')?.addEventListener('click', () => loadTrending(true));
  $('#home-trend-box')?.addEventListener('click', e => {
    if (e.target.closest('#retry-trend')) loadTrending(true);
  });
  if ($('#home-trend-box') && !state.trending.length && !state.trendingLoading && !state.trendingErr) loadTrending();
}

function trendingHtml() {
  if (state.trendingLoading) return Array(6).fill('<div class="skel"></div>').join('');
  if (state.trending.length) {
    registerCtx('home-trend', state.trending);
    return `<div class="tracks">${state.trending.map((t, i) => trackRowHtml(t, i, { big: true, ctx: 'home-trend' })).join('')}</div>`;
  }
  if (state.trendingErr) {
    return `<div class="empty"><div class="glyph">${icon('wave')}</div><b>Подборка недоступна</b><span>${esc(state.trendingErr)}</span><button class="btn btn-ghost sm" id="retry-trend">Повторить</button></div>`;
  }
  return `<div class="empty"><div class="glyph">${icon('wave')}</div><b>Подбираю треки под твой вайб…</b></div>`;
}

let pendingTrending;
function loadTrending(force = false) {
  if (pendingTrending) return pendingTrending;
  if (state.trending.length && !force) return;
  pendingTrending = fetchTrending(force).finally(() => { pendingTrending = null; });
  return pendingTrending;
}

async function fetchTrending(force) {
  state.trendingLoading = true;
  state.trendingErr = '';
  const box = $('#home-trend-box');
  if (box) box.innerHTML = trendingHtml();
  try {
    const res = await bliss.trending(force);
    state.trending = Array.isArray(res) ? res : [];
    if (!state.trending.length) state.trendingErr = 'Не удалось загрузить треки из SoundCloud';
  } catch (e) {
    state.trendingErr = e?.message || 'Проверь подключение и движок yt-dlp';
  }
  state.trendingLoading = false;
  if (state.route === 'home') {
    const b = $('#home-trend-box');
    if (b) {
      b.innerHTML = trendingHtml();
    }
  }
}

/* SEARCH */
let searchDebounce = null;
let searchGeneration = 0;
function cancelSearch() {
  clearTimeout(searchDebounce);
  searchGeneration++;
  state.searchLoading = false;
}
function renderSearch(root) {
  const sources = [['all', 'Все'], ['yt', 'YouTube'], ['sc', 'SoundCloud'], ['local', 'Мои файлы']]
    .filter(([id]) => state.store.settings.sources?.[id] !== false);
  if (!sources.some(([id])=>id===state.searchSource)) {
    state.searchSource='all';
    state.searchResults=[];
  }
  root.innerHTML = `<div class="view">
    <div class="h1">Поиск</div>
    <div class="search-box">
      ${icon('search')}
      <input id="search-input" type="text" placeholder="Трек, артист или строка из песни…" value="${esc(state.searchQuery)}" autocomplete="off" spellcheck="false">
      <button class="search-clear" id="search-clear" ${state.searchQuery ? '' : 'hidden'} title="Очистить">${icon('x')}</button>
    </div>
    <div class="chips" id="search-chips">
      ${sources.map(([id, label]) =>
        `<button class="chip ${state.searchSource === id ? 'active' : ''}" data-src="${id}">${label}</button>`
      ).join('')}
    </div>
    <div id="search-body">${searchBodyHtml()}</div>
  </div>`;

  const input = $('#search-input');
  const clearBtn = $('#search-clear');
  input.addEventListener('input', () => {
    resetTrackLists();
    state.searchQuery = input.value;
    clearBtn.hidden = !state.searchQuery;
    cancelSearch();
    state.searchResults=[];
    $('#search-body').replaceChildren();
    if (!state.searchQuery.trim()) {
      state.searchResults = [];
      state.searchErr = '';
      $('#search-body').innerHTML = searchBodyHtml();
      return;
    }
    searchDebounce = setTimeout(runSearch, state.searchSource==='local'?0:110);
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      clearTimeout(searchDebounce);
      runSearch();
    }
  });
  clearBtn.addEventListener('click', () => {
    cancelSearch();
    state.searchQuery = '';
    input.value = '';
    clearBtn.hidden = true;
    state.searchResults = [];
    state.searchErr = '';
    $('#search-body').innerHTML = searchBodyHtml();
    input.focus();
  });
  $$('#search-chips .chip').forEach(ch => {
    ch.addEventListener('click', () => {
      state.searchSource = ch.dataset.src;
      $$('#search-chips .chip').forEach(x => x.classList.toggle('active', x === ch));
      if (state.searchQuery.trim()) runSearch();
      else $('#search-body').innerHTML = searchBodyHtml();
    });
  });
}

function searchBodyHtml() {
  if (state.searchLoading) return Array(6).fill('<div class="skel"></div>').join('');
  if (!state.searchQuery.trim()) {
    const recent = state.store.history.filter(t=>state.searchSource==='all'||t.source===state.searchSource).slice(0, 8);
    const suggestions = [...new Set(recent.map(t=>t.artist).filter(Boolean))].slice(0,5);
    if (!suggestions.length && state.searchSource!=='local') suggestions.push(...QUICK_SEARCHES);
    registerCtx('search-hist', recent);
    return `
      ${suggestions.length ? `<div class="chips">${suggestions.map(q => `<button class="chip" data-quick-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''}
      ${state.searchSource==='local'&&!state.store.localFiles.length ? '<button class="btn btn-ghost" data-action="import">Добавить файлы</button>' : ''}
      ${recent.length ? `<div class="h2">Недавно слушали</div><div class="tracks">${recent.map((t, i) => trackRowHtml(t, i, { ctx: 'search-hist' })).join('')}</div>` : ''}
    `;
  }
  if (state.searchErr && !state.searchResults.length) {
    return `<div class="empty"><div class="glyph">${icon('search')}</div><b>Ошибка поиска</b><span>${esc(state.searchErr)}</span></div>`;
  }
  if (!state.searchResults.length) {
    return `<div class="empty"><div class="glyph">${icon('search')}</div><b>Ничего не найдено</b><span>Попробуй другой запрос или источник</span></div>`;
  }
  registerCtx('search-res', state.searchResults);
  return `<div class="tracks">${trackPage('search-res')}</div>`;
}

async function searchSources(q,source,preview,scope='main'){
  if(source!=='all') return bliss.search(q,source,scope);
  let previewed=false;
  const [yt,sc]=await Promise.allSettled(['yt','sc'].map(async src=>{
    const rows=await bliss.search(q,src,scope);
    if(!previewed && rows?.length){
      previewed=true;
      preview(rows.slice());
    }
    return rows;
  }));
  if(yt.status==='rejected' && sc.status==='rejected') throw yt.reason;
  const videos=yt.value||[], tracks=sc.value||[], items=[];
  for(let i=0;i<Math.max(videos.length,tracks.length);i++){
    if(videos[i]) items.push(videos[i]);
    if(tracks[i]) items.push(tracks[i]);
  }
  return items;
}

async function runSearch() {
  cancelSearch();
  const q = state.searchQuery.trim();
  if (!q) return;
  const reqId = searchGeneration;
  state.searchLoading = true;
  state.searchErr = '';
  const body = $('#search-body');
  if (body) body.innerHTML = searchBodyHtml();

  const localHits = state.searchSource === 'local' || state.searchSource === 'all'
    ? matchingTracks(state.store.localFiles,q)
    : [];

  if (state.searchSource === 'local') {
    state.searchResults = localHits;
    state.searchLoading = false;
    if (state.route === 'search') $('#search-body').innerHTML = searchBodyHtml();
    return;
  }

  let onlineSrc = state.searchSource;
  if (onlineSrc === 'all') {
    const { yt = true, sc = true } = state.store.settings.sources || {};
    if (yt && !sc) onlineSrc = 'yt';
    else if (!yt && sc) onlineSrc = 'sc';
    else if (!yt && !sc) {
      state.searchResults = localHits;
      state.searchLoading = false;
      if (state.route === 'search') $('#search-body').innerHTML = searchBodyHtml();
      toast('Онлайн-источники выключены в настройках');
      return;
    }
  }

  try {
    const preview=rows=>{
      if(reqId!==searchGeneration || state.route!=='search') return;
      state.searchResults=[...localHits,...rows];
      state.searchLoading=false;
      $('#search-body').innerHTML=searchBodyHtml();
    };
    if(localHits.length && state.searchSource==='all') preview([]);
    const online = await searchSources(q, onlineSrc,preview);
    if (reqId !== searchGeneration) return;
    state.searchResults = state.searchSource === 'all' ? [...localHits, ...(online || [])] : (online || []);
  } catch (e) {
    if (reqId !== searchGeneration) return;
    state.searchErr = ipcErr(e);
    state.searchResults = state.searchSource === 'all' ? localHits : [];
  }
  state.searchLoading = false;
  if (state.route === 'search') $('#search-body').innerHTML = searchBodyHtml();
}

/* NOW PLAYING */
function renderNow(root) {
  const t = state.current;
  const dur = curDuration();
  const cur = curTime();
  root.innerHTML = `<div class="np ${state.npLyricsOpen ? 'lyrics-open' : ''}">
    <div class="np-top">
      <button class="icon-btn" id="np-close" title="Свернуть (Esc)">${icon('down')}</button>
      <div class="eyebrow">Сейчас играет</div>
      <button class="icon-btn" id="np-more" title="Действия с треком">${icon('more')}</button>
    </div>
    <div class="np-stage">
      <canvas id="np-ring"></canvas>
      ${coverHtml(t?.cover || '', 'np-cover')}
      <div class="np-lyrics"></div>
    </div>
    <div class="np-controls">
    <div class="np-info">
      <div>
        <div class="np-title" title="${esc(t?.title)}">${esc(t ? t.title : 'Ничего не играет')}</div>
        <div class="np-artist">${esc(t ? t.artist : 'Выбери трек или запусти волну')}</div>
      </div>
      <button class="icon-btn ${t && isLiked(t.id) ? 'liked' : ''}" data-like-id="${esc(t?.id || '')}" id="np-like" title="В любимое">${icon('heart')}</button>
    </div>
    <div class="np-prog">
      <div class="slider has-tip" id="np-seek"><i class="fill"></i><i class="knob"></i><span class="seek-tip">0:00</span></div>
      <div class="np-times"><span id="np-t-cur">${fmtTime(cur)}</span><span id="np-t-dur">${fmtTime(dur)}</span></div>
    </div>
    <div class="np-ctl">
      <button class="icon-btn" data-ctl="shuffle" title="Перемешать">${icon('shuffle')}</button>
      <button class="icon-btn" data-ctl="prev" title="Назад">${icon('prev')}</button>
      <button class="play-btn" data-ctl="play" title="Играть">${icon('play').replace('class="i"', 'class="i ic-play"')}${icon('pause').replace('class="i"', 'class="i ic-pause"')}<span class="spinner"></span></button>
      <button class="icon-btn" data-ctl="next" title="Далее">${icon('next')}</button>
      <button class="icon-btn" data-ctl="repeat" title="Повтор">${icon('repeat')}<b class="rep1">1</b></button>
    </div>
    <div class="np-tools">
      <button class="icon-btn ${state.npLyricsOpen ? 'on' : ''}" id="np-ly-btn" title="Текст" aria-pressed="${state.npLyricsOpen}">${icon('quote')}</button>
      <button class="icon-btn" data-panel="queue" title="Очередь">${icon('list')}</button>
      <button class="icon-btn" id="np-wave-btn" title="Волна по треку">${icon('wave')}</button>
      <button class="icon-btn" data-action="pulse" title="Пульс">${icon('pulse')}</button>
      <button class="icon-btn" data-pop="player" title="Настройки звука" aria-controls="popover" aria-expanded="false">${icon('eq')}</button>
    </div>
    <div class="vol"><button class="icon-btn" id="np-vol-btn" title="Выключить звук">${icon('vol')}</button>
      <div class="slider" id="np-vol"><i class="fill"></i><i class="knob"></i></div>
    </div>
    </div>
  </div>`;

  $('.np').style.setProperty('--np-art',cssUrl(t?.cover)||'none');
  $('#np-close').onclick=()=>go(state.beforeNow?.route||'home');
  $('#np-vol-btn').onclick=()=>$('#vol-btn').click();
  setSlider($('#np-vol'),audio.volume*100);
  bindSlider($('#np-vol'),setVolume,setVolume);
  function syncStage() {
    if (state.npLyricsOpen) {
      state.coverRing?.stop();
      state.coverRing=null;
      if (state.current) fetchLyricsFor(state.current);
      renderLyricsTargets();
    } else {
      $('.np-lyrics').replaceChildren();
      startViewVisuals();
    }
  }
  syncStage();
  const npSeek = $('#np-seek');
  bindSlider(npSeek, v => {
    state.seeking = true;
    $('#np-t-cur').textContent = fmtTime(v * curDuration());
  }, v => {
    state.seeking = false;
    seekTo(v * curDuration());
  }, v => fmtTime(v * curDuration()));
  $('#np-ly-btn')?.addEventListener('click', () => {
    state.npLyricsOpen = !state.npLyricsOpen;
    $('.np')?.classList.toggle('lyrics-open', state.npLyricsOpen);
    $('#np-ly-btn')?.classList.toggle('on', state.npLyricsOpen);
    $('#np-ly-btn').setAttribute('aria-pressed',String(state.npLyricsOpen));
    syncStage();
  });
  $('#np-wave-btn')?.addEventListener('click', () => state.current ? startWave(state.current) : startWave());
  $('#np-more')?.addEventListener('click', e => state.current && openTrackMenu(state.current, e.currentTarget));
  $('.np-cover')?.addEventListener('click', () => togglePlay());
  syncControlStates();
  updateProgressUI();
  state.activeLyricIdx = -1;
  syncLyricTime();
}

/* LIBRARY */
function stackImgHtml(tracks, fallbackIcon = 'stack') {
  const covers = tracks.map(t => t.cover).filter(Boolean).slice(0, 3);
  if (!covers.length) {
    return `<div class="stackimg"><i></i><i></i><i class="cover-ph">${icon(fallbackIcon)}</i></div>`;
  }
  while (covers.length < 3) covers.unshift(covers[0]);
  return `<div class="stackimg">${covers.slice(0, 3).map(c => `<i style="background-image:${cssUrl(c)}"></i>`).join('')}</div>`;
}

function renderLibrary(root) {
  root.innerHTML = `<div class="view">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div class="h1" style="margin-bottom:8px">Медиатека</div>
      <button class="btn btn-ghost sm" data-action="import">${icon('import')}<span>Добавить файлы</span></button>
    </div>
    <div class="lib-tabs">
      ${[['playlists', 'Плейлисты'], ['likes', 'Любимое'], ['local', 'Мои файлы'], ['history', 'История'], ['artists', 'Исполнители']].map(([id, label]) =>
        `<button class="${state.libTab === id ? 'active' : ''}" data-lib-tab="${id}">${label}</button>`
      ).join('')}
    </div>
    <div id="lib-body">${libBodyHtml()}</div>
  </div>`;

  $$('[data-lib-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.libTab = btn.dataset.libTab;
      $$('[data-lib-tab]').forEach(b => b.classList.toggle('active', b === btn));
      $('#lib-body').innerHTML = libBodyHtml();
      bindLibActions();
    });
  });
  bindLibActions();
}

function libBodyHtml() {
  if (state.libTab === 'playlists') {
    const cards = [
      `<div class="pl-card" data-open-pl="likes">
        ${stackImgHtml(state.store.likes, 'heart')}
        <div class="grow"><b>Любимое</b><small>${trackWord(state.store.likes.length)}</small></div>
        <button class="icon-btn" data-add-to-pl="likes" title="Добавить треки">${icon('plus')}</button>
        <button class="play-btn" data-play-pl="likes" title="Играть">${icon('play')}</button>
      </div>`,
      ...state.store.playlists.map(pl => {
        const tracks=playlistTracks(pl);
        return `<div class="pl-card" data-open-pl="${esc(pl.id)}">
        ${stackImgHtml(tracks, 'stack')}
        <div class="grow"><b>${esc(pl.name)}</b><small>${trackWord(tracks.length)}</small></div>
        <button class="icon-btn" data-add-to-pl="${esc(pl.id)}" title="Добавить треки">${icon('plus')}</button>
        <button class="play-btn" data-play-pl="${esc(pl.id)}" title="Играть">${icon('play')}</button>
      </div>`; }),
      ...remotePlaylists().map(pl => plCardHtml(pl, true)),
      `<div class="pl-card pl-add-card" data-action="new-playlist">
        <div>${icon('plus')}<div style="font-weight:700;margin-top:6px">Создать плейлист</div></div>
      </div>`
    ];
    return `<div class="pl-cards">${cards.join('')}</div>`;
  }
  if (state.libTab === 'likes') {
    if (!state.store.likes.length) return `<div class="empty"><div class="glyph">${icon('heart')}</div><b>Пока пусто</b><span>Нажимай на сердце у любимых треков</span></div>`;
    registerCtx('lib-likes', state.store.likes);
    return `<div class="tracks">${trackPage('lib-likes')}</div>`;
  }
  if (state.libTab === 'local') {
    if (!state.store.localFiles.length) {
      return `<div class="empty"><div class="glyph">${icon('folder')}</div><b>Нет локальных треков</b><span>Импортируй аудиофайлы или целую папку с компьютера</span><div class="set-actions" style="margin-top:8px"><button class="btn btn-white sm" data-action="import-files">Выбрать файлы</button><button class="btn btn-ghost sm" data-action="import-folder">Выбрать папку</button></div></div>`;
    }
    registerCtx('lib-local', state.store.localFiles);
    return `<div class="set-actions" style="margin-bottom:14px"><button class="btn btn-ghost sm" data-action="import-files">Добавить файлы</button><button class="btn btn-ghost sm" data-action="import-folder">Добавить папку</button></div>
      <div class="tracks">${trackPage('lib-local')}</div>`;
  }
  if (state.libTab === 'history') {
    if (!state.store.history.length) return `<div class="empty"><div class="glyph">${icon('clock')}</div><b>История пуста</b><span>Здесь появятся прослушанные треки</span></div>`;
    registerCtx('lib-hist', state.store.history);
    return `<div style="display:flex;justify-content:flex-end;margin-bottom:10px"><button class="btn btn-ghost sm" id="clear-history">Очистить историю</button></div>
      <div class="tracks">${state.store.history.map((t, i) => trackRowHtml(t, i, { ctx: 'lib-hist' })).join('')}</div>`;
  }
  if (state.libTab === 'artists') {
    const map = new Map();
    for (const t of [...state.store.likes, ...state.store.history, ...state.store.localFiles]) {
      const name = (t.artist || '').trim();
      if (!name || name === 'Неизвестный артист') continue;
      if (!map.has(name)) map.set(name, { name, cover: t.cover || '', count: 0 });
      const a = map.get(name);
      a.count++;
      if (!a.cover && t.cover) a.cover = t.cover;
    }
    const list = [...map.values()].sort((a, b) => b.count - a.count);
    if (!list.length) return `<div class="empty"><div class="glyph">${icon('disc')}</div><b>Нет артистов</b><span>Слушай музыку, чтобы здесь появились исполнители</span></div>`;
    return `<div class="artists" style="grid-auto-flow:row;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));grid-auto-columns:auto">${list.map(a => `
      <div class="artist" data-artist-q="${esc(a.name)}">
        <i ${a.cover ? `style="background-image:${cssUrl(a.cover)}"` : 'class="cover-ph"'}></i>
        <span>${esc(a.name)}</span>
      </div>`).join('')}</div>`;
  }
  return '';
}

function bindLibActions() {
  $('#clear-history')?.addEventListener('click', () => {
    confirmModal('Очистить историю?', 'Весь список прослушанных треков будет удалён.', 'Очистить', () => {
      state.store.history = [];
      save('history');
      renderView();
      toast('История очищена');
    });
  });
}

/* PLAYLIST */
function getPlaylistObj(id) {
  if (id === 'likes') return { id: 'likes', name: 'Любимое', tracks: state.store.likes, system: true, icon: 'heart' };
  if (id === 'local') return { id: 'local', name: 'Мои файлы', tracks: state.store.localFiles, system: true, icon: 'folder' };
  const remote = findRemote(id);
  if (remote) return { id: remote.id, name: remote.title, tracks: remote.tracks || [], remote: true, svc: remote.svc, icon: 'stack' };
  return state.store.playlists.find(p => p.id === id) || null;
}

function renderPlaylist(root) {
  const pl = getPlaylistObj(state.playlistId);
  if (!pl) return go('library');
  const tracks = playlistTracks(pl);
  const covers = [...new Set(tracks.map(t => t.cover).filter(Boolean))].slice(0, 4);
  const totalSec = tracks.reduce((s, t) => s + (t.duration || 0), 0);
  registerCtx('pl-' + pl.id, tracks);

  let mosaicHtml = '';
  if (covers.length >= 4) mosaicHtml = `<div class="mosaic">${covers.map(c => `<i style="background-image:${cssUrl(c)}"></i>`).join('')}</div>`;
  else if (covers.length >= 1) mosaicHtml = `<div class="mosaic one"><i style="background-image:${cssUrl(covers[0])}"></i></div>`;
  else mosaicHtml = `<div class="mosaic"><div class="ph">${icon(pl.icon || 'stack')}</div></div>`;

  root.innerHTML = `<div class="view">
    <div class="view-top"><button class="icon-btn" data-go="library" title="Назад">${icon('back')}</button></div>
    <div class="pl-head">
      ${mosaicHtml}
      <div>
        <div class="eyebrow">${pl.remote ? (pl.svc === 'yt' ? 'youtube' : 'soundcloud') : pl.system ? 'коллекция' : pl.smart ? 'смарт-подборка' : 'плейлист'}</div>
        <h1>${esc(pl.name)}</h1>
        <div class="sub" style="margin-top:8px">${trackWord(tracks.length)}${totalSec ? ` · ${fmtTime(totalSec)}` : ''}</div>
        <div class="acts">
          <button class="btn btn-white" id="pl-play-all" ${tracks.length ? '' : 'disabled'}>${icon('play')}<span>Слушать</span></button>
          <button class="btn btn-ghost sm" id="pl-shuffle-all" ${pl.tracks.length ? '' : 'disabled'}>${icon('shuffle')}</button>
          ${!pl.remote && pl.id !== 'local' ? `<button class="btn btn-ghost sm" id="pl-add-tracks" title="Найти песни или добавить из других плейлистов">${icon('plus')}<span>Добавить</span></button>` : ''}
          ${tracks.length ? `<button class="btn btn-ghost sm" id="pl-wave" title="Похожие">${icon('sparkle')}</button>` : ''}
          ${pl.id === 'local' ? `<button class="btn btn-ghost sm" data-action="import-files">${icon('plus')}<span>Добавить</span></button>` : ''}
          ${pl.remote ? `
            <button class="btn ${pinnedIds().includes(pl.id) ? 'btn-white' : 'btn-ghost'} sm" id="pl-pin">${pinnedIds().includes(pl.id) ? 'Закреплён' : 'Закрепить'}</button>
          ` : !pl.system ? `
            <button class="icon-btn" id="pl-folder" title="Папка">${icon('folder')}</button>
            <button class="icon-btn" id="pl-rename" title="Переименовать">${icon('layers')}</button>
            <button class="icon-btn" id="pl-delete" title="Удалить плейлист">${icon('trash')}</button>
          ` : ''}
        </div>
      </div>
    </div>
    ${tracks.length
      ? `<div class="tracks">${trackPage('pl-'+pl.id)}</div>`
      : `<div class="empty"><div class="glyph">${icon(pl.icon || 'stack')}</div><b>Плейлист пуст</b><span>Найди песни через поиск или перенеси из других плейлистов</span>${!pl.remote && pl.id !== 'local' ? `<button class="btn btn-white sm" id="pl-empty-add" style="margin-top:6px">${icon('plus')}<span>Добавить треки</span></button>` : ''}</div>`}
  </div>`;

  $('#pl-play-all')?.addEventListener('click', () => { state.shuffle = false; syncControlStates(); playQueue(tracks, 0); });
  $('#pl-shuffle-all')?.addEventListener('click', () => playQueue(shuffleArr(tracks), 0));
  $('#pl-add-tracks')?.addEventListener('click', () => openAddTracksModal(pl.id));
  $('#pl-empty-add')?.addEventListener('click', () => openAddTracksModal(pl.id));
  $('#pl-wave')?.addEventListener('click', () => startWave(tracks[Math.floor(Math.random() * tracks.length)]));
  $('#pl-pin')?.addEventListener('click', async () => {
    const on = !pinnedIds().includes(pl.id);
    try { state.store.pinned = await bliss.auth.pin(pl.id, on); } catch { return; }
    renderSideLib();
    renderView();
    toast(on ? 'Закреплено в боковом меню' : 'Откреплено');
  });
  $('#pl-folder')?.addEventListener('click', () => openFolderPicker(pl));
  $('#pl-rename')?.addEventListener('click', () => promptModal('Переименовать плейлист', pl.name, name => {
    pl.name = name;
    save('playlists');
    renderSideLib();
    renderView();
  }));
  $('#pl-delete')?.addEventListener('click', () => confirmModal(`Удалить «${pl.name}»?`, 'Плейлист будет удалён без возможности восстановления.', 'Удалить', () => {
    state.store.playlists = state.store.playlists.filter(p => p.id !== pl.id);
    save('playlists');
    toast('Плейлист удалён');
    go('library');
  }));
}

/* SETTINGS */
function accountsHtml() {
  const a = acct();
  const keys = state.store.hasKeys || {};
  const [bAct, bSvc] = String(state.acctBusy || '').split(':');

  const row = (svc, title, sub) => {
    const s = a[svc];
    let right;
    if (state.acctBusy && bSvc === svc) right = `<button class="btn btn-ghost sm" disabled>${bAct === 'sync' ? 'Синхронизирую…' : 'Подключаю…'}</button>`;
    else if (s) right = `<div class="set-actions">
        ${svc !== 'discord' ? `<button class="btn btn-ghost sm" data-acct-sync="${svc}">Синхронизировать</button>` : ''}
        <button class="btn btn-ghost sm" data-acct-out="${svc}">${svc === 'discord' ? 'Выйти' : 'Отключить'}</button>
      </div>`;
    else if (!keys[svc]) {
      right = '<button class="btn btn-ghost sm" disabled>Недоступно в этой сборке</button>';
    } else {
      right = `<button class="btn btn-white sm" data-acct-in="${svc}">${svc === 'discord' ? 'Войти через Discord' : 'Подключить'}</button>`;
    }

    const left = s
      ? `<div class="acct-id">${avaHtml(s.user)}<div><b>${esc(s.user?.name || title)}</b><small>${
          svc === 'discord'
            ? (s.user?.login ? '@' + esc(s.user.login) + ' · ' : '') + 'ID ' + esc(String(s.user?.id || '—'))
            : esc(s.user?.login || title + ' подключён')
        }</small></div></div>`
      : `<div><b>${title}</b><small>${sub}</small></div>`;
    return `<div class="set-row acct-row">${left}${right}</div>`;
  };

  const rows = [
    row('discord', 'Discord', 'Вход в Nuk: аватар, никнейм и сохранённая сессия'),
    row('google', 'YouTube', 'Плейлисты и лайкнутые видео из Google-аккаунта')
  ];
  if (a.discord) rows.push(`<div class="set-row"><b>Защита профиля</b><div class="set-actions">
    <button class="btn btn-ghost sm" data-action="set-pin">${icon('lock')}PIN профиля</button>
    ${state.store.accessConfigured?'<button class="btn btn-ghost sm" data-action="logout-all">Выйти на всех устройствах</button>':''}
  </div></div>`);
  // SoundCloud без ключей в сборке не показываем мёртвой кнопкой — строка появляется, когда сервис подключён или ключи внедрены.
  if (a.soundcloud || keys.soundcloud) rows.push(row('soundcloud', 'SoundCloud', 'Плейлисты и лайкнутые треки SoundCloud'));

  const pls = remotePlaylists();
  if (pls.length) {
    rows.push(`<div class="set-row"><div><b>Подключённые плейлисты</b><small>${trackWord(pls.reduce((n, p) => n + (p.tracks || []).length, 0))} кэшировано · закреплённые играют в один клик из меню и главной</small></div></div>`);
    for (const pl of pls) {
      const on = pinnedIds().includes(pl.id);
      rows.push(`<div class="set-row pl-row">
        <div class="acct-id"><span class="svc-badge">${pl.svc === 'yt' ? 'YT' : 'SC'}</span><div><b>${esc(pl.title)}</b><small>${trackWord((pl.tracks || []).length)}</small></div></div>
        <div class="set-actions">
          <button class="btn btn-ghost sm" data-open-pl="${esc(pl.id)}">Открыть</button>
          <button class="btn ${on ? 'btn-white' : 'btn-ghost'} sm" data-pin="${esc(pl.id)}">${on ? 'Закреплён' : 'Закрепить'}</button>
        </div>
      </div>`);
    }
  }
  return rows.join('');
}

function refreshAccountsHtml() {
  const g = $('#acct-group');
  if (!g) return;
  const main = $('#main');
  const scroll = main ? main.scrollTop : 0;
  g.innerHTML = accountsHtml();
  g.dispatchEvent(new Event('accounts-updated'));
  if (main) main.scrollTop = scroll;
}

function savedProfilesHtml() {
  const list = state.store.profiles || [];
  if (!list.length) return '';
  return `<div class="pp-switch-title">Аккаунты</div><div class="pp-switches">${list.map(p => {
    const svcs = [p.services?.discord ? 'Discord' : '', p.services?.google ? 'YouTube' : '', p.services?.soundcloud ? 'SoundCloud' : '', p.hasPin ? 'PIN' : ''].filter(Boolean).join(' · ');
    return `<div class="pp-switch${p.active ? ' active' : ''}">
      <button class="pp-switch-main" data-action="switch-profile" data-profile="${esc(p.id)}">${avaHtml(p, '')}<span><b>${esc(p.name)}</b><small>${esc(svcs || p.login || '')}</small></span>${p.active ? icon('check') : ''}</button>
      ${p.active ? '' : `<button class="pp-switch-x" data-action="remove-profile" data-profile="${esc(p.id)}" title="Убрать из списка">${icon('x')}</button>`}
    </div>`;
  }).join('')}</div>`;
}
function renderLoginProfiles() {
  const box = $('#login-profiles');
  if (box) box.innerHTML = savedProfilesHtml();
}
async function switchProfileFromUi(id, pin) {
  try {
    await bliss.auth.switchProfile(id, pin);
    await reloadStore();
    renderProfile();
    renderSideLib();
    if (!$('#login').hidden) { hideLogin(); await enterAfterGate(); }
    if (state.route === 'settings') renderView();
    toast('Аккаунт изменён');
  } catch (e) { toast(ipcErr(e) || 'Не удалось сменить аккаунт', 4000); }
}
async function removeProfileFromUi(id,pin) {
  try {
    await bliss.auth.removeProfile(id,pin);
    await reloadStore();
    renderLoginProfiles();
    toast('Аккаунт убран из списка');
  } catch (e) { toast(ipcErr(e) || 'Не удалось убрать аккаунт', 4000); }
}

async function loginFromUi() {
  if (state.acctBusy) return;
  state.acctBusy = 'in:discord';
  if (state.route === 'settings') refreshAccountsHtml();
  try {
    await bliss.auth.login('discord');
    state.store.account = { seen: true, via: 'discord' };
    save('account');
    await reloadStore();
    renderProfile();
    toast('С возвращением!');
  } catch (e) {
    toast(ipcErr(e) || 'Не удалось войти через Discord', 5000);
  }
  state.acctBusy = '';
  if (state.route === 'settings') refreshAccountsHtml();
}

async function logoutDiscord() {
  try { await bliss.auth.logout('discord'); } catch {}
  await reloadStore();
  state.store.account = { seen: false, via: '' };
  state.store.accounts = Object.assign({}, acct(), { discord: null });
  save('account');
  renderProfile();
  toast('Вы вышли из аккаунта');
  state.route = 'home';
  showLogin();
}

function bindAccounts() {
  const root = $('#acct-group');
  if (!root) return;
  root.addEventListener('click', async e => {
    const inn = e.target.closest('[data-acct-in]');
    if (inn) {
      const svc = inn.dataset.acctIn;
      if (state.acctBusy) return;
      state.acctBusy = 'in:' + svc;
      refreshAccountsHtml();
      try {
        await bliss.auth.login(svc);
        if (svc === 'discord') { state.store.account = { seen: true, via: 'discord' }; save('account'); }
        await reloadStore();
        renderProfile();
        toast(svc === 'discord' ? 'С возвращением!' : 'Аккаунт подключён');
      } catch (err) {
        toast(ipcErr(err) || 'Не удалось подключить аккаунт', 5000);
      }
      state.acctBusy = '';
      refreshAccountsHtml();
      return;
    }

    const out = e.target.closest('[data-acct-out]');
    if (out) {
      const svc = out.dataset.acctOut;
      if (state.acctBusy) return;
      try { await bliss.auth.logout(svc); } catch {}
      if (svc === 'discord') { logoutDiscord(); return; }
      await reloadStore();
      state.store.accounts = Object.assign({}, acct(), { [svc]: null });
      renderProfile();
      renderSideLib();
      refreshAccountsHtml();
      toast('Аккаунт отключён');
      return;
    }

    const sync = e.target.closest('[data-acct-sync]');
    if (sync) {
      const svc = sync.dataset.acctSync;
      if (state.acctBusy) return;
      state.acctBusy = 'sync:' + svc;
      refreshAccountsHtml();
      try {
        const r = await bliss.auth.sync(svc);
        await reloadStore();
        renderSideLib();
        toast(`Синхронизировано: ${r.playlists} ${plural(r.playlists, 'плейлист', 'плейлиста', 'плейлистов')} · ${trackWord(r.tracks)} · +${r.likes} в любимое`, 5000);
      } catch (err) {
        toast(ipcErr(err) || 'Синхронизация не удалась', 5500);
      }
      state.acctBusy = '';
      refreshAccountsHtml();
      return;
    }

    const pin = e.target.closest('[data-pin]');
    if (pin) {
      const id = pin.dataset.pin;
      const on = !pinnedIds().includes(id);
      try { state.store.pinned = await bliss.auth.pin(id, on); } catch { return; }
      refreshAccountsHtml();
      renderSideLib();
      toast(on ? 'Закреплено в боковом меню' : 'Откреплено');
    }
  });
}

function eqSummary(eq) {
  if (!eq?.enabled) return 'Выключен';
  if (winEq && !eq.gains?.some(Boolean)) return 'Включён · Ровный (0 дБ)';
  return 'Включён · ' + (EQ_PRESETS.find(p => p.id === eq.preset)?.name || 'Свои настройки');
}

async function syncLibrary(mode){
  const id=accountKey();
  if(id==='guest' || (mode==='auto'&&!state.store.cloudEnabled)) return;
  try{
    const message=await bliss.library.sync(mode,id);
    if(!message || id!==accountKey()) return;
    await reloadStore();
    if(id!==accountKey()) return;
    if(mode!=='auto'||state.route==='settings'||state.route==='library'||state.route==='playlist') renderView();
    renderSideLib();
    if(mode!=='auto'||!state.store.cloudEnabled) toast(message,4000);
  }catch(e){if(mode!=='auto') toast(ipcErr(e),5000);}
}
function renderSettings(root) {
  const s = state.store.settings;
  const expanded = $$('details[open]', root).map(section => section.id);
  root.innerHTML = `<div class="view">
    <div class="h1">Настройки</div>

    <details class="settings-section" id="settings-accounts">
      <summary>${icon('user')}<span>Аккаунты и безопасность</span>${icon('down')}</summary>
    <div class="set-group" id="acct-group">${accountsHtml()}</div>
    </details>
    <details class="settings-section" id="settings-updates">
      <summary>${icon('download')}<span>Версия и обновления</span>${icon('down')}</summary>
    <div class="set-group">
      <div class="set-row">
        <div><b>Nuk <span id="set-version">v${esc(appVersion)}</span></b><small id="update-result" aria-live="polite">Версия для Windows</small></div>
        <div class="set-actions">
          <button class="btn btn-ghost sm" id="set-update-check">Проверить обновления</button>
        </div>
      </div>
    </div>
    </details>
    <details class="settings-section" id="settings-appearance">
      <summary>${icon('sparkle')}<span>Внешний вид</span>${icon('down')}</summary>
    <div class="set-group">
      <div class="set-row">
        <b>Тема плеера</b>
        <div class="seg" role="group" aria-label="Тема плеера">
          <button data-theme-choice="dark">Тёмная</button>
          <button data-theme-choice="light">Светлая</button>
        </div>
      </div>
    </div>
    <div class="set-group"><div class="set-row accent-row"><b>Акцентный цвет</b>
      <div class="accent-options" role="group" aria-label="Акцентный цвет">
        ${Object.entries(accents).map(([key,[name,dark,light]])=>`<button data-accent-choice="${key}" title="${name}" aria-label="${name}" style="--dark:${dark};--light:${light}"></button>`).join('')}
      </div>
    </div></div>
    ${appearanceControls(s)}
    </details>
    <details class="settings-section" id="settings-sound">
      <summary>${icon('eq')}<span>Звук и воспроизведение</span>${icon('down')}</summary>
    <div class="set-group">
      <div class="set-row">
        <div><b>15-полосный эквалайзер</b><small id="eq-summary">${esc(eqSummary(s.eq))}</small></div>
        <button class="btn btn-ghost sm" data-pop="eq">Открыть</button>
      </div>
      <div class="set-row">
        <div><b>Качество звука</b><small id="set-quality-note">Free: до 128 кбит/с · Premium: до максимума источника</small></div>
        <div class="seg" id="set-quality">
          <button data-q="128">128</button><button data-q="256">256</button><button data-q="max">Макс</button>
        </div>
      </div>
      <div class="set-row">
        <div><b>Автоволна</b><small>Автоматически подбирать похожие треки в конце очереди</small></div>
        <button class="toggle ${s.autoWave !== false ? 'on' : ''}" data-set-toggle="autoWave"></button>
      </div>
    </div>
    </details>
    <details class="settings-section" id="settings-library">
      <summary>${icon('stack')}<span>Библиотека и хранение</span>${icon('down')}</summary>
    ${cloudControls(accountKey(),state.store.cloudEnabled)}
    <div class="set-group">
      <div class="set-row">
        <div><b>Медиатека на диске</b><small>Добавлено: ${trackWord(state.store.localFiles.length)}</small></div>
        <div class="set-actions">
          <button class="btn btn-ghost sm" data-action="import-files">Файлы</button>
          <button class="btn btn-ghost sm" data-action="import-folder">Папка</button>
          ${state.store.localFiles.length ? `<button class="btn btn-ghost sm" id="clear-local">Очистить</button>` : ''}
        </div>
      </div>
      <div class="set-row">
        <div><b>Кэш аудио</b><small id="set-cache-info">Загрузка информации…</small></div>
        <div class="set-actions">
          <button class="btn btn-ghost sm" id="open-cache">Папка</button>
          <button class="btn btn-ghost sm" id="clear-cache">Очистить</button>
        </div>
      </div>
      <div class="set-row">
        <div><b>Скачивания для офлайна</b><small id="set-downloads-info">—</small></div>
      </div>
      <div class="set-row"><b>Перенос библиотеки</b>
        <div class="set-actions">
          <button class="btn btn-ghost sm" id="lib-export">Экспорт библиотеки</button>
          <button class="btn btn-ghost sm" id="lib-import">Импорт библиотеки</button>
        </div>
      </div>
    </div>
    </details>
    <details class="settings-section" id="settings-connections">
      <summary>${icon('wave')}<span>Подключения и интеграции</span>${icon('down')}</summary>
    <div class="set-group">
      <div class="set-row">
        <div><b>YouTube</b><small>Поиск и стриминг музыки из YouTube</small></div>
        <button class="toggle ${s.sources?.yt !== false ? 'on' : ''}" data-set-toggle="yt"></button>
      </div>
      <div class="set-row">
        <div><b>SoundCloud</b><small>Поиск, тренды и рекомендации SoundCloud</small></div>
        <button class="toggle ${s.sources?.sc !== false ? 'on' : ''}" data-set-toggle="sc"></button>
      </div>
      <div class="set-row">
        <div><b>Быстрый запуск YouTube</b><small>Воспроизводить в фоне, пока трек сохраняется в кэш</small></div>
        <button class="toggle ${s.ytWebview !== false ? 'on' : ''}" data-set-toggle="ytWebview"></button>
      </div>
      <div class="set-row">
        <div><b>Статус в Discord</b><small>Показывать слушаемый трек в профиле Discord (Rich Presence)</small></div>
        <button class="toggle ${s.discordRpc !== false ? 'on' : ''}" data-set-toggle="discordRpc"></button>
      </div>
    </div>
    <div class="h2">Комнаты совместного прослушивания</div>
    <div class="set-group">
      <div class="set-row">
        <div><b>Сервер комнат (MQTT по WSS)</b><small>Оставьте пустым для автоматического подключения через HiveMQ. Для своего сервера нужен MQTT по WSS с доставкой собственных сообщений.</small></div>
      </div>
      <div class="set-row">
        <input class="set-input" id="room-server-url" placeholder="wss://…" value="${esc(s.roomServerUrl || '')}">
        <button class="btn btn-ghost sm" id="room-server-save">Сохранить</button>
      </div>
    </div>
    </details>
    <details class="settings-section" id="settings-support">
      <summary>${icon('crown')}<span>Premium и поддержка</span>${icon('down')}</summary>
    <div class="set-group">
      <div class="set-row">
        <div><b>Premium ${isPremium() ? '<span class="donor-badge">★ Активна</span>' : ''}</b><small id="set-premium-info">Загрузка статуса…</small></div>
        <button class="btn btn-ghost sm" id="set-premium-open">${icon('crown')}<span>${isPremium() ? (state.store.premium.expiresAt ? 'Продлить' : 'Активна') : 'Оформить'}</span></button>
      </div>
      <div class="set-row">
        <div><b>Донатер ${donorBadgeHtml()}</b><small id="set-support-info">Загрузка…</small></div>
        <button class="btn btn-white sm" id="set-support-open">${icon('heart')}<span>Поддержать проект</span></button>
      </div>
    </div>
    </details>
    <details class="settings-section" id="settings-system">
      <summary>${icon('gear')}<span>Система и диагностика</span>${icon('down')}</summary>
    <div class="set-group">
      <div class="set-row">
        <div><b>Производительность</b><small id="set-perf-note">Авто: оптимизации включаются, только если железо не тянет кадр</small></div>
        <div class="seg" id="set-performance">
          <button data-perf="auto" class="${(s.performance || 'auto') === 'auto' ? 'active' : ''}">Авто</button><button data-perf="low" class="${s.performance === 'low' ? 'active' : ''}">Низкая</button><button data-perf="full" class="${s.performance === 'full' ? 'active' : ''}">Полная</button>
        </div>
      </div>
      <div class="set-row">
        <div><b>yt-dlp</b><small id="set-ytdlp-ver">Проверяю версию…</small></div>
        <button class="btn btn-ghost sm" id="update-ytdlp">Обновить</button>
      </div>
      <div class="set-row"><b>Устранение неполадок</b>
        <div class="set-actions">
          <button class="btn btn-ghost sm" id="diag-copy">Скопировать диагностику</button>
          <button class="btn btn-ghost sm" id="replay-setup">Экран установки</button>
        </div>
      </div>
    </div>
    <details class="settings-admin" id="moderation-panel" hidden>
      <summary>Администрирование</summary>
      ${bliss.access ? '<div class="set-group"><div class="set-row"><div><b>Права и блокировки</b><small>Premium, донатеры и баны по Discord ID</small></div><button class="btn btn-white sm" id="manage-access">Управлять</button></div></div>' : ''}
      <div class="h2">Модерация жалоб</div>
      <div class="set-group" id="set-moderation"></div>
    </details>
    </details>
  </div>`;

  bindAccounts();

  applyTheme(s.theme);
  bindExtras(root,{settings:()=>state.store.settings,account:accountKey,save:saveSettings,sync:syncLibrary,
    confirm:confirmModal,notify:toast,refresh:k=>{
      if(k==='coverAccent') artwork(state.store.settings,state.current?.cover,true);
    }});
  $$('[data-accent-choice]').forEach(btn=>btn.onclick=()=>{
    s.accent=btn.dataset.accentChoice;
    state.store.settings.accent=s.accent;
    applyTheme(s.theme);
    saveSettings();
  });
  $$('[data-theme-choice]').forEach(btn => btn.addEventListener('click', () => {
    s.theme = btn.dataset.themeChoice;
    applyTheme(s.theme);
    saveSettings();
  }));
  $$('[data-set-toggle]').forEach(btn => {
    btn.setAttribute('aria-label',btn.closest('.set-row').querySelector('b').textContent);
    btn.setAttribute('aria-pressed',String(btn.classList.contains('on')));
    btn.addEventListener('click', () => {
      const k = btn.dataset.setToggle;
      if (k === 'autoWave') {
        s.autoWave = s.autoWave === false ? true : false;
        btn.classList.toggle('on', s.autoWave);
        if (state.panelOpen && state.panelTab === 'queue') renderPanel();
      } else if (k === 'ytWebview') {
        s.ytWebview = s.ytWebview === false ? true : false;
        btn.classList.toggle('on', s.ytWebview);
      } else if (k === 'discordRpc') {
        s.discordRpc = s.discordRpc === false ? true : false;
        btn.classList.toggle('on', s.discordRpc);
        notifyPresence();
      } else {
        s.sources = s.sources || { yt: true, sc: true };
        s.sources[k] = s.sources[k] === false ? true : false;
        btn.classList.toggle('on', s.sources[k]);
      }
      btn.setAttribute('aria-pressed',String(btn.classList.contains('on')));
      saveSettings();
    });
  });

  $('#clear-local')?.addEventListener('click', () => confirmModal('Очистить локальный список?', 'Сами файлы на диске не удалятся.', 'Очистить', () => {
    state.store.localFiles = [];
    save('localFiles');
    renderSideLib();
    renderView();
    toast('Список локальных файлов очищен');
  }));

  function onFirstOpen(id,fn) {
    const section=$(id,root);
    function load() {
      if (!section.open) return;
      section.removeEventListener('toggle',load);
      fn(section);
    }
    section.addEventListener('toggle',load);
  }
  onFirstOpen('#settings-library',section=>{
    const label=$('#set-cache-info',section);
    bliss.cache.info().then(info => {
      label.textContent = `${trackWord(info.count)} · ${fmtBytes(info.size)}`;
      $('#open-cache',section).onclick = () => bliss.openFolder(info.dir);
    }).catch(() => {label.textContent='Кэш недоступен';});
  });

  $('#clear-cache')?.addEventListener('click', () => confirmModal('Очистить кэш?', 'Скачанные аудиофайлы будут удалены и загрузятся заново при прослушивании.', 'Очистить', async () => {
    try { await bliss.cache.clear(); }
    catch (err) {
      await refreshCachedIds();
      updateDownloadStatusUI();
      toast('Часть файлов занята. Остановите воспроизведение и повторите попытку.');
      return;
    }
    state.cachedIds.clear();
    updateDownloadStatusUI();
    toast('Кэш очищен');
    renderView();
  }));

  onFirstOpen('#settings-system',section=>{
    const el=$('#set-ytdlp-ver',section);
    bliss.ytdlp.version().then(v=>{el.textContent=v?`Версия ${v}`:'Не установлен';})
      .catch(()=>{el.textContent='Не удалось проверить версию';});
  });

  $('#update-ytdlp')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Обновляю…';
    const msg = await bliss.ytdlp.update().catch(err => err.message);
    btn.disabled = false;
    btn.textContent = 'Обновить';
    toast(msg || 'Готово', 3500);
    bliss.ytdlp.version().then(v => { const el = $('#set-ytdlp-ver'); if (el && v) el.textContent = `Версия ${v}`; });
  });

  $('#replay-setup')?.addEventListener('click', () => {
    state.store.installed = false;
    save('installed');
    showSetup();
  });

  $('#diag-copy')?.addEventListener('click', async () => {
    try {
      const txt = await bliss.diag.collect();
      await navigator.clipboard.writeText(txt);
      toast('Диагностика скопирована');
    } catch (e) { toast(ipcErr(e) || 'Не удалось собрать диагностику', 4000); }
  });
  $('#lib-export')?.addEventListener('click', async () => {
    const r = await bliss.library.export().catch(() => null);
    toast(r?.ok ? 'Библиотека экспортирована' : 'Экспорт отменён');
  });
  $('#lib-import')?.addEventListener('click', async () => {
    const r = await bliss.library.import().catch(() => null);
    if (r?.ok) {
      await reloadStore();
      renderSideLib();
      renderView();
      toast(`Импортировано: лайков ${r.likes}, плейлистов ${r.playlists}`);
    } else if (r?.error) {
      toast('Импорт не удался: ' + r.error, 4000);
    }
  });
  $('#set-update-check')?.addEventListener('click', async e => {
    const btn=e.currentTarget, label=$('#update-result');
    btn.disabled=true;
    label.textContent='Проверяю обновления…';
    const r = await bliss.updater.check().catch(() => null);
    btn.disabled=false;
    label.textContent=!r?.ok ? r?.error || 'Не удалось проверить обновления'
      : r.latest && r.current && r.latest.localeCompare(r.current,undefined,{numeric:true})>0
        ? `Доступно обновление ${r.latest}` : 'Новых версий нет';
  });

  const refreshSupportInfo = async () => {
    try {
      const st = await bliss.support.status();
      state.store.support = { total: st.total, donor: st.donor, history: st.history };
      state.store.premium = st.premium;
      const dlCount = (state.store.downloads || []).length;
      const si = $('#set-support-info');
      if (si) si.textContent = st.donor ? `Значок донатера выдан · всего поддержано: $${st.total}` : (st.total > 0 ? `Всего поддержано: $${st.total} (значок донатера — от $5)` : 'Ты ещё не поддерживал проект');
      const pi = $('#set-premium-info');
      if (pi) pi.textContent = st.premium.active ? premiumUntil(st.premium) : 'От $1.99 · безлимитные скачивания и высокое качество';
      const di = $('#set-downloads-info');
      if (di) di.textContent = st.premium.active ? `Безлимитно (Premium) · скачано: ${dlCount}` : `Использовано: ${dlCount} / ${FREE_DOWNLOAD_LIMIT} (Free)`;
      const qn = $('#set-quality-note');
      if (qn) qn.textContent = st.premium.active ? 'Premium: доступно качество до максимума источника' : 'Free: максимум 128 кбит/с · в Premium — до максимума источника';
      const quality = st.premium.active ? (s.audioQuality || 'max') : '128';
      $$('#set-quality button').forEach(b => b.classList.toggle('active', b.dataset.q === quality));
      renderProfile();
    } catch {}
  };
  refreshSupportInfo();

  $('#set-support-open')?.addEventListener('click', openSupportModal);
  $('#set-premium-open')?.addEventListener('click', openPremiumModal);

  $$('#set-quality button').forEach(btn => btn.addEventListener('click', () => {
    const q = btn.dataset.q;
    if (!isPremium() && q !== '128') {
      toast('Высокое качество доступно в Premium');
      openPremiumModal();
      return;
    }
    s.audioQuality = q;
    saveSettings();
    $$('#set-quality button').forEach(b => b.classList.toggle('active', b === btn));
    toast(`Качество звука: ${q === 'max' ? 'максимальное доступное' : q + ' кбит/с'}`);
  }));

  $$('#set-performance button').forEach(btn => btn.addEventListener('click', () => {
    s.performance = btn.dataset.perf;
    saveSettings();
    $$('#set-performance button').forEach(b => b.classList.toggle('active', b === btn));
    applyPerformanceMode();
    toast('Производительность: ' + (btn.dataset.perf === 'low' ? 'низкая (анимации упрощены)' : btn.dataset.perf === 'full' ? 'полная' : 'авто'));
  }));

  $('#room-server-save')?.addEventListener('click', async () => {
    const url = $('#room-server-url')?.value || '';
    if (state.store.room) return toast('Сначала покиньте комнату');
    if (url.trim() && !/^wss:\/\//i.test(url.trim())) return toast('Укажите адрес wss:// или оставьте поле пустым');
    s.roomServerUrl = url.trim();
    saveSettings();
    await bliss.room.setServer(url).catch(() => null);
    toast('Сервер комнат сохранён');
  });

  $('#manage-access')?.addEventListener('click', async () => {
    const {openAccessPanel}=await import('./access-panel.js');
    if (isAdmin()) openAccessPanel($('#modal'),bliss.access,state.store.accessOwner,state.store.accessConfigured,closeModal);
  });
  const renderModeration = async () => {
    const box = $('#set-moderation');
    if (!box) return;
    $('#moderation-panel').hidden = !isAdmin();
    box.replaceChildren();
    if (!isAdmin() || !$('#moderation-panel').open) return;
    box.textContent = 'Загружаю очередь…';
    let list;
    try { list = await bliss.moderation.list(); }
    catch { box.textContent = 'Не удалось открыть очередь. Проверь подключение Discord и YouTube.'; return; }
    if (!isAdmin()) return;
    const decide = async (id, decision) => {
      try { list = await bliss.moderation.decide(id, decision); }
      catch { toast('Не удалось сохранить решение. Проверь подключение Discord и YouTube.'); return; }
      if (isAdmin()) draw();
    };
    function draw() {
      box.innerHTML = list.length ? list.map(r => `<div class="mod-row"><div class="mod-meta"><b>${esc(r.artist || '')} — ${esc(r.title || '')}</b><small>${r.kind === 'timing' ? 'Сбитый тайминг' : 'Неверный текст'} · ИИ ${r.ai?.score}/100 (${esc(r.ai?.verdict || '')}) · ${esc(r.status)}${r.comment ? ' · ' + esc(r.comment) : ''}</small></div><div class="mod-actions"><button class="btn btn-ghost sm" data-mod-fix="${esc(r.id)}">Исправить</button>${r.status === 'ai_checked' ? `<button class="btn btn-ghost sm" data-mod-ok="${esc(r.id)}">Подтвердить</button><button class="btn btn-ghost sm" data-mod-no="${esc(r.id)}">Отклонить</button>` : ''}</div></div>`).join('') : '<div class="room-note">Очередь пуста. Жалобы на тексты появятся здесь после ИИ-проверки. Сначала отправьте жалобу из панели текста.</div>';
      $$('[data-mod-ok]', box).forEach(b => b.onclick = () => decide(b.dataset.modOk, 'approved'));
      $$('[data-mod-no]', box).forEach(b => b.onclick = () => decide(b.dataset.modNo, 'rejected'));
      $$('[data-mod-fix]', box).forEach(b => b.onclick = () => {
        const report=list.find(r => r.id===b.dataset.modFix);
        if (!report) return;
        if (state.current?.id!==report.trackId || !state.lyricsData?.synced?.length) {
          toast('Сначала включите этот трек, затем откройте редактор текста');
          return;
        }
        openLyricEditorModal();
      });
    }
    draw();
  };
  $('#acct-group').addEventListener('accounts-updated', renderModeration);
  $('#moderation-panel').addEventListener('toggle', renderModeration);
  renderModeration();
  for (const id of expanded) {
    const section = document.getElementById(id);
    if (section && !section.hidden) section.open = true;
  }
}

/* --------------------------------------------------------------- import */
async function importAudio(mode) {
  try {
    const added = await bliss.importFiles(mode);
    if (!added || !added.length) return;
    const seen = new Set(state.store.localFiles.map(t => t.id));
    let count = 0;
    for (const t of added) {
      if (!seen.has(t.id)) { state.store.localFiles.push(t); seen.add(t.id); count++; }
    }
    save('localFiles');
    renderSideLib();
    toast(`Добавлено: ${trackWord(count)}`);
    if (state.route === 'library' || state.route === 'playlist' || state.route === 'settings' || state.route === 'home') renderView();
    if (state.route==='search') {
      if (state.searchQuery.trim()) runSearch();
      else $('#search-body').innerHTML=searchBodyHtml();
    }
  } catch (e) {
    toast(e?.message || 'Ошибка импорта');
  }
}

/* --------------------------------------------------------- modals / menus */
function closeMenu() { $('#menu').hidden = true; }
function closePopover() {
  if (!state.popType) return;
  $('#popover').hidden = true;
  state.popType = null;
  $$('[data-pop="player"]').forEach(b=>b.setAttribute('aria-expanded', 'false'));
}
function closeModal() { if ($('#sup-go')) bliss.support.payCancel().catch(() => {}); $('#modal').hidden = true; $('#modal').innerHTML = ''; $('#modal').onclick = null; }
function dismissModal() {
  const closeEditor = $('#ly-edit-close');
  if (closeEditor) closeEditor.click();
  else closeModal();
}

function positionPopup(el, anchor) {
  const r = anchor.getBoundingClientRect();
  el.hidden = false;
  const er = { width: el.offsetWidth, height: el.offsetHeight };
  let left = r.left + r.width / 2 - er.width / 2;
  let top = r.top - er.height - 10;
  if (top < 40) top = r.bottom + 8;
  left = Math.max(10, Math.min(window.innerWidth - er.width - 10, left));
  top = Math.max(38, Math.min(window.innerHeight - er.height - 10, top));
  el.style.left = left + 'px';
  el.style.top = top + 'px';
}

function pinModal(title, okLabel, onSubmit) {
  const m = $('#modal');
  m.innerHTML = `<div class="modal-box">
    <h3>${esc(title)}</h3>
    <input id="modal-input" type="password" inputmode="numeric" maxlength="12" placeholder="PIN (пусто — снять)">
    <div class="acts">
      <button class="btn btn-ghost sm" id="modal-cancel">Отмена</button>
      <button class="btn btn-white sm" id="modal-ok">${esc(okLabel)}</button>
    </div>
  </div>`;
  m.hidden = false;
  const inp = $('#modal-input');
  inp.focus();
  const submit = () => { const val = inp.value.trim(); closeModal(); onSubmit(val); };
  $('#modal-ok').onclick = submit;
  $('#modal-cancel').onclick = closeModal;
  inp.onkeydown = e => { if (e.key === 'Enter') submit(); };
}

function promptModal(title, initial, onSubmit) {
  const m = $('#modal');
  m.innerHTML = `<div class="modal-box">
    <h3>${esc(title)}</h3>
    <input id="modal-input" type="text" value="${esc(initial)}" placeholder="Название…" maxlength="80">
    <div class="acts">
      <button class="btn btn-ghost sm" id="modal-cancel">Отмена</button>
      <button class="btn btn-white sm" id="modal-ok">Сохранить</button>
    </div>
  </div>`;
  m.hidden = false;
  const inp = $('#modal-input');
  inp.focus(); inp.select();
  const submit = () => {
    const val = inp.value.trim();
    if (!val) return inp.focus();
    closeModal();
    onSubmit(val);
  };
  $('#modal-ok').onclick = submit;
  $('#modal-cancel').onclick = closeModal;
  inp.onkeydown = e => { if (e.key === 'Enter') submit(); };
}

function confirmModal(title, desc, okLabel, onOk) {
  const m = $('#modal');
  m.innerHTML = `<div class="modal-box">
    <h3>${esc(title)}</h3>
    <p class="sub" style="line-height:1.5">${esc(desc)}</p>
    <div class="acts">
      <button class="btn btn-ghost sm" id="modal-cancel">Отмена</button>
      <button class="btn btn-white sm" id="modal-ok">${esc(okLabel)}</button>
    </div>
  </div>`;
  m.hidden = false;
  $('#modal-cancel').onclick = closeModal;
  $('#modal-ok').onclick = () => { closeModal(); onOk(); };
}

function openFolderPicker(pl) {
  const folders = [...new Set(state.store.playlists.map(p => p.folder).filter(Boolean))];
  const m = $('#modal');
  const item = (val, label) => `<button class="btn btn-ghost sm" data-folder-pick="${esc(val)}" style="width:100%;justify-content:flex-start">${esc(label)}</button>`;
  m.innerHTML = `<div class="modal-box"><div class="picker-head"><h3>Папка плейлиста</h3><button class="icon-btn sm" id="folder-close">${icon('x')}</button></div><div style="display:flex;flex-direction:column;gap:6px;padding:4px 12px 12px">${item('', 'Без папки')}${folders.map(f => item(f, f)).join('')}<button class="btn btn-white sm" id="folder-new">Новая папка…</button></div></div>`;
  m.hidden = false;
  const apply = folder => {
    pl.folder = folder || null;
    save('playlists');
    closeModal();
    renderSideLib();
    renderView();
    toast(folder ? `Плейлист в папке «${folder}»` : 'Папка убрана');
  };
  $('#folder-close').onclick = closeModal;
  $$('#modal [data-folder-pick]').forEach(b => b.onclick = () => apply(b.dataset.folderPick));
  $('#folder-new').onclick = () => { closeModal(); promptModal('Новая папка', '', name => apply(name)); };
}

function createPlaylistModal(seedTrack = null) {
  const m = $('#modal');
  let type = 'normal';
  m.innerHTML = `<div class="modal-box">
    <div class="picker-head"><h3>Новый плейлист</h3><button class="icon-btn sm" id="pl-new-close">${icon('x')}</button></div>
    <div style="padding:4px 12px"><input id="pl-new-name" type="text" placeholder="Название…" maxlength="80"></div>
    <div class="seg" id="pl-new-types" style="margin:12px">
      <button data-pltype="normal" class="active">Обычный</button><button data-pltype="liked-recent">Недавно лайкнутые</button><button data-pltype="artist">По артисту</button>
    </div>
    <div id="pl-new-artist-wrap" style="padding:0 12px" hidden><input id="pl-new-artist" type="text" placeholder="Артист (имя)…"></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;padding:12px">
      <button class="btn btn-ghost sm" id="pl-new-cancel">Отмена</button>
      <button class="btn btn-white sm" id="pl-new-ok">Создать</button>
    </div>
  </div>`;
  m.hidden = false;
  $('#pl-new-close').onclick = closeModal;
  $('#pl-new-cancel').onclick = closeModal;
  $$('#pl-new-types button').forEach(b => b.onclick = () => {
    type = b.dataset.pltype;
    $$('#pl-new-types button').forEach(x => x.classList.toggle('active', x === b));
    $('#pl-new-artist-wrap').hidden = type !== 'artist';
    if (type === 'artist') $('#pl-new-artist').focus();
  });
  const submit = () => {
    const name = $('#pl-new-name').value.trim();
    if (!name) return $('#pl-new-name').focus();
    const pl = { id: 'pl_' + uid(), name, tracks: [] };
    if (seedTrack) {
      if (Array.isArray(seedTrack)) pl.tracks = seedTrack.map(stripTrack);
      else if (seedTrack) pl.tracks = [stripTrack(seedTrack)];
    }
    if (type === 'liked-recent') {
      pl.smart = { type };
    } else if(type==='artist') {
      const artist = $('#pl-new-artist').value.trim();
      if (!artist) return $('#pl-new-artist').focus();
      pl.smart = { type, artist };
    }
    state.store.playlists.unshift(pl);
    save('playlists');
    closeModal();
    renderSideLib();
    toast(seedTrack && type === 'normal' ? `Добавлено в «${name}»` : `Плейлист «${name}» создан`);
    if (state.route === 'library') renderView();
  };
  $('#pl-new-ok').onclick = submit;
  $('#pl-new-name').onkeydown = e => { if (e.key === 'Enter') submit(); };
  $('#pl-new-name').focus();
}

function openAddTracksModal(targetPlId) {
  const targetPl = targetPlId === 'likes'
    ? { id: 'likes', name: 'Любимое', tracks: state.store.likes }
    : state.store.playlists.find(p => p.id === targetPlId);
  if (!targetPl) return;

  const picker = {
    tab: 'search', // 'search' | 'playlists'
    q: '',
    src: 'all',
    loading: false,
    err: '',
    results: [],
    reqId: 0,
    debounce: null,
    selectedSrcPl: '',
    filter: '',
    trackMap: new Map()
  };

  const getTargetTracks = () => targetPlId === 'likes' ? state.store.likes : targetPl.tracks;
  const hasInTarget = id => getTargetTracks().some(t => t.id === id);

  const persistTarget = () => {
    if (targetPlId === 'likes') {
      save('likes');
      syncLikeButtons();
    } else {
      save('playlists');
    }
    renderSideLib();
    if (state.route === 'playlist' && state.playlistId === targetPlId) renderView();
    if (state.route === 'library') renderView();
  };

  const toggleTrackInTarget = track => {
    if (!track) return false;
    const arr = getTargetTracks();
    const idx = arr.findIndex(t => t.id === track.id);
    let added = false;
    if (idx >= 0) {
      arr.splice(idx, 1);
    } else {
      if (targetPlId === 'likes') arr.unshift(stripTrack(track));
      else arr.push(stripTrack(track));
      added = true;
    }
    persistTarget();
    return added;
  };

  const getSourceCollections = () => {
    const cols = [];
    if (targetPlId !== 'likes' && state.store.likes.length) {
      cols.push({ id: 'likes', title: 'Любимое', tracks: state.store.likes });
    }
    for (const p of state.store.playlists) {
      if (p.id !== targetPlId && p.tracks.length) {
        cols.push({ id: p.id, title: p.name, tracks: p.tracks });
      }
    }
    for (const p of remotePlaylists()) {
      if ((p.tracks || []).length) {
        cols.push({ id: p.id, title: `${p.svc === 'yt' ? 'YT' : 'SC'} · ${p.title}`, tracks: p.tracks });
      }
    }
    if (state.store.localFiles.length) {
      cols.push({ id: 'local', title: 'Мои файлы', tracks: state.store.localFiles });
    }
    if (state.store.history.length) {
      cols.push({ id: 'history', title: 'История', tracks: state.store.history });
    }
    return cols;
  };

  const pickerRowHtml = t => {
    picker.trackMap.set(t.id, t);
    const added = hasInTarget(t.id);
    return `<div class="picker-row" data-p-row="${esc(t.id)}">
      ${coverHtml(t.cover, 'trk-img')}
      <div class="trk-meta">
        <div class="trk-t" title="${esc(t.title)}">${esc(t.title)}</div>
        <div class="trk-s">${srcBadge(t)}<span>${esc(t.artist)}</span></div>
      </div>
      <div class="trk-d">${t.duration ? fmtTime(t.duration) : ''}</div>
      <button class="picker-add-btn ${added ? 'added' : ''}" data-p-add="${esc(t.id)}" title="${added ? 'Убрать' : 'Добавить'}">${icon(added ? 'check' : 'plus')}</button>
    </div>`;
  };

  const renderSearchListHtml = () => {
    if (picker.loading) return Array(5).fill('<div class="skel" style="height:54px"></div>').join('');
    if (!picker.q.trim()) {
      const seen = new Set();
      const suggestions = [...state.store.history, ...state.trending, ...state.store.localFiles]
        .filter(t => t && t.id && !seen.has(t.id) && seen.add(t.id))
        .slice(0, 24);
      if (!suggestions.length) {
        return `<div class="empty" style="padding:36px 10px"><div class="glyph">${icon('search')}</div><b>Найди любую песню</b><span>Введи название трека или артиста выше</span></div>`;
      }
      return `<div class="q-label" style="padding-top:4px">рекомендации и недавние</div>${suggestions.map(pickerRowHtml).join('')}`;
    }
    if (picker.err) {
      return `<div class="empty" style="padding:36px 10px"><div class="glyph">${icon('search')}</div><b>Ошибка поиска</b><span>${esc(picker.err)}</span></div>`;
    }
    if (!picker.results.length) {
      return `<div class="empty" style="padding:36px 10px"><div class="glyph">${icon('search')}</div><b>Ничего не найдено</b><span>Попробуй другой запрос или источник</span></div>`;
    }
    return picker.results.map(pickerRowHtml).join('');
  };

  const runPickerSearch = async () => {
    clearTimeout(picker.debounce);
    const req = ++picker.reqId;
    const q = picker.q.trim();
    const listEl = $('#picker-list');
    if (!q) {
      picker.results = [];
      picker.err = '';
      picker.loading = false;
      if (listEl) listEl.innerHTML = renderSearchListHtml();
      return;
    }
    picker.loading = true;
    picker.err = '';
    if (listEl) listEl.innerHTML = renderSearchListHtml();

    const ql = q.toLowerCase();
    const localHits = state.store.localFiles.filter(t =>
      (t.title || '').toLowerCase().includes(ql) || (t.artist || '').toLowerCase().includes(ql)
    );
    if (picker.src === 'local') {
      picker.results = localHits;
      picker.loading = false;
      if ($('#picker-list')) $('#picker-list').innerHTML = renderSearchListHtml();
      return;
    }
    let onlineSrc = picker.src;
    if (onlineSrc === 'all') {
      const { yt = true, sc = true } = state.store.settings.sources || {};
      if (yt && !sc) onlineSrc = 'yt';
      else if (!yt && sc) onlineSrc = 'sc';
      else if (!yt && !sc) {
        picker.results = localHits;
        picker.loading = false;
        if ($('#picker-list')) $('#picker-list').innerHTML = renderSearchListHtml();
        return;
      }
    }
    try {
      const online = await searchSources(q, onlineSrc,rows=>{
        if(req!==picker.reqId || picker.tab!=='search'||!listEl?.isConnected) return;
        picker.loading=false;
        picker.results=[...localHits,...rows];
        listEl.innerHTML=renderSearchListHtml();
      },'picker');
      if (req !== picker.reqId) return;
      picker.results = picker.src === 'all' ? [...localHits, ...(online || [])] : (online || []);
    } catch (e) {
      if (req !== picker.reqId) return;
      picker.err = ipcErr(e);
      picker.results = localHits;
    }
    picker.loading = false;
    if (picker.tab === 'search' && listEl?.isConnected) listEl.innerHTML = renderSearchListHtml();
  };

  const renderPlaylistsTabHtml = () => {
    const cols = getSourceCollections();
    if (!cols.length) {
      return `<div class="empty" style="padding:44px 10px"><div class="glyph">${icon('stack')}</div><b>Других плейлистов пока нет</b><span>Переключись на вкладку «Поиск», чтобы найти треки</span></div>`;
    }
    if (!cols.some(c => c.id === picker.selectedSrcPl)) picker.selectedSrcPl = cols[0].id;
    const curCol = cols.find(c => c.id === picker.selectedSrcPl) || cols[0];
    const fl = picker.filter.trim().toLowerCase();
    const filtered = fl
      ? curCol.tracks.filter(t => (t.title || '').toLowerCase().includes(fl) || (t.artist || '').toLowerCase().includes(fl))
      : curCol.tracks;
    const missingCount = filtered.filter(t => !hasInTarget(t.id)).length;

    return `
      <div class="picker-pl-strip">
        ${cols.map(c => `<button class="picker-pl-btn ${c.id === curCol.id ? 'active' : ''}" data-src-pl="${esc(c.id)}"><span>${esc(c.title)}</span><small>${c.tracks.length}</small></button>`).join('')}
      </div>
      <div class="picker-subbar">
        <input class="picker-filter" id="picker-filter" type="text" placeholder="Фильтр по «${esc(curCol.title)}»…" value="${esc(picker.filter)}" autocomplete="off">
        <button class="btn btn-ghost sm" id="picker-add-all" ${missingCount ? '' : 'disabled'}>${missingCount ? `Добавить все (+${missingCount})` : 'Все добавлены'}</button>
      </div>
      <div class="picker-list" id="picker-list">
        ${filtered.length ? filtered.map(pickerRowHtml).join('') : `<div class="empty" style="padding:30px 10px"><span>Нет совпадений</span></div>`}
      </div>
    `;
  };

  const m = $('#modal');
  const renderModalBody = () => {
    m.innerHTML = `<div class="modal-box modal-wide">
      <div class="picker-head">
        <h3>Добавить в «${esc(targetPl.name)}»</h3>
        <button class="icon-btn sm" id="picker-close" title="Закрыть">${icon('x')}</button>
      </div>
      <div class="picker-top-row">
        <div class="seg">
          <button class="${picker.tab === 'search' ? 'active' : ''}" data-picker-tab="search">Поиск песен</button>
          <button class="${picker.tab === 'playlists' ? 'active' : ''}" data-picker-tab="playlists">Из плейлистов</button>
        </div>
        <span class="sub" id="picker-count">${trackWord(getTargetTracks().length)}</span>
      </div>
      <div id="picker-pane" style="display:flex;flex-direction:column;flex:1;min-height:0">
        ${picker.tab === 'search' ? `
          <div class="search-box picker-search">
            ${icon('search')}
            <input id="picker-q" type="text" placeholder="Найти песню или артиста…" value="${esc(picker.q)}" autocomplete="off" spellcheck="false">
            <button class="search-clear" id="picker-q-clear" ${picker.q ? '' : 'hidden'}>${icon('x')}</button>
          </div>
          <div class="chips picker-chips" id="picker-src-chips">
            ${[['all', 'Все'], ['yt', 'YouTube'], ['sc', 'SoundCloud'], ['local', 'Мои файлы']].map(([id, label]) =>
              `<button class="chip ${picker.src === id ? 'active' : ''}" data-p-src="${id}">${label}</button>`
            ).join('')}
          </div>
          <div class="picker-list" id="picker-list">${renderSearchListHtml()}</div>
        ` : renderPlaylistsTabHtml()}
      </div>
    </div>`;

    $('#picker-close', m).onclick = closeModal;
    $$('[data-picker-tab]', m).forEach(b => {
      b.onclick = () => {
        clearTimeout(picker.debounce);
        picker.reqId++;
        picker.loading=false;
        picker.tab = b.dataset.pickerTab;
        renderModalBody();
      };
    });

    if (picker.tab === 'search') {
      const inp = $('#picker-q', m);
      const clr = $('#picker-q-clear', m);
      inp?.focus();
      inp?.addEventListener('input', () => {
        picker.q = inp.value;
        clr.hidden = !picker.q;
        clearTimeout(picker.debounce);
        picker.reqId++;
        picker.results=[];
        $('#picker-list',m)?.replaceChildren();
        if (!picker.q.trim()) {
          runPickerSearch();
          return;
        }
        picker.debounce = setTimeout(runPickerSearch,110);
      });
      inp?.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          clearTimeout(picker.debounce);
          runPickerSearch();
        }
      });
      clr?.addEventListener('click', () => {
        picker.q = '';
        inp.value = '';
        clr.hidden = true;
        runPickerSearch();
        inp.focus();
      });
      $$('[data-p-src]', m).forEach(ch => {
        ch.onclick = () => {
          picker.src = ch.dataset.pSrc;
          $$('[data-p-src]', m).forEach(x => x.classList.toggle('active', x === ch));
          if (picker.q.trim()) runPickerSearch();
        };
      });
    } else {
      $$('[data-src-pl]', m).forEach(b => {
        b.onclick = () => {
          picker.selectedSrcPl = b.dataset.srcPl;
          picker.filter = '';
          renderModalBody();
        };
      });
      const flt = $('#picker-filter', m);
      flt?.addEventListener('input', () => {
        const pos = flt.selectionStart;
        picker.filter = flt.value;
        renderModalBody();
        const nextFlt = $('#picker-filter', m);
        if (nextFlt) { nextFlt.focus(); try { nextFlt.setSelectionRange(pos, pos); } catch {} }
      });
      $('#picker-add-all', m)?.addEventListener('click', () => {
        const cols = getSourceCollections();
        const curCol = cols.find(c => c.id === picker.selectedSrcPl);
        if (!curCol) return;
        const fl = picker.filter.trim().toLowerCase();
        const list = fl
          ? curCol.tracks.filter(t => (t.title || '').toLowerCase().includes(fl) || (t.artist || '').toLowerCase().includes(fl))
          : curCol.tracks;
        const arr = getTargetTracks();
        const existing = new Set(arr.map(t => t.id));
        let addedCount = 0;
        for (const t of list) {
          if (!existing.has(t.id)) {
            existing.add(t.id);
            arr.push(stripTrack(t));
            addedCount++;
          }
        }
        if (addedCount) {
          persistTarget();
          toast(`Добавлено: ${trackWord(addedCount)}`);
          renderModalBody();
        }
      });
    }
  };

  m.onclick = e => {
    const addBtn = e.target.closest('[data-p-add]');
    if (!addBtn) return;
    const t = picker.trackMap.get(addBtn.dataset.pAdd);
    if (!t) return;
    const added = toggleTrackInTarget(t);
    addBtn.classList.toggle('added', added);
    addBtn.innerHTML = icon(added ? 'check' : 'plus');
    addBtn.title = added ? 'Убрать' : 'Добавить';
    const cnt = $('#picker-count', m);
    if (cnt) cnt.textContent = trackWord(getTargetTracks().length);
    if (picker.tab === 'playlists') {
      const addAllBtn = $('#picker-add-all', m);
      if (addAllBtn) {
        const cols = getSourceCollections();
        const curCol = cols.find(c => c.id === picker.selectedSrcPl);
        if (curCol) {
          const fl = picker.filter.trim().toLowerCase();
          const list = fl ? curCol.tracks.filter(x => (x.title || '').toLowerCase().includes(fl) || (x.artist || '').toLowerCase().includes(fl)) : curCol.tracks;
          const miss = list.filter(x => !hasInTarget(x.id)).length;
          addAllBtn.disabled = !miss;
          addAllBtn.textContent = miss ? `Добавить все (+${miss})` : 'Все добавлены';
        }
      }
    }
  };

  m.hidden = false;
  renderModalBody();
}

function openTrackMenu(track, anchor, opts = {}) {
  closePopover();
  const menu = $('#menu');
  const liked = isLiked(track.id);
  const items = [];
  items.push(`<button data-m="next">${icon('play')}<span>После этого</span></button>`);
  items.push(`<button data-m="queue">${icon('list')}<span>Добавить в очередь</span></button>`);
  items.push(`<button data-m="like">${icon('heart')}<span>${liked ? 'Убрать из любимого' : 'В любимое'}</span></button>`);
  items.push(`<button data-m="wave">${icon('sparkle')}<span>Волна по треку</span></button>`);
  if (track.source !== 'local') {
    items.push(`<button data-m="download">${icon('download')}<span>Скачать для офлайна</span></button>`);
  }
  items.push(`<hr><div class="mlabel">В плейлист</div>`);
  items.push(`<button data-m="newpl">${icon('plus')}<span>Новый плейлист…</span></button>`);
  for (const pl of state.store.playlists) {
    const has = pl.tracks.some(t => t.id === track.id);
    items.push(`<button data-m="pl" data-pl="${esc(pl.id)}">${icon(has ? 'check' : 'stack')}<span>${esc(pl.name)}</span></button>`);
  }
  if (opts.playlistId && opts.playlistId !== 'likes' && opts.playlistId !== 'local') {
    items.push(`<hr><button data-m="rm-pl">${icon('trash')}<span>Убрать из плейлиста</span></button>`);
  } else if (opts.playlistId === 'local' || (track.source === 'local' && state.route === 'library' && state.libTab === 'local')) {
    items.push(`<hr><button data-m="rm-local">${icon('trash')}<span>Убрать из списка</span></button>`);
  }
  if (track.url) {
    items.push(`<hr><button data-m="ext">${icon('share')}<span>Открыть источник</span></button>`);
  }
  items.push(`<button data-m="copy">${icon('quote')}<span>Скопировать название</span></button>`);

  menu.innerHTML = items.join('');
  if (anchor && anchor.getBoundingClientRect) {
    positionPopup(menu, anchor);
  } else if (anchor && typeof anchor.clientX === 'number') {
    menu.hidden = false;
    const er = menu.getBoundingClientRect();
    menu.style.left = Math.max(10, Math.min(window.innerWidth - er.width - 10, anchor.clientX)) + 'px';
    menu.style.top = Math.max(38, Math.min(window.innerHeight - er.height - 10, anchor.clientY)) + 'px';
  }

  menu.onclick = e => {
    const b = e.target.closest('button[data-m]');
    if (!b) return;
    const act = b.dataset.m;
    closeMenu();
    if (act === 'next') addToQueue(track, true);
    else if (act === 'queue') addToQueue(track, false);
    else if (act === 'like') toggleLike(track);
    else if (act === 'wave') startWave(track);
    else if (act === 'download') {
      toast('Скачиваю для офлайна…');
      bliss.cache.download(track).then(async res => {
        if (res?.ok) {
          state.cachedIds.add(track.id);
          highlightCurrentRows();
          await reloadStore();
          toast(isPremium() ? 'Сохранено для офлайна (Premium — без лимита)' : 'Скачано для офлайна');
          if (state.route === 'settings') renderView();
        } else if (res?.limit) {
          toast(res.error, 4500);
          openPremiumModal();
        } else {
          toast(res?.error || 'Не удалось скачать трек', 3500);
        }
      }).catch(e => toast(ipcErr(e), 3500));
    }
    else if (act === 'newpl') createPlaylistModal(track);
    else if (act === 'pl') {
      const pl = state.store.playlists.find(p => p.id === b.dataset.pl);
      if (!pl) return;
      const idx = pl.tracks.findIndex(t => t.id === track.id);
      if (idx >= 0) { pl.tracks.splice(idx, 1); toast(`Убрано из «${pl.name}»`); }
      else { pl.tracks.push(stripTrack(track)); toast(`Добавлено в «${pl.name}»`); }
      save('playlists');
      renderSideLib();
      if (state.route === 'playlist' || state.route==='library') renderView();
    } else if (act === 'rm-pl') {
      const pl = state.store.playlists.find(p => p.id === opts.playlistId);
      if (!pl) return;
      pl.tracks = pl.tracks.filter(t => t.id !== track.id);
      save('playlists'); renderSideLib(); renderView(); toast('Убрано из плейлиста');
    } else if (act === 'rm-local') {
      state.store.localFiles = state.store.localFiles.filter(t => t.id !== track.id);
      save('localFiles'); renderSideLib(); renderView(); toast('Убрано из списка');
    } else if (act === 'ext' && track.url) {
      bliss.openExternal(track.url);
    } else if (act === 'copy') {
      navigator.clipboard?.writeText(`${track.artist} — ${track.title}`).then(() => toast('Скопировано')).catch(() => {});
    }
  };
}

/* POPOVERS */
function openPopover(type, anchor) {
  closeMenu();
  if (state.popType === type && !$('#popover').hidden) return closePopover();
  const pop = $('#popover');
  const player = $('[data-pop="player"]');
  if (pop.contains(anchor)) anchor = player;
  state.popType = type;
  player.setAttribute('aria-expanded', String(anchor === player));
  pop.onclick = null;
  if (type === 'sleep') renderSleepPop(pop);
  else if (type === 'eq') renderEqPop(pop);
  else if (type === 'profile') renderProfilePop(pop);
  else if (type === 'player') {
    pop.innerHTML = `<div class="pop-profile player-tools">
      ${state.route==='now'?'':`<button data-go="now">${icon('disc')}Сейчас играет</button>`}
      <button data-ctl="speed">${icon('clock')}Скорость <span data-rate></span></button>
      <button data-pop="sleep">${icon('moon')}Таймер сна</button>
      <button data-pop="eq">${icon('eq')}Эквалайзер</button>
      <button data-action="pulse">${icon('pulse')}Пульс</button>
    </div>`;
    pop.onclick = e => { if (e.target.closest('[data-action], [data-go]')) closePopover(); };
    syncControlStates();
  }
  positionPopup(pop, anchor);
  if (anchor === player) $('button', pop)?.focus({preventScroll: true});
}

function renderProfilePop(pop) {
  const d = acct().discord;
  pop.innerHTML = d ? `
    <div class="pop-profile">
      <div class="pp-head">${avaHtml(d.user, 'big')}<div style="min-width:0"><b>${esc(d.user?.name || 'Профиль')}${profileBadges()}</b><small>${d.user?.login ? '@' + esc(d.user.login) : 'Discord'}${d.user?.id ? ' · ' + esc(String(d.user.id)) : ''}</small></div></div>
      ${isDonor() ? `<div class="pp-status donor">◆ Донатер · поддержано на $${esc(String(state.store.support?.total || 0))}</div>` : ''}
      ${isPremium() ? '<div class="pp-status premium">★ Premium активна</div>' : ''}
      ${savedProfilesHtml()}
      <button data-action="support-open">${icon('heart')}<span>Пожертвовать на проект</span></button>
      <button data-action="add-profile">${icon('plus')}<span>Добавить аккаунт</span></button>
      <button data-action="set-pin">${icon('lock')}<span>PIN профиля</span></button>
      <button data-action="acct-settings">${icon('gear')}<span>Настройки аккаунта</span></button>
      ${state.store.accessConfigured?'<button class="danger" data-action="logout-all">Выйти на всех устройствах Nuk</button>':''}
      <button class="danger" data-action="logout-discord">${icon('x')}<span>Выйти</span></button>
    </div>` : `
    <div class="pop-profile">
      <div class="pp-head">${avaHtml(null, 'big')}<div style="min-width:0"><b>Гость${donorBadgeHtml()}</b><small>Сессия не сохранена</small></div></div>
      ${isDonor() ? `<div class="pp-status donor">◆ Донатер · поддержано на $${esc(String(state.store.support?.total || 0))}</div>` : ''}
      ${isPremium() ? '<div class="pp-status premium">★ Premium активна</div>' : ''}
      ${savedProfilesHtml()}
      <button data-action="support-open">${icon('heart')}<span>Пожертвовать на проект</span></button>
      <button class="primary" data-action="login-discord">${icon('discord')}<span>Войти через Discord</span></button>
      <button data-action="acct-settings">${icon('gear')}<span>Настройки аккаунта</span></button>
    </div>`;
  pop.onclick = e => { if (e.target.closest('button[data-action]')) closePopover(); };
}

function renderSleepPop(pop) {
  const opts = [
    [0, 'Выключен'],
    [5, '5 минут'],
    [15, '15 минут'],
    [30, '30 минут'],
    [45, '45 минут'],
    [60, '60 минут'],
    ['track', 'До конца трека']
  ];
  const leftSec = state.sleep.endAt ? Math.max(0, Math.round((state.sleep.endAt - Date.now()) / 1000)) : 0;
  pop.innerHTML = `<div class="pop-sleep">
    ${opts.map(([v, label]) => {
      const active = String(state.sleep.mode) === String(v);
      const sub = active && typeof v === 'number' && v > 0 ? `<small>${fmtTime(leftSec)}</small>` : '';
      return `<button class="${active ? 'active' : ''}" data-sleep="${v}"><span>${label}</span>${sub}</button>`;
    }).join('')}
  </div>`;
  pop.onclick = e => {
    const b = e.target.closest('button[data-sleep]');
    if (!b) return;
    const raw = b.dataset.sleep;
    setSleep(raw === 'track' ? 'track' : Number(raw));
    closePopover();
  };
}

function setSleep(mode) {
  clearSleep();
  state.sleep.mode = mode;
  if (typeof mode === 'number' && mode > 0) {
    state.sleep.endAt = Date.now() + mode * 60000;
    state.sleep.timer = setTimeout(() => {
      pausePlayback();
      clearSleep();
      toast('Таймер сна: воспроизведение остановлено');
    }, mode * 60000);
    toast(`Таймер сна: ${mode} мин`);
  } else if (mode === 'track') {
    toast('Остановлю после текущего трека');
  } else {
    toast('Таймер сна выключен');
  }
  syncControlStates();
}

function clearSleep() {
  clearTimeout(state.sleep.timer);
  state.sleep.timer = null;
  state.sleep.mode = 0;
  state.sleep.endAt = 0;
  syncControlStates();
}

function renderEqPop(pop) {
  const s=state.store.settings;
  function rememberProfile(){
    (s.eqProfiles??={})[profileKey()]=structuredClone(s.eq);
    saveSettings();
  }
  const eq = state.store.settings.eq || { enabled: false, preset: 'flat', gains: Array(EQ_FREQS.length).fill(0) };
  state.store.settings.eq = eq;
  eq.gains=winEq.normalize(eq,EQ_PRESETS).gains;

  pop.innerHTML = `<div class="pop-eq ${eq.enabled ? '' : 'off'}">
    <div class="pop-head">
      <b>Эквалайзер</b>
      <button class="toggle ${eq.enabled ? 'on' : ''}" id="eq-toggle"></button>
    </div>
    <div class="eq-bands" id="eq-bands">
      <svg class="eq-curve" id="eq-curve" viewBox="0 0 420 148" preserveAspectRatio="none">
        <path id="eq-path" fill="none" stroke="var(--accent)" stroke-width="1.8" stroke-linecap="round"/>
      </svg>
      ${eq.gains.map((g, i) => `
        <div class="eq-band" data-band="${i}">
          <div class="vs"><i style="top:${50 - (g / 12) * 50}%"></i></div>
          <span>${EQ_LABELS[i]}</span>
        </div>`).join('')}
    </div>
    <div class="presets">
      ${EQ_PRESETS.map(p => `<button class="chip ${eq.preset === p.id ? 'active' : ''}" data-preset="${p.id}">${p.name}</button>`).join('')}
    </div>
  </div>`;

  const updateCurve = () => {
    const pathEl = $('#eq-path', pop);
    if (!pathEl) return;
    const pts = eq.gains.map((g, i) => [(i+.5)*420/eq.gains.length, 74 - (g / 12) * 74]);
    let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const mx = (pts[i - 1][0] + pts[i][0]) / 2;
      d += ` C ${mx.toFixed(1)} ${pts[i - 1][1].toFixed(1)}, ${mx.toFixed(1)} ${pts[i][1].toFixed(1)}, ${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`;
    }
    pathEl.setAttribute('d', d);
  };
  updateCurve();

  $('#eq-toggle', pop).onclick = () => {
    eq.enabled = !eq.enabled;
    $('.pop-eq', pop).classList.toggle('off', !eq.enabled);
    $('#eq-toggle', pop).classList.toggle('on', eq.enabled);
    applyEq();
    rememberProfile();
    syncControlStates();
  };

  $$('.eq-band .vs', pop).forEach((vs, i) => {
    let drag = false;
    const applyPtr = e => {
      const r = vs.getBoundingClientRect();
      const norm = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
      const gain = Math.round((norm * 24 - 12) * 2) / 2;
      eq.gains[i] = gain;
      eq.preset = 'custom';
      vs.querySelector('i').style.top = (50 - (gain / 12) * 50) + '%';
      $$('[data-preset]', pop).forEach(c => c.classList.remove('active'));
      updateCurve();
      applyEq();
    };
    vs.addEventListener('pointerdown', e => { drag = true; vs.setPointerCapture(e.pointerId); applyPtr(e); });
    vs.addEventListener('pointermove', e => { if (drag) applyPtr(e); });
    const done = () => { if (!drag) return; drag = false; rememberProfile(); };
    vs.addEventListener('pointerup', done);
    vs.addEventListener('pointercancel', done);
    vs.addEventListener('dblclick', () => {
      eq.gains[i] = 0;
      vs.querySelector('i').style.top = '50%';
      updateCurve(); applyEq(); rememberProfile();
    });
  });

  $$('[data-preset]', pop).forEach(chip => {
    chip.onclick = () => {
      const p = EQ_PRESETS.find(x => x.id === chip.dataset.preset);
      if (!p) return;
      eq.preset = p.id;
      eq.gains = p.gains.slice();
      eq.enabled = true;
      $('.pop-eq', pop).classList.remove('off');
      $('#eq-toggle', pop).classList.add('on');
      $$('.eq-band .vs i', pop).forEach((k, i) => { k.style.top = (50 - (eq.gains[i] / 12) * 50) + '%'; });
      $$('[data-preset]', pop).forEach(c => c.classList.toggle('active', c === chip));
      updateCurve(); applyEq(); rememberProfile(); syncControlStates();
    };
  });
}

/* ----------------------------------------------------------------- pulse */
function renderPulseModes() {
  const box = $('#pulse-modes');
  if (!box) return;
  box.innerHTML = PULSE_MODES.map((name, i) =>
    `<button class="${i === state.pulseMode ? 'active' : ''}" data-pulse-mode="${i}">${esc(name)}</button>`
  ).join('');
}

function resolveSavedPulseMode() {
  if (state.store.settings.pulseModeName === 'Тор' || state.store.settings.pulseModeName === 'Рельеф' || (!state.store.settings.pulseModeName && Number(state.store.settings.pulseMode) === 8)) return PULSE_MODES.indexOf('Каскад');
  const byName = PULSE_MODES.indexOf(state.store.settings.pulseModeName);
  if (byName >= 0) return byName;
  const LEGACY_PULSE_MODES = ['Хребты', 'Кольца', 'Сфера', 'Туннель', 'Шёлк', 'Ландшафт', 'Галактика', 'Корона', 'Тор', 'Калейдоскоп'];
  const mapped = PULSE_MODES.indexOf(LEGACY_PULSE_MODES[Number(state.store.settings.pulseMode) || 0]);
  return mapped >= 0 ? mapped : 0;
}

function setPulseMode(idx, showToast = false) {
  const next = state.pulse ? state.pulse.setMode(idx) : ((idx % PULSE_MODES.length + PULSE_MODES.length) % PULSE_MODES.length);
  state.pulseMode = next;
  state.store.settings.pulseMode = next;
  state.store.settings.pulseModeName = PULSE_MODES[next];
  saveSettings();
  $$('#pulse-modes button').forEach((b, i) => b.classList.toggle('active', i === next));
  if (showToast) toast(`Визуал: ${PULSE_MODES[next]}`);
}

function promptTimeJump() {
  if (!state.current || curDuration() <= 0) return;
  promptModal(`Тайминг (0:00 – ${fmtTime(curDuration())})`, fmtTime(curTime()), raw => {
    const sec = parseTimeInput(raw);
    if (sec === null || !isFinite(sec)) {
      toast('Введи время в формате мм:сс (например, 1:25)');
      return;
    }
    seekTo(sec);
  });
}

function openPulse() {
  cleanupViewVisuals();
  state.pulseOpen = true;
  $('#pulse').hidden = false;
  if (!state.pulse) state.pulse = createPulse($('#pulse-canvas'), getFreq, getWave);
  state.pulseMode = state.pulse.setMode(resolveSavedPulseMode());
  renderPulseModes();
  setSlider($('#pulse-vol'), (state.muted ? 0 : audio.volume) * 100);
  updatePlayerChrome();
  syncControlStates();
  state.activeLyricIdx = -1;
  syncLyricTime();
  state.pulse.start();
  fitPlyLines();
  if (!plyFillRaf) plyFillLoop();
}
function closePulse() {
  state.pulseOpen = false;
  $('#pulse').hidden = true;
  state.pulse?.stop();
  cancelAnimationFrame(plyFillRaf);
  plyFillRaf = 0;
  startViewVisuals();
}

/* ------------------------------------------------------------ login gate */
async function showGateScene(screen) {
  const key = `${screen}Scene`;
  try {
    const {createTorusScene} = await import('./scene.js');
    if (!$(`#${screen}`).hidden && !state[key]) {
      state[key] = createTorusScene($(`#${screen}-canvas`), { distance: 5.4, tiltX: 0.96, tiltZ: -0.32 });
    }
  } catch { /* The login and setup forms work without WebGL. */ }
}

function showLogin() {
  $('#app').hidden = true;
  $('#setup').hidden = true;
  $('#splash').hidden = true;
  $('#login').hidden = false;
  $('#login-err').hidden = true;
  const btn = $('#login-discord');
  btn.disabled = false;
  btn.querySelector('span').textContent = 'Войти через Discord';
  renderLoginProfiles();
  state.route = 'home';
  showGateScene('login');
}

function hideLogin() {
  $('#login').hidden = true;
  if (state.loginScene) { state.loginScene.dispose(); state.loginScene = null; }
}

let appVersion = "";
async function enterAfterGate(status) {
  if (!status) status=await bliss.setup.status().catch(()=>null);
  if (status?.installed) { enterApp(); restoreSession(); }
  else showSetup();
}

/* --------------------------------------------------------- setup / splash */
function showSetup() {
  $('#app').hidden = true;
  $('#splash').hidden = true;
  $('#login').hidden = true;
  $('#setup').hidden = false;
  $('[data-step="intro"]').hidden = false;
  $('[data-step="progress"]').hidden = true;
  $('#setup-err-box')?.remove();
  $('#opt-yt').checked = state.store.settings.sources?.yt !== false;
  $('#opt-sc').checked = state.store.settings.sources?.sc !== false;
  showGateScene('setup');
}

function bindSetupEvents() {
  $('#login-discord').addEventListener('click', async () => {
    const btn = $('#login-discord');
    const err = $('#login-err');
    if (btn.disabled) return;
    btn.disabled = true;
    btn.querySelector('span').textContent = 'Открываю Discord…';
    err.hidden = true;
    try {
      await bliss.auth.login('discord');
      state.store.account = { seen: true, via: 'discord' };
      save('account');
      await reloadStore();
      renderProfile();
      toast('С возвращением!');
      hideLogin();
      await enterAfterGate();
    } catch (e) {
      err.hidden = false;
      err.textContent = ipcErr(e) || 'Не удалось войти — проверь подключение и попробуй ещё раз';
    } finally {
      btn.disabled = false;
      btn.querySelector('span').textContent = 'Войти через Discord';
    }
  });

  $('#login-guest').addEventListener('click', async () => {
    state.store.account = { seen: true, via: 'guest' };
    save('account');
    hideLogin();
    await enterAfterGate();
  });

  $('#setup-config').addEventListener('click', () => {
    const opts = $('.setup-opts');
    opts.hidden = !opts.hidden;
  });

  if (!state.setupProgressBound) {
    state.setupProgressBound = true;
    bliss.setup.onProgress(p => {
      const pct = Math.round((p.progress || 0) * 100);
      $('#setup-num').textContent = String(pct);
      $('#setup-fill').style.width = pct + '%';
      if (p.stage === 'download') {
        $('#setup-stage').textContent = 'устанавливаю';
        $('#setup-note').textContent = 'Загружаю движок потоков yt-dlp…';
      } else if (p.stage === 'verify') {
        $('#setup-stage').textContent = 'проверяю';
        $('#setup-note').textContent = 'Проверяю работу движка…';
      } else if (p.stage === 'done') {
        $('#setup-stage').textContent = 'готово';
        $('#setup-note').textContent = `Nuk ${appVersion} готов к запуску`;
      }
    });
  }

  $('#setup-install').addEventListener('click', async () => {
    state.store.settings.sources = { yt: $('#opt-yt').checked, sc: $('#opt-sc').checked };
    saveSettings();
    $('[data-step="intro"]').hidden = true;
    $('[data-step="progress"]').hidden = false;
    $('#setup-err-box')?.remove();
    try {
      await bliss.setup.install();
      await bliss.setup.finish(false);
      state.store.installed = true;
      setTimeout(() => {
        if (state.setupScene) { state.setupScene.dispose(); state.setupScene = null; }
        $('#setup').hidden = true;
        playSplash();
      }, 450);
    } catch (e) {
      $('#setup-stage').textContent = 'ошибка';
      $('#setup-note').textContent = e?.message || 'Не удалось загрузить yt-dlp';
      const box = document.createElement('div');
      box.id = 'setup-err-box';
      box.className = 'setup-err';
      box.innerHTML = `<button class="btn btn-white sm" id="setup-retry">Повторить</button><button class="setup-skip" id="setup-skip">Продолжить с локальными файлами</button>`;
      $('[data-step="progress"]').appendChild(box);
      $('#setup-retry').onclick = () => $('#setup-install').click();
      $('#setup-skip').onclick = async () => {
        await bliss.setup.finish(true);
        if (state.setupScene) { state.setupScene.dispose(); state.setupScene = null; }
        $('#setup').hidden = true;
        playSplash();
      };
    }
  });
}

function playSplash() {
  const sp = $('#splash');
  const word = $('#splash-word');
  sp.classList.remove('out');
  sp.hidden = false;
  word.innerHTML = 'bliss'.split('').map((ch, i) => `<span style="animation-delay:${(0.15 + i * 0.08).toFixed(2)}s">${ch}</span>`).join('');

  // Предзагружаем интерфейс приложения в фоне заранее, пока крутится анимация логотипа
  prepareAppBackground();

  setTimeout(() => {
    // Плавный единовременный кроссфейд заставки и приложения
    sp.classList.add('out');
    revealAppWithCrossfade();
    setTimeout(() => {
      sp.hidden = true;
    }, 600);
  }, 1800);
}

function prepareAppBackground() {
  $('#app').hidden = false;
  $('#app').style.opacity = '0';
  document.body.classList.toggle('no-track', !state.current);
  const startPanel = window.innerWidth > 1100 && state.store.settings.lyricsOpen && !!state.store.session?.queue?.length;
  setPanel(startPanel, 'lyrics', false);
  go('home');
  updatePlayerChrome();
  syncControlStates();
}

function revealAppWithCrossfade() {
  showRelease(appVersion, wasInstalled);
  const app = $('#app');
  app.style.opacity = '';
  app.classList.remove('fade-in');
  void app.offsetWidth; // force reflow
  app.classList.add('fade-in');
}

function enterApp() {
  prepareAppBackground();
  revealAppWithCrossfade();
}

/* ------------------------------------------------------- event wiring */
function wireEvents() {
  // Window chrome
  $$('.win-btns button[data-win]').forEach(btn => {
    btn.addEventListener('click', () => bliss.win(btn.dataset.win));
  });

  const listen=(name,handler)=>audio.addEventListener(name,handler);
  listen('playing', () => {
    if (desktopGraph && state.backend === 'audio') ensureAudioGraph();
    publishRoomState();
    notifyPresence();
    if (audio.paused || state.backend !== 'audio') return;
    document.body.classList.add('playing');
    updateHeroWaveLabel();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
  });
  listen('pause', () => {
    publishRoomState();
    notifyPresence();
    captureSession();
    if (state.backend !== 'audio') return;
    document.body.classList.remove('playing');
    updateHeroWaveLabel();
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
  });
  listen('waiting', () => {
    if(state.backend!=='audio') return;
    document.body.classList.remove('playing');
    document.body.classList.add('loading');
  });
  listen('playing', () => { if (state.backend === 'audio') { document.body.classList.remove('loading'); highlightCurrentRows(); } });
  listen('canplay', () => { if (state.backend === 'audio') document.body.classList.remove('loading'); });
  listen('timeupdate', () => { if (state.backend === 'audio') { updateProgressUI(); syncLyricTime(); } });
  listen('loadedmetadata', () => { if (state.backend === 'audio') updateProgressUI(); });
  listen('ended', () => { if (state.backend === 'audio') playNext(true); });
  listen('error', () => {
    if (state.backend !== 'audio' || !audio.src) return;
    document.body.classList.remove('loading');
    document.body.classList.remove('playing');
    toast('Ошибка декодирования аудио');
  });

  // Sliders
  bindSlider($('#seek'), v => {
    state.seeking = true;
    $('#t-cur').textContent = fmtTime(v * curDuration());
  }, v => {
    state.seeking = false;
    seekTo(v * curDuration());
  }, v => fmtTime(v * curDuration()));

  bindSlider($('#pulse-seek'), v => {
    state.seeking = true;
    $('#pulse-t-cur').textContent = fmtTime(v * curDuration());
  }, v => {
    state.seeking = false;
    seekTo(v * curDuration());
  }, v => fmtTime(v * curDuration()));

  bindSlider($('#vol'), v => setVolume(v), v => setVolume(v));
  bindSlider($('#pulse-vol'), v => setVolume(v), v => setVolume(v));
  $('#vol-btn').addEventListener('click', () => setVolume(state.muted || audio.volume === 0 ? (state.prevVol || 0.8) : 0));
  $('#pulse-vol-btn')?.addEventListener('click', () => setVolume(state.muted || audio.volume === 0 ? (state.prevVol || 0.8) : 0));
  $('#pulse-t-cur')?.addEventListener('click', () => promptTimeJump());

  // Global delegated clicks
  document.addEventListener('click', e => {
    // Close menus/popovers on outside click
    if (!e.target.closest('#menu') && !e.target.closest('[data-more-id]') && !e.target.closest('#np-more')) closeMenu();
    if (!e.target.closest('#popover') && !e.target.closest('[data-pop]')) closePopover();

    // Backdrop close modal
    if (e.target.id === 'modal') dismissModal();

    // Quick search chip
    const qq = e.target.closest('[data-quick-q]');
    if (qq) {
      state.searchQuery = qq.dataset.quickQ;
      const inp = $('#search-input');
      if (inp) { inp.value = state.searchQuery; $('#search-clear').hidden = false; }
      runSearch();
      return;
    }

    const shelf = e.target.closest('[data-play-list]');
    if (shelf) {
      playQueue(state.listContexts[shelf.dataset.playList]);
      return;
    }
    // Artist click in library
    const art = e.target.closest('[data-artist-q]');
    if (art) {
      state.searchQuery = art.dataset.artistQ;
      state.searchSource = 'all';
      go('search');
      runSearch();
      return;
    }

    // External URL link (e.g. Genius source header)
    const extEl = e.target.closest('[data-ext-url]');
    if (extEl && extEl.dataset.extUrl) {
      bliss.openExternal(extEl.dataset.extUrl);
      return;
    }

    // Lyric seek click
    const ly = e.target.closest('.ly[data-t]');
    if (ly) {
      if (e.altKey) { setLyricLineTiming(Number(ly.dataset.ly)); return; }
      const sec = Math.max(0,Number(state.lyricsData?.synced?.[Number(ly.dataset.ly)]?.t ?? ly.dataset.t)-getOffsetSec());
      if (isFinite(sec) && curDuration() > 0) {
        seekTo(sec);
        const scroller=ly.closest('.np-lyrics, #panel-body');
        if(scroller) delete scroller.dataset.manualUntil;
        state.activeLyricIdx=-1;
        syncLyricTime();
      }
      return;
    }

    // Pulse lyric click → перемотка на строку (как в Spotify)
    const plyEl = e.target.closest('.ply');
    if (plyEl && e.target.closest('#pulse-lyric')) {
      // Смещение — по текущей роли слота (во время анимации перелистывания id/тексты ещё старые).
      const roleOff = plyEl.classList.contains('slot-now') ? 0
        : plyEl.classList.contains('slot-prev') ? -1
        : plyEl.classList.contains('slot-next') ? 1
        : (plyEl.id === 'ply-spare-top' ? -2 : 2);
      const d = state.lyricsData;
      const idx = (state.activeLyricIdx ?? -1) + roleOff;
      const line = d?.synced?.[idx];
      if ((e.ctrlKey || e.metaKey) && line) { setLyricLineTiming(idx); return; }
      if (line && curDuration() > 0) seekTo(Math.max(0, Number(line.t) - 0.15 - getOffsetSec()));
      return;
    }

    // Pulse mode pill click
    const pm = e.target.closest('[data-pulse-mode]');
    if (pm) {
      setPulseMode(Number(pm.dataset.pulseMode), false);
      return;
    }

    // Add tracks to playlist button on card
    const addToPl = e.target.closest('[data-add-to-pl]');
    if (addToPl) {
      e.stopPropagation();
      openAddTracksModal(addToPl.dataset.addToPl);
      return;
    }

    // Play playlist button on card
    const playPl = e.target.closest('[data-play-pl]');
    if (playPl) {
      e.stopPropagation();
      const pl = getPlaylistObj(playPl.dataset.playPl);
      const pts = pl ? playlistTracks(pl) : [];
      if (pts.length) playQueue(pts, 0);
      else toast('Плейлист пуст');
      return;
    }

    // Заголовок папки плейлистов — свернуть/развернуть
    const folderHead = e.target.closest('[data-folder]');
    if (folderHead) {
      const folders = (state.closedFolders ||= new Set());
      const name = folderHead.dataset.folder;
      if (folders.has(name)) folders.delete(name); else folders.add(name);
      renderSideLib();
      return;
    }

    // Open playlist
    const openPl = e.target.closest('[data-open-pl]');
    if (openPl) { go('playlist', { playlistId: openPl.dataset.openPl }); return; }

    // Open library tab shortcut
    const openLib = e.target.closest('[data-open-lib]');
    if (openLib) { state.libTab = openLib.dataset.openLib; go('library'); return; }

    // Like button
    const likeBtn = e.target.closest('[data-like-id]');
    if (likeBtn) {
      e.stopPropagation();
      const t = state.currentTracksMap.get(likeBtn.dataset.likeId) || (state.current?.id === likeBtn.dataset.likeId ? state.current : null);
      if (t) toggleLike(t);
      return;
    }

    // More button on track row
    const moreBtn = e.target.closest('[data-more-id]');
    if (moreBtn) {
      e.stopPropagation();
      const t = state.currentTracksMap.get(moreBtn.dataset.moreId);
      if (t) openTrackMenu(t, moreBtn, { playlistId: state.route === 'playlist' ? state.playlistId : null });
      return;
    }

    const nextUp=e.target.closest('[data-q-next]');
    if (nextUp) return moveUpNext(Number(nextUp.dataset.qNext));
    // Queue remove button
    const qRm = e.target.closest('[data-q-rm]');
    if (qRm) {
      e.stopPropagation();
      removeQueueItem(Number(qRm.dataset.qRm));
      return;
    }

    // Queue item click
    const qItem = e.target.closest('.q-item[data-q-idx]');
    if (qItem) {
      const idx = Number(qItem.dataset.qIdx);
      if (idx===state.index) return togglePlay();
      if (idx >= 0 && idx < state.queue.length) {
        state.index = idx;
        loadAndPlay(state.queue[idx]);
      }
      return;
    }

    // Мультивыбор треков (чекбокс в строке, Shift — диапазон)
    const selBtn = e.target.closest('[data-sel]');
    if (selBtn) {
      toggleSelTrack(selBtn.dataset.sel, e.shiftKey);
      return;
    }

    const moreTracks=e.target.closest('[data-more-tracks]');
    if (moreTracks) {
      const {moreTracks:ctx,offset}=moreTracks.dataset;
      moreTracks.insertAdjacentHTML('beforebegin',trackPage(ctx,Number(offset)));
      moreTracks.remove();
      return;
    }
    // Track row click
    const trk = e.target.closest('.trk[data-ctx]');
    if (trk) {
      const list = state.listContexts[trk.dataset.ctx];
      const idx = Number(trk.dataset.idx);
      if (list && list[idx]) {
        if (state.current?.id === list[idx].id) togglePlay();
        else playQueue(list, idx);
      }
      return;
    }

    // Card click
    const card = e.target.closest('.card[data-ctx]');
    if (card) {
      const list = state.listContexts[card.dataset.ctx];
      const idx = Number(card.dataset.cardIdx);
      if (list && list[idx]) {
        if (state.current?.id === list[idx].id) togglePlay();
        else playQueue(list, idx);
      }
      return;
    }

    // Popovers
    const popBtn = e.target.closest('[data-pop]');
    if (popBtn) { openPopover(popBtn.dataset.pop, popBtn); return; }

    // Panel toggle buttons
    const panBtn = e.target.closest('[data-panel]');
    if (panBtn) {
      const tab = panBtn.dataset.panel;
      setPanel(!(state.panelOpen && state.panelTab === tab), tab);
      return;
    }

    // Panel tabs
    const tabBtn = e.target.closest('#panel-tabs button[data-tab]');
    if (tabBtn) { setPanel(true, tabBtn.dataset.tab); return; }

    // Playback controls
    const ctl = e.target.closest('[data-ctl]');
    if (ctl) {
      e.stopPropagation();
      const c = ctl.dataset.ctl;
      if (c === 'speed') cycleSpeed();
      else if (c === 'play') togglePlay();
      else if (c === 'prev') playPrev();
      else if (c === 'next') playNext(false);
      else if (c === 'shuffle') toggleShuffle();
      else if (c === 'repeat') cycleRepeat();
      return;
    }

    // Actions
    const act = e.target.closest('[data-action]');
    if (act) {
      const a = act.dataset.action;
      if (a === 'import' || a === 'import-files') importAudio('files');
      else if (a === 'import-folder') importAudio('folder');
      else if (a === 'new-playlist') createPlaylistModal();
      else if (a === 'pulse') openPulse();
      else if (a === 'pulse-close') closePulse();
      else if (a === 'pulse-wave') { state.current ? startWave(state.current) : startWave(); }
      else if (a === 'lyrics-search') openGeniusSearchModal();
      else if (a === 'offset-minus') setOffsetSec(-0.5);
      else if (a === 'offset-plus') setOffsetSec(0.5);
      else if (a === 'offset-edit') openLyricEditorModal();
      else if (a === 'support-open') openSupportModal();
      else if (a === 'lyrics-ru') toggleTranslation();
      else if (a === 'lyrics-ai') {
        if (!isAdmin()) return;
        const d = state.lyricsData;
        if (!d?.synced?.length || !state.current) { toast('Нет синхронизированного текста для проверки'); return; }
        const track=state.current;
        act.disabled=true;
        toast('Проверяю текст и тайминги…');
        bliss.lyricsAiCheck(track, adjustedLines(d), curDuration()).then(res => {
          if(state.current===track && state.lyricsData===d) openAiLyricsModal(res, track);
        }).catch(e => toast(ipcErr(e), 3500)).finally(()=>{act.disabled=false;});
      }
      else if (a === 'lyrics-pin' || a === 'lyrics-report') {
        if (!isAdmin()) openReportModal();
        else if(state.current?.path || !state.lyricsData?.synced?.length) toast('Для закрепления нужен текст с таймингами YouTube или SoundCloud');
        else confirmLyrics();
      }
      else if (a === 'acct-settings') {
        go('settings');
        $('#settings-accounts').open = true;
      }
      else if (a === 'login-discord') loginFromUi();
      else if (a === 'switch-profile') {
        const prof = (state.store.profiles || []).find(p => p.id === act.dataset.profile);
        if (prof?.hasPin) pinModal('Введите PIN профиля', 'Войти', pin => switchProfileFromUi(act.dataset.profile, pin));
        else switchProfileFromUi(act.dataset.profile);
      }
      else if (a === 'set-pin') {
        const change=previous=>pinModal('Новый PIN · 4–12 цифр', 'Сохранить', async pin => {
        try {
          await bliss.auth.setProfilePin(pin || null,previous);
          await reloadStore();
          renderProfile();
          toast(pin ? 'PIN установлен' : 'PIN снят');
        } catch (e) { toast(ipcErr(e) || 'Не удалось изменить PIN', 4000); }
        });
        if (state.store.profiles?.some(p=>p.active && p.hasPin)) pinModal('Текущий PIN','Далее',change);
        else change();
      }
      else if (a === 'remove-profile') {
        const id=act.dataset.profile;
        if (state.store.profiles?.some(p=>p.id===id && p.hasPin)) pinModal('PIN удаляемого профиля','Удалить',pin=>removeProfileFromUi(id,pin));
        else removeProfileFromUi(id);
      }
      else if (a === 'add-profile') loginFromUi();
      else if (a === 'logout-discord') logoutDiscord();
      else if (a === 'logout-all') confirmModal('Выйти на всех устройствах?', 'Для доступа к Nuk потребуется войти снова.', 'Выйти', ()=>bliss.auth.logoutAll().catch(e=>toast(ipcErr(e),4000)));
      else if (a === 'fill-related' && state.current) {
        toast('Подбираю похожие…');
        extendWave(state.current).then(ok => toast(ok ? 'Добавлено в очередь' : 'Новых рекомендаций не найдено'));
      }
      return;
    }

    // Navigation
    const nav = e.target.closest('[data-go]');
    if (nav) {
      if (e.target.closest('#mini') && e.target.closest('button')) return;
      go(nav.dataset.go);
    }
  });

  // Right-click context menu on track rows
  document.addEventListener('contextmenu', e => {
    const trk = e.target.closest('.trk[data-id]');
    if (!trk) return;
    e.preventDefault();
    const t = state.currentTracksMap.get(trk.dataset.id);
    if (t) openTrackMenu(t, e, { playlistId: state.route === 'playlist' ? state.playlistId : null });
  });

  $('#panel-close').addEventListener('click', () => setPanel(false, state.panelTab));
  $('#pl-like').addEventListener('click', () => state.current && toggleLike(state.current));
  $('#pulse-like')?.addEventListener('click', () => state.current && toggleLike(state.current));
  $('#pulse-mode').addEventListener('click', () => {
    setPulseMode(state.pulseMode + 1, true);
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', e => {
    const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF' && $('#modal').hidden) {
      e.preventDefault();
      if ($('#app').hidden) return;
      if (state.pulseOpen) closePulse();
      go('search');
      return;
    }
    if (e.key === 'Escape') {
      if (!$('#modal').hidden && $('#modal #ly-edit-save')) { e.preventDefault(); return; }
      if (!$('#modal').hidden) dismissModal();
      else if (!$('#menu').hidden) closeMenu();
      else if (!$('#popover').hidden) {
        $('[data-pop="player"][aria-expanded="true"]')?.focus();
        closePopover();
      }
      else if (state.pulseOpen) closePulse();
      else if (state.panelOpen) setPanel(false);
      else if (state.route==='now') $('#np-close')?.click();
      return;
    }
    if (typing || $('#app').hidden || !$('#modal').hidden) return;
    if ((e.ctrlKey || e.metaKey || e.altKey) && !['ArrowLeft','ArrowRight'].includes(e.key)) return;
    if (state.pulseOpen && /^[1-4]$/.test(e.key)) { setPulseMode(Number(e.key) - 1, true); return; }
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowRight' && e.ctrlKey) { e.preventDefault(); playNext(false); }
    else if (e.key === 'ArrowLeft' && e.ctrlKey) { e.preventDefault(); playPrev(); }
    else if (e.key === 'ArrowRight' && curDuration() > 0) { seekTo(curTime() + (e.shiftKey ? 15 : 5)); }
    else if (e.key === 'ArrowLeft' && curDuration() > 0) { seekTo(curTime() - (e.shiftKey ? 15 : 5)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setVolume(audio.volume + 0.05); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setVolume(audio.volume - 0.05); }
    else if (e.key.toLowerCase() === 'm') setVolume(state.muted || audio.volume === 0 ? (state.prevVol || 0.8) : 0);
    else if (e.key.toLowerCase() === 'l' && state.current) toggleLike(state.current);
    else if (e.key.toLowerCase() === 's') toggleShuffle();
    else if (e.key.toLowerCase() === 'r') cycleRepeat();
    else if (e.key.toLowerCase() === 'p') state.pulseOpen ? closePulse() : openPulse();
  });

  bindSetupEvents();
}

/* ------------------------------------------------------------------ boot */
const accents={
  mono:['Монохром','#ffffff','#000000'], violet:['Фиолетовый','#c1a4ff','#6836bd'],
  blue:['Синий','#82c4ff','#105fba'],mint:['Мята','#62e4bc','#007458'],
  amber:['Янтарный','#ffca68','#974900'],rose:['Розовый','#ff9cc9','#ae2264'],
  cyan:['Циан','#74e8ff','#087b9d'], lime:['Лайм','#b8ef72','#4f8c16'],
  coral:['Коралловый','#ff9b82','#b74332']
};
function applyTheme(value) {
  const theme = value === 'light' ? 'light' : 'dark';
  const root=document.documentElement;
  const key=Object.hasOwn(accents,state.store.settings?.accent)?state.store.settings.accent:'mono';
  root.toggleAttribute('data-colored',key!=='mono');
  root.style.setProperty('--base-accent',accents[key][theme==='light'?2:1]);
  $$('[data-accent-choice]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.accentChoice===key)));
  document.documentElement.dataset.theme = theme;
  backdrop(state.store.settings,accountKey());
  artwork(state.store.settings,state.current?.cover,true);
  $$('[data-theme-choice]').forEach(button => {
    const active = button.dataset.themeChoice === theme;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

let wasInstalled = false;
async function init() {
  wireEvents();
  const setupRequest=bliss.setup.status();
  try {
    const loaded = await bliss.store.get();
    if (loaded && typeof loaded === 'object') state.store = Object.assign(state.store, loaded);
  } catch {}
  if (!state.store.settings) state.store.settings = {};
  applyTheme(state.store.settings.theme);
  state.store.settings = Object.assign(
    { volume: 0.8, eq: { enabled: false, preset: 'flat', gains: Array(EQ_FREQS.length).fill(0) }, sources: { yt: true, sc: true }, lyricsOpen: true, autoWave: true, ytWebview: true, pulseMode: 0, audioQuality: 'max', roomServerUrl: '' },
    state.store.settings
  );
  if (!state.store.settings.sources) state.store.settings.sources = { yt: true, sc: true };
  if (!state.store.settings.eq) state.store.settings.eq = { enabled: false, preset: 'flat', gains: Array(EQ_FREQS.length).fill(0) };

  if (winEq) state.store.settings.eq = winEq.normalize(state.store.settings.eq, EQ_PRESETS);
  for(const [key,profile] of Object.entries(state.store.settings.eqProfiles||{}))
    state.store.settings.eqProfiles[key]=winEq.normalize(profile,EQ_PRESETS);
  const vol = typeof state.store.settings.volume === 'number' ? state.store.settings.volume : 0.8;
  audio.volume = vol;
  applyRate(state.store.settings.playbackRate, false);
  state.prevVol = vol || 0.8;
  ytEngine.setVolume(vol, vol === 0);
  ytEngine.setEq(state.store.settings.eq);
  setSlider($('#vol'), vol * 100);
  setSlider($('#pulse-vol'), vol * 100);
  state.pulseMode = resolveSavedPulseMode();
  renderPulseModes();
  const cacheReady=refreshCachedIds();
  renderProfile();
  if (!state.roomBound) {
    state.roomBound = true;
    bliss.room.onState(snap => applyRemoteRoomState(snap));
  }
  const [setup] = await Promise.all([setupRequest,cacheReady]);
  appVersion = setup.version;
  wasInstalled = !!setup.installed;
  $('#setup-version').textContent = appVersion;
  if (setup.setupMode) return showSetup();
  wireUpdater();
  setInterval(()=>syncLibrary('auto'),60000);
  setTimeout(()=>syncLibrary('auto'),4000);
  bliss.onLinkOffer?.(offer => showLinkOffer(offer?.url));
  document.addEventListener('paste', e => {
    if (e.target?.closest?.('input,textarea,[contenteditable="true"]')) return;
    const txt=(e.clipboardData?.getData('text')||'').trim().split(/\s+/)[0];
    if (txt) showLinkOffer(txt);
  });
  $('#link-offer-play').onclick=()=>playLinked(false);
  $('#link-offer-queue').onclick=()=>playLinked(true);
  $('#link-offer-close').onclick=hideLinkOffer;
  bliss.access?.onChange(async () => {
    await reloadStore();
    if (!isAdmin() && $('#ac-id')) closeModal();
    renderProfile();
    if (state.route==='settings') renderView();
  });
  bliss.support.onActivated(async res => {
    await reloadStore().catch(() => {});
    renderProfile();
    if (state.route === 'settings') renderView();
    if (res?.ok) {
      if (!$('#modal').hidden) closeModal();
      toast(res.premium ? 'Premium · ' + premiumUntil(state.store.premium) : 'Спасибо за поддержку Nuk!', 4000);
    } else if (res?.error) {
      if ($('#sup-go')) openCheckout(!!$('.plan-card', $('#modal')));
      toast(res.error, 4000);
    }
  });
  if (state.store.room?.meId) state.roomMeId = state.store.room.meId;

  // Вход в приложение: без аккаунта (Discord) или гостя — экран логина
  if (!state.store.account || !state.store.account.seen) {
    showLogin();
    return;
  }
  await enterAfterGate(setup);
}

init();
