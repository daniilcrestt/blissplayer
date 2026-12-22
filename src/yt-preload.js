'use strict';
const { ipcRenderer, webFrame } = require('electron');

const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

let activeVid = null;
let loadSeq = 0;
let desiredPlaying = false;
let hostVolume = 0.8;
let hostMuted = false;
let eqState = { enabled: false, gains: Array(10).fill(0) };
let endedSentForSeq = -1;
let readySentForSeq = -1;
let pendingSeek = null;

// WebAudio graph attached to YouTube's <video>
let audioCtx = null;
let hookedVideos = new WeakSet();
let eqFilters = [];
let analyser = null;
let freqBuf = null;
let waveBuf = null;
let smoothLevel = 0;

function getVideo() {
  return document.querySelector('video.html5-main-video') || document.querySelector('video');
}

function isAdShowing() {
  return !!document.querySelector('.ad-showing, .ytp-ad-player-overlay, .ytp-ad-player-overlay-layout');
}

function currentUrlVid() {
  try {
    return new URL(location.href).searchParams.get('v') || '';
  } catch {
    return '';
  }
}

function runInPage(code) {
  try {
    return webFrame.executeJavaScript(code, true).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

function tuneYoutubePlayer() {
  runInPage(`(() => {
    const p = document.getElementById('movie_player');
    if (!p) return false;
    try { p.setAutonavState && p.setAutonavState(1); } catch {}
    try { p.setPlaybackQualityRange && p.setPlaybackQualityRange('tiny', 'small'); } catch {}
    try { p.setPlaybackQuality && p.setPlaybackQuality('tiny'); } catch {}
    const toggle = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
    if (toggle) try { toggle.click(); } catch {}
    return true;
  })()`);
}

function tryDismissPromptsAndAds() {
  // Consent buttons if ever shown
  const consentBtn = document.querySelector(
    'form[action*="consent"] button, button[aria-label*="Reject"], button[aria-label*="Accept"], tp-yt-paper-dialog ytd-button-renderer button'
  );
  if (consentBtn && location.hostname.includes('consent.')) {
    try { consentBtn.click(); } catch {}
  }
  // Skip ad button when available
  if (isAdShowing()) {
    const skip = document.querySelector(
      '.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-overlay-close-button'
    );
    if (skip) {
      try { skip.click(); } catch {}
    }
  }
}

function applyEqToFilters() {
  if (!eqFilters.length) return;
  eqFilters.forEach((f, i) => {
    const g = eqState.enabled ? (Number(eqState.gains?.[i]) || 0) : 0;
    f.gain.value = Math.max(-12, Math.min(12, g));
  });
}

function ensureAudioHook(video) {
  if (!video || hookedVideos.has(video)) {
    if (audioCtx && audioCtx.state === 'suspended' && desiredPlaying) {
      audioCtx.resume().catch(() => {});
    }
    return;
  }
  if (video.readyState < 2) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) {
      audioCtx = new AC();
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
      let prev = null;
      for (const f of eqFilters) {
        if (prev) prev.connect(f);
        prev = f;
      }
      prev.connect(analyser);
      analyser.connect(audioCtx.destination);
      applyEqToFilters();
    }
    const src = audioCtx.createMediaElementSource(video);
    src.connect(eqFilters[0]);
    hookedVideos.add(video);
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  } catch {
    // Ignore if already attached or temporarily unavailable
  }
}

function applyVolumeToVideo(video) {
  if (!video) return;
  if (isAdShowing()) {
    video.muted = true;
    return;
  }
  video.loop = false;
  const effMuted = hostMuted || hostVolume <= 0 || !activeVid;
  if (video.muted !== effMuted) video.muted = effMuted;
  const vol = Math.max(0, Math.min(1, hostVolume));
  if (Math.abs(video.volume - vol) > 0.005) video.volume = vol;
  runInPage(`(() => {
    const p = document.getElementById('movie_player');
    if (!p) return;
    try {
      if (${effMuted ? 'true' : 'false'}) p.mute && p.mute();
      else { p.unMute && p.unMute(); p.setVolume && p.setVolume(${Math.round(vol * 100)}); }
    } catch {}
  })()`);
}

function bindVideoEvents(video) {
  if (!video || video.__blissBound) return;
  video.__blissBound = true;

  video.addEventListener('playing', () => {
    if (!activeVid) {
      video.pause();
      return;
    }
    if (!desiredPlaying && !isAdShowing()) {
      video.pause();
      return;
    }
    tuneYoutubePlayer();
    applyVolumeToVideo(video);
    ensureAudioHook(video);
    if (pendingSeek !== null && !isAdShowing() && isFinite(video.duration) && video.duration > 0) {
      video.currentTime = Math.max(0, Math.min(video.duration, pendingSeek));
      pendingSeek = null;
    }
    if (!isAdShowing()) {
      readySentForSeq = loadSeq;
      sendState();
    }
  });

  video.addEventListener('play', () => {
    if (!activeVid) {
      video.pause();
      return;
    }
    if (!desiredPlaying && !isAdShowing()) {
      video.pause();
      return;
    }
    applyVolumeToVideo(video);
    sendState();
  });

  video.addEventListener('pause', () => {
    sendState();
  });

  video.addEventListener('waiting', () => {
    sendState();
  });

  video.addEventListener('loadedmetadata', () => {
    applyVolumeToVideo(video);
    tuneYoutubePlayer();
    if (pendingSeek !== null && !isAdShowing() && isFinite(video.duration) && video.duration > 0) {
      video.currentTime = Math.max(0, Math.min(video.duration, pendingSeek));
      pendingSeek = null;
    }
    sendState();
  });

  video.addEventListener('ended', () => {
    if (!activeVid || isAdShowing()) return;
    const uVid = currentUrlVid();
    if (uVid && uVid !== activeVid) return;
    if (endedSentForSeq === loadSeq) return;
    endedSentForSeq = loadSeq;
    desiredPlaying = false;
    try { video.pause(); } catch {}
    runInPage(`(() => { const p = document.getElementById('movie_player'); try { p && p.pauseVideo && p.pauseVideo(); } catch {} })()`);
    ipcRenderer.sendToHost('yt:ended', { vid: activeVid, seq: loadSeq });
  });
}

function sendState() {
  if (!activeVid) return;
  const v = getVideo();
  const ad = isAdShowing();
  const uVid = currentUrlVid();
  const wrongPage = Boolean(uVid && uVid !== activeVid);
  if (!v || ad || wrongPage) {
    ipcRenderer.sendToHost('yt:state', {
      vid: activeVid,
      seq: loadSeq,
      cur: 0,
      dur: 0,
      paused: !desiredPlaying,
      buffering: desiredPlaying,
      ad
    });
    return;
  }
  const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
  const cur = isFinite(v.currentTime) && v.currentTime >= 0 ? v.currentTime : 0;
  const buffering = desiredPlaying && (v.readyState < 3 || (v.paused && readySentForSeq !== loadSeq));
  ipcRenderer.sendToHost('yt:state', {
    vid: activeVid,
    seq: loadSeq,
    cur,
    dur,
    paused: v.paused,
    buffering,
    ad: false
  });
}

let errorTicks = 0;
async function checkPlayerHealth() {
  if (!activeVid) return;
  tryDismissPromptsAndAds();
  const v = getVideo();
  if (v) {
    bindVideoEvents(v);
    applyVolumeToVideo(v);
  }

  // Guard against YouTube autonav wandering to another video
  const uVid = currentUrlVid();
  if (uVid && uVid !== activeVid) {
    if (v) try { v.pause(); } catch {}
    await runInPage(`(() => {
      const p = document.getElementById('movie_player');
      if (p && typeof p.loadVideoById === 'function') { p.loadVideoById(${JSON.stringify(activeVid)}); return true; }
      return false;
    })()`);
    return;
  }

  if (isAdShowing()) return;

  // Check if video is paused when we asked it to play (e.g. initial load ready)
  if (v && desiredPlaying && v.paused && v.readyState >= 2 && endedSentForSeq !== loadSeq) {
    v.play().catch(() => {
      runInPage(`(() => { const p = document.getElementById('movie_player'); try { p && p.playVideo && p.playVideo(); } catch {} })()`);
    });
  }
  if (v && !desiredPlaying && !v.paused) {
    v.pause();
  }

  // Detect unplayable / error screen on YouTube
  const hasErrDom = !!document.querySelector('yt-playability-error-supported-renderers #reason, .ytp-error-content-wrap-reason');
  if (hasErrDom && (!v || v.readyState === 0)) {
    errorTicks++;
    if (errorTicks === 5) {
      const reason = document.querySelector('yt-playability-error-supported-renderers #reason, .ytp-error-content-wrap-reason')?.textContent?.trim() || 'Видео недоступно';
      ipcRenderer.sendToHost('yt:error', { vid: activeVid, seq: loadSeq, reason });
    }
  } else {
    errorTicks = 0;
  }

  // Backup ended check via #movie_player state === 0
  if (v && durReachedEnd(v) && endedSentForSeq !== loadSeq) {
    const st = await runInPage(`(() => { const p = document.getElementById('movie_player'); return p && p.getPlayerState ? p.getPlayerState() : -9; })()`);
    if (st === 0) {
      endedSentForSeq = loadSeq;
      desiredPlaying = false;
      try { v.pause(); } catch {}
      ipcRenderer.sendToHost('yt:ended', { vid: activeVid, seq: loadSeq });
    }
  }

  sendState();
}

function durReachedEnd(v) {
  return isFinite(v.duration) && v.duration > 3 && v.currentTime >= v.duration - 0.6;
}

// Spectrum & waveform loop (~30fps when playing)
setInterval(() => {
  if (!activeVid || !desiredPlaying) return;
  const v = getVideo();
  if (!v || v.paused || isAdShowing()) return;
  ensureAudioHook(v);
  if (!analyser || !freqBuf || !waveBuf) return;
  analyser.getByteFrequencyData(freqBuf);
  analyser.getByteTimeDomainData(waveBuf);
  let bass = 0, mid = 0;
  for (let i = 1; i <= 14; i++) bass += freqBuf[i];
  for (let i = 15; i <= 50; i++) mid += freqBuf[i];
  const raw = Math.min(1, ((bass / 14) * 0.72 + (mid / 36) * 0.28) / 210);
  smoothLevel += (raw - smoothLevel) * 0.28;
  ipcRenderer.sendToHost('yt:spectrum', {
    freq: Array.from(freqBuf.subarray(0, 180)),
    wave: Array.from(waveBuf.subarray(0, 256)),
    level: smoothLevel
  });
}, 34);

setInterval(checkPlayerHealth, 350);

/* ----------------------------------------------------------- IPC commands */
ipcRenderer.on('yt:load', async (e, { vid, seq, startAt = 0, autoplay = true }) => {
  activeVid = vid;
  loadSeq = seq;
  endedSentForSeq = -1;
  readySentForSeq = -1;
  errorTicks = 0;
  desiredPlaying = !!autoplay;
  pendingSeek = startAt > 0 ? startAt : null;

  const loadedViaSpa = await runInPage(`(() => {
    const p = document.getElementById('movie_player');
    if (p && typeof p.loadVideoById === 'function') {
      try { p.setAutonavState && p.setAutonavState(1); } catch {}
      const curId = (p.getVideoData && p.getVideoData() && p.getVideoData().video_id) || '';
      if (curId !== ${JSON.stringify(vid)}) {
        p.loadVideoById(${JSON.stringify(vid)}, ${Number(startAt) || 0});
      } else {
        if (${Number(startAt) > 0.5 ? 'true' : 'false'}) { try { p.seekTo && p.seekTo(${Number(startAt) || 0}, true); } catch {} }
        if (${autoplay ? 'true' : 'false'}) { try { p.playVideo && p.playVideo(); } catch {} }
      }
      try { p.setPlaybackQualityRange && p.setPlaybackQualityRange('tiny', 'small'); } catch {}
      if (!${autoplay ? 'true' : 'false'}) { try { p.pauseVideo && p.pauseVideo(); } catch {} }
      return true;
    }
    return false;
  })()`);

  if (loadedViaSpa) {
    pendingSeek = null;
    const v = getVideo();
    if (v) {
      bindVideoEvents(v);
      applyVolumeToVideo(v);
    }
    sendState();
    return;
  }

  // Fallback: ask host to navigate or navigate directly
  const target = `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`;
  if (currentUrlVid() !== vid) {
    location.replace(target);
  } else {
    const v = getVideo();
    if (v) {
      bindVideoEvents(v);
      applyVolumeToVideo(v);
      if (startAt > 0) v.currentTime = startAt;
      if (autoplay) v.play().catch(() => {});
    }
  }
});

ipcRenderer.on('yt:play', () => {
  if (!activeVid) return;
  desiredPlaying = true;
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  const v = getVideo();
  if (v) {
    applyVolumeToVideo(v);
    v.play().catch(() => {});
  }
  runInPage(`(() => { const p = document.getElementById('movie_player'); try { p && p.playVideo && p.playVideo(); } catch {} })()`);
  sendState();
});

ipcRenderer.on('yt:pause', () => {
  desiredPlaying = false;
  const v = getVideo();
  if (v) try { v.pause(); } catch {}
  runInPage(`(() => { const p = document.getElementById('movie_player'); try { p && p.pauseVideo && p.pauseVideo(); } catch {} })()`);
  sendState();
});

ipcRenderer.on('yt:seek', (e, sec) => {
  if (!activeVid) return;
  const target = Math.max(0, Number(sec) || 0);
  const v = getVideo();
  if (v && !isAdShowing() && isFinite(v.duration) && v.duration > 0) {
    v.currentTime = Math.min(v.duration, target);
    pendingSeek = null;
  } else {
    pendingSeek = target;
  }
  runInPage(`(() => {
    const p = document.getElementById('movie_player');
    if (p && p.seekTo && !document.querySelector('.ad-showing')) p.seekTo(${target}, true);
  })()`);
  sendState();
});

ipcRenderer.on('yt:volume', (e, { volume, muted }) => {
  if (typeof volume === 'number') hostVolume = Math.max(0, Math.min(1, volume));
  if (typeof muted === 'boolean') hostMuted = muted;
  const v = getVideo();
  if (v) applyVolumeToVideo(v);
});

ipcRenderer.on('yt:eq', (e, eq) => {
  if (!eq) return;
  eqState = {
    enabled: !!eq.enabled,
    gains: Array.isArray(eq.gains) ? eq.gains.slice(0, 10) : Array(10).fill(0)
  };
  applyEqToFilters();
});

ipcRenderer.on('yt:stop', () => {
  activeVid = null;
  desiredPlaying = false;
  pendingSeek = null;
  const v = getVideo();
  if (v) {
    try { v.pause(); } catch {}
    v.muted = true;
  }
  runInPage(`(() => {
    const p = document.getElementById('movie_player');
    try { p && p.pauseVideo && p.pauseVideo(); } catch {}
  })()`);
});
