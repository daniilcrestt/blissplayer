'use strict';

// Loaded in the Bliss renderer and in YouTube's isolated preload world.
(() => {
  const bands = Object.freeze([31,44,62,88,125,180,250,350,500,710,1000,2000,4000,8000,16000]);
  // Additional filters at zero preserve the response of legacy presets.
  function expand(gains){
    if(!Array.isArray(gains)) return [];
    if(gains.length!==10) return gains;
    return gains.flatMap((g,i)=>i<5?[g,0]:[g]);
  }
  function normalize(profile, presets = []) {
    const preset = presets.find(p => p.id === profile?.preset);
    const values=expand(profile?.gains);
    const gains = bands.map((_, i) => {
      const value = values?.[i];
      const n = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
      return Number.isFinite(n) ? Math.max(-12, Math.min(12,n)) : (preset?.gains[i] ?? 0);
    });
    const matched = preset && preset.gains.every((value,i) => value === gains[i]);
    return { enabled: profile?.enabled === true, gains,
      preset: matched ? preset.id : gains.some(Boolean) ? 'custom' : 'flat' };
  }

  function build(context, profile) {
    const input = context.createGain();
    const dry = context.createGain();
    const wet = context.createGain();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.8;
    const filters = bands.map((freq,i) => {
      if (freq >= context.sampleRate / 2) return null;
      const f = context.createBiquadFilter();
      f.type = i === 0 ? 'lowshelf' : i === bands.length-1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.4;
      return f;
    });
    let last = input;
    for (const f of filters) {
      if (f) { last.connect(f); last=f; }
    }
    last.connect(wet);
    input.connect(dry);
    wet.connect(analyser);
    dry.connect(analyser);
    analyser.connect(context.destination);

    function apply(eq, immediate=false) {
      const {enabled,gains} = normalize(eq);
      const now = context.currentTime;
      function set(param,value) {
        if (immediate) { param.value=value; return; }
        param.cancelAndHoldAtTime(now);
        param.linearRampToValueAtTime(value,now+0.012);
      }
      filters.forEach((f,i)=>{ if (f) set(f.gain,gains[i]); });
      set(dry.gain,enabled ? 0 : 1);
      set(wet.gain,enabled ? 1 : 0);
    }
    apply(profile,true);
    return {input,analyser,apply,filters};
  }

  function create({onError, isPlaying, devices=globalThis.navigator?.mediaDevices,
    newContext=()=>new AudioContext()} = {}) {
    let context, graph, active, resuming, profile=normalize();
    const sources=new WeakMap();
    function report(err) {
      if (onError) onError(err);
      else console.warn('Bliss EQ',err);
    }
    function resume() {
      if (!context || context.state==='running' || resuming) return;
      if (context.state==='closed') return report(Error('AudioContext closed'));
      resuming=context.resume().catch(report).finally(()=>{resuming=null;});
    }
    function recover() {
      if (!graph || !active || !isPlaying?.()) return;
      // Keep the default Windows endpoint. Never pin an enumerated device ID.
      resume();
      graph.apply(profile);
    }
    function attach(media) {
      try {
        if (!graph) {
          const ctx=newContext();
          try { graph=build(ctx,profile); }
          catch (e) { ctx.close().catch(()=>{}); throw e; }
          context=ctx;
          context.addEventListener('statechange',()=>{
            if (context.state==='suspended' || context.state==='interrupted') recover();
          });
          context.addEventListener('sinkchange',recover);
          context.addEventListener('error',report);
          devices?.addEventListener('devicechange',recover);
          globalThis.addEventListener?.('pageshow',recover);
          globalThis.addEventListener?.('focus',recover);
        }
        if (active!==media) {
          let source=sources.get(media);
          if (!source) {
            source=context.createMediaElementSource(media);
            sources.set(media,source);
          }
          source.connect(graph.input);
          if (active) sources.get(active).disconnect();
          active=media;
        }
        resume();
        return graph.analyser;
      } catch (err) {
        report(err);
        return null;
      }
    }
    function set(eq) {
      const next=normalize(eq);
      if (profile.enabled!==next.enabled || next.gains.some((v,i)=>v!==profile.gains[i])) {
        profile=next;
        graph?.apply(profile);
      }
      if (isPlaying?.()) resume();
    }
    const levels=new WeakMap();
    function level(media,value,seconds=0) {
      if(!context || !graph) return;
      let node=levels.get(media);
      if(!node){
        const source=sources.get(media);
        if(!source) return;
        node=context.createGain();
        source.disconnect();
        source.connect(node);
        node.connect(graph.input);
        levels.set(media,node);
      }
      const t=context.currentTime;
      node.gain.cancelAndHoldAtTime(t);
      node.gain.linearRampToValueAtTime(value,t+Math.max(.005,seconds));
    }
    return {attach,set,resume,recover,level};
  }
  const api = Object.freeze({normalize, build, create, bands, expand});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.BlissWindowsEQ = api;
})();
