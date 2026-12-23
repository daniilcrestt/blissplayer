// Мобильная замена десктопного yt-engine (Electron <webview>): тот же интерфейс
// createYtEngine(holder, handlers) -> {load, play, pause, stop, seek, setVolume, setEq,
// getFreq, getWave, currentTime, duration, paused, buffering, active, vid},
// но внутри — официальный YouTube IFrame API вместо гостевой страницы с инжектом.
// Спектр у iframe недоступен (CORS), поэтому визуализатор питается синтезом,
// как fallback в десктопном движке. EQ применить к iframe нельзя — setEq только запоминает.
export function createYtEngine(holder, handlers = {}) {
  let player = null;
  let apiPromise = null;
  let active = false;
  let currentVid = '';
  let paused = true;
  let buffering = false;
  let desiredPlaying = false;
  let duration = 0;
  let baseTime = 0;
  let pendingLoad = null;
  let volume = 0.8;
  let muted = false;
  let eq = { enabled: false, gains: Array(10).fill(0) };

  const freqData = new Uint8Array(256);
  const waveData = new Uint8Array(512).fill(128);
  let level = 0;

  function loadApi() {
    if (window.YT?.Player) return Promise.resolve();
    return new Promise(resolve => {
      window.onYouTubeIframeAPIReady = () => resolve();
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => resolve();
      document.head.appendChild(s);
      setTimeout(resolve, 6000);
    });
  }

  function applyVolume() {
    if (!player) return;
    try { player.setVolume(Math.round(volume * 100)); } catch {}
    try { muted ? player.mute() : player.unMute(); } catch {}
  }

  function doLoad({ vid, startAt, autoplay }) {
    if (!player) return;
    buffering = true;
    handlers.onWaiting?.();
    try {
      if (autoplay) player.loadVideoById({ videoId: vid, startSeconds: startAt || 0 });
      else if (player.cueVideoById) player.cueVideoById(vid, startAt || 0);
      else player.loadVideoById({ videoId: vid, startSeconds: startAt || 0 });
    } catch {
      handlers.onError?.('Не удалось открыть YouTube');
    }
  }

  function ensurePlayer() {
    if (player) return Promise.resolve(player);
    if (!apiPromise) {
      apiPromise = loadApi().then(() => {
        if (!window.YT?.Player) throw new Error('YouTube API недоступен');
        let target = document.getElementById('yt-frame');
        if (!target && holder) {
          target = document.createElement('div');
          target.id = 'yt-frame';
          holder.appendChild(target);
        }
        player = new YT.Player(target || 'yt-frame', {
          width: 320, height: 180,
          playerVars: { autoplay: 0, controls: 0, modestbranding: 1, rel: 0, playsinline: 1 },
          events: {
            onReady: () => {
              applyVolume();
              if (pendingLoad) { const p = pendingLoad; pendingLoad = null; doLoad(p); }
            },
            onStateChange: e => {
              if (!active) return;
              const st = e.data;
              try { duration = player.getDuration() || duration; } catch {}
              const prevPaused = paused, prevBuffering = buffering;
              if (st === 1) { // playing
                paused = false; buffering = false;
                if (prevBuffering || prevPaused) handlers.onPlaying?.();
                if (prevPaused) handlers.onPlay?.();
              } else if (st === 2) { // paused
                paused = true; buffering = false;
                if (!prevPaused) handlers.onPause?.();
              } else if (st === 3) { // buffering
                buffering = true;
                if (!prevBuffering) handlers.onWaiting?.();
              } else if (st === 0) { // ended
                paused = true; buffering = false; desiredPlaying = false;
                handlers.onEnded?.();
                return;
              } else if (st === 5) { // cued
                paused = true; buffering = false;
              }
              handlers.onTimeUpdate?.();
            },
            onError: e => {
              if (!active) return;
              buffering = false;
              const code = e?.data;
              const reason = (code === 101 || code === 150)
                ? 'Видео запрещено к воспроизведению вне YouTube'
                : code === 100 ? 'Видео не найдено на YouTube'
                : 'Ошибка воспроизведения YouTube';
              handlers.onError?.(reason);
            }
          }
        });
        return player;
      });
    }
    return apiPromise;
  }

  function getCurrentTime() {
    if (!active) return 0;
    try {
      const t = player?.getCurrentTime?.();
      if (typeof t === 'number' && Number.isFinite(t)) return duration > 0 ? Math.min(duration, t) : t;
    } catch {}
    return baseTime;
  }
  function getDuration() {
    try { const d = player?.getDuration?.(); if (d > 0) duration = d; } catch {}
    return duration;
  }

  function synthesizeSpectrum() {
    const t = performance.now() / 1000;
    const beat = Math.pow(0.5 + 0.5 * Math.sin(t * 7.2), 3);
    for (let i = 0; i < 160; i++) {
      const p = i / 160;
      const bass = Math.exp(-p * 5.5) * (0.45 + 0.45 * beat);
      const mid = Math.exp(-Math.pow((p - 0.28) / 0.18, 2)) * (0.3 + 0.25 * Math.sin(t * 3.7 + i * 0.14));
      const hi = (1 - p * 0.4) * 0.16 * (0.5 + 0.5 * Math.sin(t * 9.3 + i * 0.5));
      const target = Math.max(0, Math.min(255, (bass + mid + hi) * 215));
      freqData[i] = Math.round(freqData[i] * 0.72 + target * 0.28);
    }
    for (let i = 0; i < waveData.length; i++) {
      const u = i / waveData.length;
      const w = Math.sin(u * Math.PI * 6 + t * 11) * 0.32 + Math.sin(u * Math.PI * 14 - t * 7) * 0.16;
      waveData[i] = Math.round(128 + w * (40 + beat * 35));
    }
    level += ((0.32 + beat * 0.38) - level) * 0.2;
  }

  setInterval(() => {
    if (active && !paused && !buffering) handlers.onTimeUpdate?.();
  }, 180);

  return {
    get active() { return active; },
    get vid() { return currentVid; },
    get currentTime() { return getCurrentTime(); },
    get duration() { return getDuration(); },
    get paused() { return !active || paused; },
    get buffering() { return active && buffering; },

    load(vid, { startAt = 0, autoplay = true } = {}) {
      if (!vid) return;
      active = true;
      currentVid = vid;
      baseTime = startAt || 0;
      duration = 0;
      paused = !autoplay;
      buffering = true;
      desiredPlaying = !!autoplay;
      handlers.onWaiting?.();
      const req = { vid, startAt: startAt || 0, autoplay: desiredPlaying };
      if (player) doLoad(req);
      else {
        pendingLoad = req;
        ensurePlayer().catch(() => handlers.onError?.('YouTube недоступен — проверьте сеть'));
      }
    },

    play() {
      if (!active) return;
      desiredPlaying = true;
      paused = false;
      try { player?.playVideo(); } catch {}
      handlers.onPlay?.();
    },

    pause() {
      if (!active) return;
      desiredPlaying = false;
      baseTime = getCurrentTime();
      paused = true;
      buffering = false;
      try { player?.pauseVideo(); } catch {}
      handlers.onPause?.();
    },

    stop() {
      if (!active && !currentVid) return;
      active = false;
      currentVid = '';
      desiredPlaying = false;
      paused = true;
      buffering = false;
      baseTime = 0;
      duration = 0;
      level = 0;
      freqData.fill(0);
      waveData.fill(128);
      try { player?.stopVideo(); } catch {}
    },

    seek(sec) {
      if (!active) return;
      const dur = getDuration();
      const target = Math.max(0, dur > 0 ? Math.min(dur, sec) : sec);
      baseTime = target;
      try { player?.seekTo(target, true); } catch {}
      handlers.onTimeUpdate?.();
    },

    setVolume(vol, isMuted) {
      if (typeof vol === 'number') volume = Math.max(0, Math.min(1, vol));
      if (typeof isMuted === 'boolean') muted = isMuted;
      applyVolume();
    },

    setEq(nextEq) {
      if (!nextEq) return;
      eq = {
        enabled: !!nextEq.enabled,
        gains: Array.isArray(nextEq.gains) ? nextEq.gains.slice(0, 10) : Array(10).fill(0)
      };
      // К iframe-аудио WebAudio/EQ неприменим (cross-origin) — на YT-треках EQ не работает,
      // на SoundCloud/локальных работает через <audio> в app.js.
    },

    getFreq() {
      if (!active || paused || buffering) {
        level *= 0.9;
        for (let i = 0; i < freqData.length; i++) freqData[i] = Math.floor(freqData[i] * 0.88);
        return { data: freqData, level };
      }
      synthesizeSpectrum();
      return { data: freqData, level };
    },

    getWave() { return waveData; }
  };
}
