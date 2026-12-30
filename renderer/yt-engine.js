import '../src/windows-eq.js';
// Фоновый движок YouTube WebView.

export function createYtEngine(webview, handlers = {}) {
  let domReady = false;
  let active = false;
  let currentVid = '';
  let seq = 0;

  let baseTime = 0;
  let lastStateAt = 0;
  let duration = 0;
  let paused = true;
  let buffering = false;
  let desiredPlaying = false;
  let startOffset = 0;
  let seekGuardUntil = 0;
  let lastProgressAt = 0;
  let adPlaying = false;
  let warming = false;

  let volume = 0.8;
  let muted = false;
  let rate = 1;
  let eq = globalThis.BlissWindowsEQ.normalize({});

  const freqData = new Uint8Array(256);
  const waveData = new Uint8Array(512).fill(128);
  let level = 0;
  let lastRealSpectrumAt = 0;

  function send(channel, payload) {
    if (!webview || !domReady) return false;
    try {
      webview.send(channel, payload);
      return true;
    } catch {
      return false;
    }
  }

  function hydrateGuest() {
    if (!domReady) return;
    send('yt:volume', { volume, muted });
    send('yt:eq', eq);
    send('yt:rate', { rate });
    if (active && currentVid) {
      send('yt:load', {
        vid: currentVid,
        seq,
        startAt: startOffset,
        autoplay: desiredPlaying
      });
      startOffset = 0;
    } else {
      send('yt:stop');
    }
  }

  if (webview) {
    webview.addEventListener('dom-ready', () => {
      domReady = true;
      warming = false;
      try { webview.setAudioMuted(!active); } catch {}
      hydrateGuest();
    });

    webview.addEventListener('did-start-navigation', e => {
      if (e.isMainFrame && !e.isInPlace && !e.isSameDocument) domReady = false;
    });

    webview.addEventListener('did-fail-load', e => {
      if (!active || e.isMainFrame === false || e.errorCode === -3) return; // -3 = ERR_ABORTED on fast switch
      handlers.onError?.('Не удалось открыть YouTube WebView');
    });

    webview.addEventListener('ipc-message', e => {
      const { channel, args } = e;
      const msg = args?.[0] || {};
      if (!active) return;

      if (channel === 'yt:state') {
        if (msg.vid !== currentVid || msg.seq !== seq) return;
        const now = performance.now();
        if (msg.dur > 0) duration = msg.dur;
        adPlaying=!!msg.ad;
        // Only actual media progress counts. A stuck player can report "playing" forever.
        if (!adPlaying && now >= seekGuardUntil && Number.isFinite(msg.cur) && msg.cur>=0 &&
            !(msg.buffering && !msg.dur && !msg.cur)) {
          if (msg.cur>baseTime) lastProgressAt=now;
          baseTime = msg.cur;
          lastStateAt = now;
        }
        if (adPlaying) lastProgressAt=now;
        const prevPaused = paused;
        const prevBuffering = buffering;
        paused = !!msg.paused;
        buffering = !!msg.buffering;

        if (buffering && !prevBuffering) handlers.onWaiting?.();
        if (!buffering && !paused && (prevBuffering || prevPaused)) handlers.onPlaying?.();
        if (!paused && prevPaused) handlers.onPlay?.();
        if (paused && !prevPaused && !buffering) handlers.onPause?.();
        handlers.onTimeUpdate?.();
      } else if (channel === 'yt:spectrum') {
        const f = msg.freq;
        let peak = 0;
        if (Array.isArray(f)) {
          const lim = Math.min(f.length, freqData.length);
          for (let i = 0; i < lim; i++) {
            freqData[i] = f[i];
            if (f[i] > peak) peak = f[i];
          }
        }
        const w = msg.wave;
        if (Array.isArray(w)) {
          const step = w.length / waveData.length;
          for (let i = 0; i < waveData.length; i++) {
            waveData[i] = w[Math.min(w.length - 1, Math.floor(i * step))];
          }
        }
        if (peak > 1) {
          level = typeof msg.level === 'number' ? msg.level : level;
          lastRealSpectrumAt = performance.now();
        }
      } else if (channel === 'yt:ended') {
        if (msg.vid !== currentVid || msg.seq !== seq) return;
        paused = true;
        buffering = false;
        desiredPlaying = false;
        handlers.onEnded?.();
      } else if (channel === 'yt:eq-error') {
        if (active && eq.enabled && msg.vid === currentVid && msg.seq === seq) handlers.onEqError?.();
      } else if (channel === 'yt:error') {
        if (msg.vid !== currentVid || msg.seq !== seq) return;
        handlers.onError?.(msg.reason || 'Ошибка воспроизведения YouTube');
      }
    });
  }

  function getCurrentTime() {
    if (!active) return 0;
    if (paused || buffering || !lastStateAt) return baseTime;
    const dt = Math.min(0.6, Math.max(0, (performance.now() - lastStateAt) / 1000));
    const est = baseTime + dt;
    return duration > 0 ? Math.min(duration, est) : est;
  }

  // Fallback organic spectrum if EME/MSE hasn't attached WebAudio yet while audio is playing
  function synthesizeFallbackSpectrum() {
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
    if(active && desiredPlaying && performance.now()-lastProgressAt>=10000){
      lastProgressAt=performance.now();
      handlers.onError?.('YouTube не начал воспроизведение');
      return;
    }
    if (active && !paused && !buffering) handlers.onTimeUpdate?.();
  }, 180);

  return {
    get active() { return active; },
    get vid() { return currentVid; },
    get currentTime() { return getCurrentTime(); },
    get duration() { return duration; },
    get wantsPlayback() { return active && desiredPlaying; },
    get paused() { return !active || paused; },
    get buffering() { return active && buffering; },

    warm(vid) {
      if (!webview || !vid || domReady || warming) return;
      warming = true;
      active = false;
      try { webview.setAudioMuted(true); } catch {}
      webview.src = `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}&themeRefresh=1`;
    },

    load(vid, { startAt = 0, autoplay = true } = {}) {
      if (!webview || !vid) return;
      active = true;
      try { webview.setAudioMuted(false); } catch {}
      currentVid = vid;
      seq++;
      baseTime = startAt || 0;
      lastStateAt = performance.now();
      lastProgressAt=lastStateAt;
      adPlaying=false;
      seekGuardUntil=0;
      duration = 0;
      paused = !autoplay;
      buffering = true;
      desiredPlaying = !!autoplay;
      startOffset = startAt || 0;
      handlers.onWaiting?.();

      let curUrl = '';
      if (domReady) {
        try { curUrl = webview.getURL() || ''; } catch {}
      }
      const onYtWatch = /^https:\/\/www\.youtube\.com\/watch/i.test(curUrl);

      if (domReady && onYtWatch) {
        send('yt:volume', { volume, muted });
        send('yt:eq', eq);
        send('yt:load', { vid, seq, startAt: startOffset, autoplay: desiredPlaying });
        startOffset = 0;
      } else {
        const wasReady = domReady;
        domReady = false;
        const url = `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}&themeRefresh=1`;
        if (wasReady) {
          const request=seq;
          try {
            Promise.resolve(webview.loadURL(url)).catch(e=>{
              if(active && request===seq && e.errno!==-3 && !/ERR_ABORTED/.test(e.code+' '+e.message))
                handlers.onError?.('Ошибка загрузки YouTube');
            });
            return;
          } catch {}
        }
        webview.src = url;
      }
    },

    play() {
      if (!active) return;
      desiredPlaying = true;
      lastProgressAt=performance.now();
      buffering = true;
      lastStateAt = performance.now();
      send('yt:play');
      handlers.onWaiting?.();
    },

    pause() {
      if (!active) return;
      desiredPlaying = false;
      baseTime = getCurrentTime();
      lastStateAt = performance.now();
      paused = true;
      buffering = false;
      send('yt:pause');
      handlers.onPause?.();
    },

    stop() {
      try { webview?.setAudioMuted(true); } catch {}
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
      send('yt:stop');
    },

    seek(sec) {
      if (!active) return;
      const target = Math.max(0, duration > 0 ? Math.min(duration, sec) : sec);
      baseTime = target;
      lastStateAt = performance.now();
      seekGuardUntil = lastStateAt + 550;
      lastProgressAt=lastStateAt;
      send('yt:seek', target);
      handlers.onTimeUpdate?.();
    },

    setVolume(vol, isMuted) {
      if (typeof vol === 'number') volume = Math.max(0, Math.min(1, vol));
      if (typeof isMuted === 'boolean') muted = isMuted;
      send('yt:volume', { volume, muted });
    },

    setRate(nextRate) {
      const r = Math.max(0.25, Math.min(4, Number(nextRate) || 1));
      rate = r;
      send('yt:rate', { rate: r });
    },

    setEq(nextEq) {
      if (!nextEq) return;
      eq = {
        enabled: !!nextEq.enabled,
        gains: globalThis.BlissWindowsEQ.normalize(nextEq).gains
      };
      send('yt:eq', eq);
    },

    getFreq() {
      if (!active || paused || buffering) {
        level *= 0.9;
        for (let i = 0; i < freqData.length; i++) freqData[i] = Math.floor(freqData[i] * 0.88);
        return { data: freqData, level };
      }
      if (performance.now() - lastRealSpectrumAt > 260) {
        synthesizeFallbackSpectrum();
      }
      return { data: freqData, level };
    },

    getWave() {
      if (!active || paused || buffering) {
        return waveData;
      }
      return waveData;
    }
  };
}
