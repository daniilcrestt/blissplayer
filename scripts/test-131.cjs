'use strict';
const assert=require('node:assert/strict');
const {createSync,snapshot}=require('../src/library-sync');
const defaults={likes:[],history:[],playlists:[],settings:{}};
const track={id:'sc:123',title:'Demo',source:'sc'};
async function library(){
  const store=structuredClone(defaults);
  let remote={version:0},delay,finish;
  const request=async(input,signal)=>{
    if(delay) await new Promise(resolve=>{finish=()=>{assert(signal.aborted);resolve();};});
    if(input.action==='libraryWrite') remote={data:input.data,version:remote.version+1};
    return remote;
  };
  const sync=createSync(store,request,()=>{});
  function select(id){
    sync.select(id,defaults);
    store.discord=id==='guest'?null:{user:{id}};
  }
  store.likes.push({id:'local:test',source:'local',path:'private'});
  select('111111111111111111');
  assert.equal(store.likes.length,0);
  store.likes.push(track);
  store.history.push(track);
  store.playlists.push({id:'pl_123',name:'p',tracks:[track]});
  store.settings.roomServerUrl='private';
  store.settings.theme='light';
  assert(!JSON.stringify(snapshot(store)).includes('private'));
  await sync.sync();
  assert.equal(remote.version,0);
  await sync.sync('upload');
  assert.equal(remote.version,1);
  const second=structuredClone(defaults);
  second.discord=store.discord;
  const peer=createSync(second,request,()=>{});
  await peer.sync('download');
  assert.deepEqual(snapshot(second),snapshot(store));
  second.likes=[];
  await peer.sync();
  await sync.sync();
  assert.equal(store.likes.length,0);
  second.history=[];
  store.settings.theme='dark';
  await peer.sync();
  assert.match(await sync.sync(),/Конфликт/);
  assert(!sync.enabled());
  delay=true;
  const pending=sync.sync('download');
  select('222222222222222222');
  finish();
  await assert.rejects(pending);
  assert.equal(store.history.length,0);
  select('guest');
  assert.equal(store.likes[0].path,'private');
  select('111111111111111111');
  assert.equal(store.settings.theme,'dark');
}
async function dj(){
  const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../renderer/app.js'),'utf8');
  const calls=[];
  const graph={attach:()=>true,set(){},level:(el,v,t)=>calls.push([v,t])};
  const noop=()=>{};
  const ctx={state:{backend:'audio',queue:[{id:'a'},{id:'b'}],index:0,sleep:{},loadToken:1,
      currentTracksMap:new Map(),store:{settings:{djFade:6,djTempo:true,djLevel:true}}},
    audio:{duration:120,currentTime:115,volume:.5,playbackRate:1,paused:false},
    spareAudio:{duration:90,readyState:4,play:async()=>{},pause:noop,removeAttribute:noop,load:noop},
    desktopGraph:graph, spareGraph:graph,tags:{bpm:125},mix:null,preparing:null,
    bliss:{cache:{lookup:async()=>({src:'fixture'})},djTags:async()=>({bpm:100,db:-6})}};
  for(const k of ['ensureAudioGraph','updatePlayerChrome','highlightCurrentRows','fetchLyricsFor','updateMediaSession','notifyPresence','pushHistory','captureSessionSoon','prefetchNext']) ctx[k]=noop;
  require('node:vm').runInNewContext(source.slice(source.indexOf('function levelFor('),source.indexOf('async function togglePlay(')),ctx);
  ctx.state.repeat='one';
  await ctx.prepareMix();assert(!ctx.mix);
  ctx.state.repeat='off';
  ctx.state.store.settings.djFade=-1;
  ctx.audio.currentTime=116;
  await ctx.prepareMix();
  assert(!ctx.mix);
  ctx.audio.currentTime=116.3;
  await ctx.prepareMix();
  assert(ctx.mix);
  ctx.stopMix();
  calls.length=0;
  ctx.state.store.settings.djFade=6;
  ctx.audio.currentTime=115;
  Object.assign(ctx.state.store.settings,{eqDevice:'phones',eqBySource:true,eqProfiles:{
    'phones/sc':{preset:'bass'},'phones/all':{preset:'flat'},'speakers/all':{preset:'rock'}
  }});
  assert.equal(ctx.profileFor({source:'sc'}).preset,'flat');
  assert.equal(ctx.profileFor({source:'yt'}).preset,'flat');
  assert.equal(ctx.profileFor({source:'local'}).preset,'flat');
  ctx.state.store.settings.eqDevice='speakers';
  assert.equal(ctx.profileFor({source:'sc'}).preset,'rock');
  delete ctx.state.store.settings.eqDevice;
  await ctx.prepareMix();
  assert.equal(ctx.spareAudio.playbackRate,1.08);
  assert.deepEqual(calls[1],[0,5]);
  assert(Math.abs(calls[2][0]-.501)<.002);
  assert(ctx.finishMix());
  assert.equal(ctx.state.current.id,'b');
  assert.equal(ctx.audio.playbackRate,1);
  assert(!ctx.finishMix());
}
Promise.all([library(),dj()]).then(()=>console.log('Cloud isolation, conflict, cancellation and DJ transitions OK')).catch(e=>{console.error(e);process.exitCode=1});
