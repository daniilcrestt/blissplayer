'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { audioFiles } = require('../src/audio-cache');
const src = fs.readFileSync(path.join(__dirname, '../renderer/app.js'),'utf8').replaceAll('\r\n','\n');

// Exercise the actual controller functions with deterministic media and IPC adapters.
function controller(name) {
  const start = src.search(new RegExp('^(async )?function '+name+'\\(','m'));
  assert(start >= 0, name);
  return src.slice(start,src.indexOf('\n}',start)+2);
}
const noop=()=>{};
const state={store:{settings:{autoWave:true,sources:{}},localFiles:[],history:[]},sleep:{},loadToken:1};
const body={};
const ctx=vm.createContext({
  state,toast:noop,renderPanel:noop,syncControlStates:noop,publishRoomState:noop,
  document:{body:{classList:{toggle:noop}}}, shuffleArr:a=>a.reverse(),
  loadAndPlay(t){state.current=t;}, clearTimeout, bliss:{}, $:()=>body,
  searchBodyHtml:()=>state.searchResults.map(t=>t.id).join(','),
  audio:{play(){throw Error('unexpected audio playback')},load:noop}
});
vm.runInContext('let searchGeneration=0,searchDebounce;\n'+[
  'stripTrack','playQueue','playNext','extendWave','toggleShuffle','addToQueue',
  'removeQueueItem','searchSources','runSearch','cancelSearch','loadAudioSource'
].map(controller).join('\n'),ctx);

async function run() {
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bliss-audio-'));
  try {
    fs.mkdirSync(path.join(dir,'Cache_Data'));
    for(const name of ['yt_a-b_c.webm','sc_19.mp3','sc_70.mp3.part','yt_test.m4a.ytdl','other.mp3'])
      fs.writeFileSync(path.join(dir,name),'sample');
    assert.deepEqual(audioFiles(dir).sort(),['sc_19.mp3','yt_a-b_c.webm']);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
  const list=['a','b','c'].map(id=>({id,source:'sc',title:id}));
  await ctx.playQueue(list,0);
  ctx.addToQueue([{id:'x'},{id:'y'}],true);
  for(const queue of [state.queue,state.origQueue]) assert.equal(queue.map(t=>t.id).join(','),'a,x,y,b,c');
  await ctx.playQueue(list,0);
  ctx.removeQueueItem(1);
  ctx.addToQueue(list[1],true);
  ctx.toggleShuffle();
  ctx.removeQueueItem(1);
  ctx.toggleShuffle();
  assert.equal(state.queue.map(t=>t.id).join(','),'a,b');
  state.repeat='all';
  state.index=1;
  state.current=state.queue[1];
  await ctx.playNext(true);
  assert.equal(state.current.id,'a');
  ctx.bliss.related=async()=>[list[2]];
  assert(await ctx.extendWave(state.current));
  ctx.toggleShuffle();ctx.toggleShuffle();
  assert.equal(state.queue.map(t=>t.id).join(','),'a,b,c');
  await ctx.loadAudioSource('test',{pos:43,playing:false});
  assert.equal(ctx.audio.currentTime,43);
  let release;
  ctx.bliss.search=(_,src)=>src==='sc'?Promise.resolve([list[1]]):new Promise(resolve=>{release=resolve});
  Object.assign(state,{route:'search',searchResults:[],searchSource:'all',searchQuery:'old'});
  const pending=ctx.runSearch();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(state.searchResults[0].id,'b');
  ctx.cancelSearch();
  state.searchResults=[];
  state.searchQuery='';
  release(list);
  await pending;
  assert(!state.searchLoading && !state.searchResults.length);
  state.store.localFiles=list;
  state.searchQuery='B';
  state.searchSource='local';
  await ctx.runSearch();
  assert.equal(body.innerHTML,'b');
  const starts=[], deferred=new Map();
  const playback={
    state:{loadToken:0,store:{settings:{}},currentTracksMap:new Map()},
    document:{body:{classList:{add:noop,remove:noop}}},
    audio:{pause:noop,hasAttribute:()=>false,play(){starts.push(this.src)}},
    ytEngine:{stop:noop},isCached:()=>false,desktopGraph:null,
    bliss:{resolve:t=>new Promise(resolve=>deferred.set(t.id,resolve))}
  };
  for(const name of ['stopMix','updatePlayerChrome','highlightCurrentRows','fetchLyricsFor',
    'updateMediaSession','notifyPresence','captureSessionSoon','ensureAudioGraph','pushHistory',
    'updateDownloadStatusUI']) playback[name]=noop;
  vm.runInNewContext(controller('loadAudioSource')+'\n'+controller('loadAndPlay'),playback);
  const first=playback.loadAndPlay(list[0]),second=playback.loadAndPlay(list[1]);
  deferred.get('b')({src:'B'});
  await second;
  deferred.get('a')({src:'A'});
  await first;
  assert.deepEqual(starts,['B']);
  const main=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8');
  const stream={URL,crypto,access:{guard:noop},store:{downloads:[],settings:{}},
    isPremiumActive:()=>false,runYtdlp:async args=>{
      assert(args.includes('--get-url')&&!args.includes('-o'));
      return 'https://media.sndcdn.com/fixture';
    }};
  vm.runInNewContext(main.slice(main.indexOf('const streams=new Map()'),main.indexOf('/* ---',main.indexOf('async function resolveTrack'))),stream);
  assert.match((await stream.resolveTrack(list[0])).src,/^bliss:\/\/app\/stream\//);
  console.log('Queue, repeat, paused playback, cache and search OK');
}
run().catch(err=>{console.error(err);process.exitCode=1});
