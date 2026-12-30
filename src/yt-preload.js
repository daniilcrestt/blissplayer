'use strict';
const { ipcRenderer, webFrame } = require('electron');

const windowsEq = require('./windows-eq');

let activeVid = null;
let playerVid = '';
let lastVolume = '';
let loadSeq = 0;
let desiredPlaying = false;
let hostVolume = 0.8;
let hostRate = 1;
let hostMuted = false;
let eqState = windowsEq.normalize({});
let endedSentForSeq = -1;
let readySentForSeq = -1;
let pendingSeek = null;

// WebAudio graph attached to YouTube's <video>
let analyser = null;
let freqBuf = null;
let waveBuf = null;
let smoothLevel = 0;

function getVideo() {
  return document.querySelector('video.html5-main-video') || document.querySelector('video');
}

function isAdShowing() {
  if (document.querySelector('#movie_player.ad-showing')) return true;
  const overlay=document.querySelector('.ytp-ad-player-overlay, .ytp-ad-player-overlay-layout');
  return !!overlay?.checkVisibility({visibilityProperty:true,opacityProperty:true});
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

let failureSeq = -1;
let retryAfter = 0;
function reportEqError(error) {
  retryAfter = performance.now() + 1000;
  if (!activeVid || !eqState.enabled || failureSeq === loadSeq) return;
  failureSeq = loadSeq;
  console.warn('YouTube EQ', error);
  ipcRenderer.sendToHost('yt:eq-error', { vid: activeVid, seq: loadSeq });
}
const graph = windowsEq.create({isPlaying: () => desiredPlaying, onError: reportEqError});

function ensureAudioHook(video) {
  if (!video || video.readyState < 2 || performance.now() < retryAfter) return;
  if (/^https?:/.test(video.currentSrc) && !video.crossOrigin &&
      new URL(video.currentSrc).origin !== location.origin) {
    reportEqError(Error('Cross-origin media'));
    return;
  }
  const next = graph.attach(video);
  if (next && next !== analyser) {
    analyser = next;
    freqBuf = new Uint8Array(next.frequencyBinCount);
    waveBuf = new Uint8Array(next.fftSize);
  }
}

function applyVolumeToVideo(video) {
  if (!video) return;
  if (isAdShowing()) {
    video.muted = true;
    return;
  }
  video.loop = false;
  const effMuted = hostMuted || hostVolume <= 0 || !activeVid || playerVid!==activeVid;
  if (video.muted !== effMuted) video.muted = effMuted;
  const vol = Math.max(0, Math.min(1, hostVolume));
  if (Math.abs(video.volume - vol) > 0.005) video.volume = vol;
  const key=[loadSeq,effMuted,vol].join('/');
  if(lastVolume===key) return;
  lastVolume=key;
  runInPage(`(() => {
    const p = document.getElementById('movie_player');
    if (!p) return;
    try {
      if (${effMuted ? 'true' : 'false'}) p.mute && p.mute();
      else { p.unMute && p.unMute(); p.setVolume && p.setVolume(${Math.round(vol * 100)}); }
    } catch {}
  })()`);
}

function applyRateToVideo(video) {
  if (!video) return;
  try { if (Math.abs(video.playbackRate - hostRate) > 0.001) video.playbackRate = hostRate; } catch {}
  runInPage(`(() => { const p = document.getElementById('movie_player'); try { p && p.setPlaybackRate && p.setPlaybackRate(${hostRate}); } catch {} })()`);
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
    if (playerVid!==activeVid) checkPlayerHealth();
    applyVolumeToVideo(video);
    applyRateToVideo(video);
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
    applyRateToVideo(video);
    tuneYoutubePlayer();
    if (pendingSeek !== null && !isAdShowing() && isFinite(video.duration) && video.duration > 0) {
      video.currentTime = Math.max(0, Math.min(video.duration, pendingSeek));
      pendingSeek = null;
    }
    sendState();
  });

  video.addEventListener('ended', () => {
    if (!activeVid || isAdShowing()) return;
    if (playerVid!==activeVid || video!==getVideo()) return;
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
  const wrongPage = playerVid!==activeVid;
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
  const seq=loadSeq;
  tryDismissPromptsAndAds();
  const v = getVideo();
  if (v) bindVideoEvents(v);
  if (isAdShowing()) {
    applyVolumeToVideo(v);
    sendState();
    return;
  }
  // The watch URL can still identify the previous track after loadVideoById.
  const id=await runInPage("document.getElementById('movie_player')?.getVideoData?.()?.video_id");
  if (seq!==loadSeq || !activeVid || v!==getVideo()) return;
  playerVid=id || currentUrlVid();
  applyVolumeToVideo(v);
  if (playerVid!==activeVid) {sendState();return;}

  // Check if video is paused when we asked it to play (e.g. initial load ready)
  if (v && desiredPlaying && v.paused && !v.ended && v.readyState >= 2 && endedSentForSeq !== loadSeq) {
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
    if (seq===loadSeq && activeVid && v===getVideo() && st===0 && endedSentForSeq!==seq) {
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
  if (typeof vid!=='string'||!/^[\w-]{11}$/.test(vid)||!Number.isSafeInteger(seq)||!Number.isFinite(startAt)) return;
  activeVid = vid;
  playerVid = '';
  lastVolume = '';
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
      const pageId = new URL(location.href).searchParams.get('v');
      if ((curId || pageId) !== ${JSON.stringify(vid)}) {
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

  if (seq!==loadSeq || activeVid!==vid) return;
  if (loadedViaSpa) {
    pendingSeek = null;
    const v = getVideo();
    if (v) {
      bindVideoEvents(v);
      applyVolumeToVideo(v);
    }
    await checkPlayerHealth();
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
  graph.resume();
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

ipcRenderer.on('yt:rate', (e, { rate }) => {
  if (typeof rate === 'number') hostRate = Math.max(0.25, Math.min(4, rate));
  const v = getVideo();
  if (v) applyRateToVideo(v);
});

ipcRenderer.on('yt:eq', (e, eq) => {
  if (!eq) return;
  eqState = windowsEq.normalize(eq);
  if (!eqState.enabled) failureSeq = -1;
  graph.set(eqState);
  if (activeVid) ensureAudioHook(getVideo());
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
