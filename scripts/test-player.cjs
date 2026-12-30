'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { audioFiles } = require('../src/audio-cache');
const { coverResponse } = require('../src/cover');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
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
  state,toast:noop,renderPanel:noop,syncControlStates:noop,publishRoomState:noop,captureSessionSoon:noop,updateHeroWaveLabel:noop,
  document:{body:{classList:{toggle:noop,add:noop,remove:noop}}}, shuffleArr:a=>a.reverse(),
  loadAndPlay(t){state.loadToken++;state.current=t;}, clearTimeout, bliss:{}, $:()=>body,
  prefetchNext:noop,trendingHtml:()=>'',
  searchBodyHtml:()=>state.searchResults.map(t=>t.id).join(','),
  audio:{play(){throw Error('unexpected audio playback')},load:noop}
});
vm.runInContext('let searchGeneration=0,searchDebounce,pendingTrending;\n'+[
  'loadTrending','fetchTrending',
  'stripTrack','playQueue','playNext','startWave','extendWave','toggleShuffle','addToQueue',
  'removeQueueItem','moveUpNext','clearUpcoming','searchSources','runSearch','cancelSearch','loadAudioSource'
].map(controller).join('\n'),ctx);

async function testYoutube(main) {
  const calls=[];
  const context={
    URL, crypto, clearTimeout, setTimeout, process:{env:{}}, fs:{existsSync:()=>true},
    YTDLP:'yt-dlp', findNodeBinary:()=> 'node', access:{guard:noop},
    store:{settings:{},downloads:[]}, isPremiumActive:()=>false,
    app:{isPackaged:true},verified:async()=>true,
    spawn(_,args){
      calls.push(args);
      const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough()});
      setImmediate(()=>{
        child.stdout.end(args.includes('--get-url') ? 'https://video.googlevideo.com/fixture\n' :
          JSON.stringify({entries:[
            {id:'abcdefghijk',title:'First',thumbnails:[null,{url:'https://i.ytimg.com/sddefault.jpg'}]},
            {id:'01234567890',title:'Second',thumbnails:[]}, null
          ]}));
        child.emit('close',0);
      });
      return child;
    }
  };
  function section(start,end){
    const i=main.indexOf(start), j=main.indexOf(end,i);
    assert(i>=0 && j>i,start);
    return main.slice(i,j);
  }
  vm.runInNewContext([
    section('const YTDLP_SLOTS', 'const VERSION_RE'),
    section('function pickThumb(', '/* ---'),
    section('const searchCache=', 'async function related('),
    section('const streams=new Map()', '/* ---')
  ].join('\n'),context);
  const rows=await context.search('тест','yt',2);
  assert.equal(rows.length,2);
  assert.match(rows[0].cover,/sddefault/);
  assert.match(rows[1].cover,/01234567890\/hqdefault/);
  delete rows[0].url;
  assert.match((await context.resolveTrack(rows[0])).src,/^bliss:\/\/app\/stream\//);
  assert.equal(calls.length,2);
  for(const [index,args] of calls.entries()){
    const end=args.indexOf('--');
    assert(end>args.indexOf('utf-8') && args.includes('--encoding'));
    assert.equal(end,args.length-2);
    assert.equal(args.at(-1),index?'https://www.youtube.com/watch?v=abcdefghijk':'ytsearch2:тест');
  }
  ctx.bliss.search=async(_,src)=>src==='yt'?rows:[{id:'sc:1'},{id:'sc:2'}];
  const mixed=await ctx.searchSources('тест','all',noop);
  assert.equal(mixed.map(t=>t.id).join(','),'yt:abcdefghijk,sc:1,yt:01234567890,sc:2');
  ctx.bliss.search=async(_,src)=>{if(src==='sc') throw Error('offline');return rows;};
  assert.equal((await ctx.searchSources('тест','all',noop)).length,2);
}

async function testCover(){
  let requests=0;
  const load=async(_,options)=>{
    requests++;
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    return new Response('image',{headers:{'Content-Type':'image/jpeg'}});
  };
  for(const url of ['https://ytimg.com.invalid/test','https://user@i.ytimg.com/test','http://i.ytimg.com/test','https://localhost/test'])
    assert.equal((await coverResponse(url,null,load)).status,403);
  assert.equal(requests,0);
  const cdn='https://i1.sndcdn.com/test';
  assert.equal(await (await coverResponse(cdn,null,load)).text(),'image');
  assert.equal((await coverResponse(cdn,null,async()=>new Response('html'))).status,415);
  const large=()=>new Response(new Uint8Array(4194305),{headers:{'Content-Type':'image/png'}});
  assert.equal((await coverResponse(cdn,null,large)).status,413);
}

async function run() {
  const {matchingTracks,personalShelves}=await import('../renderer/library.mjs');
  ctx.matchingTracks=matchingTracks;
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bliss-audio-'));
  try {
    fs.mkdirSync(path.join(dir,'Cache_Data'));
    for(const name of ['yt_a-b_c.webm','sc_19.mp3','sc_70.mp3.part','yt_test.m4a.ytdl','other.mp3'])
      fs.writeFileSync(path.join(dir,name),'sample');
    assert.deepEqual(audioFiles(dir).sort(),['sc_19.mp3','yt_a-b_c.webm']);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
  const list=['a','b','c'].map(id=>({id,source:'sc',title:id}));
  const tracks=list.map((t,i)=>({...t,artist:i?'Artist':'Solo'}));
  const shelves=personalShelves({likes:[tracks[0]],history:tracks,localFiles:[]},new Set(['b']),1);
  assert.equal(shelves.favourites[0].name,'Solo');
  assert.deepEqual(shelves.picks[0].tracks.map(t=>t.id),['b','c','a']);
  assert.equal(shelves.picks.at(-1).tracks[0].id,'b');
  await ctx.playQueue(list);
  ctx.moveUpNext(2);
  assert.equal(state.queue[1].id,'c');
  assert.deepEqual(state.queue,state.origQueue);
  ctx.clearUpcoming();
  assert.equal(state.queue.length,1);
  assert.equal(state.origQueue.length,1);
  assert.equal(state.current.id,'a');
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
  state.store.localFiles=[{id:'local:1',artist:'Тёплый свет',title:'Ночь'}];
  state.searchQuery='НОЧЬ   теплый';
  await ctx.runSearch();
  assert.equal(body.innerHTML,'local:1');
  ctx.bliss.related=()=>new Promise(resolve=>{release=resolve;});
  const wave=ctx.startWave({...list[0],source:'sc'});
  assert.equal(state.current.id,'a');
  assert.equal(state.queue.length,1);
  await ctx.playQueue(list,1);
  release([list[2]]);
  await wave;
  assert.equal(state.current.id,'b');
  assert.equal(state.queue.length,3);
  assert(!state.wave && !state.waveLoading);
  ctx.bliss.related=async()=>[list[1],list[0],list[1],list[2]];
  Object.assign(state,{route:'home',trending:[]});
  state.store.likes=[];
  let requests=0;
  ctx.bliss.trending=()=>new Promise(resolve=>{requests++;release=resolve;});
  const home=ctx.loadTrending();
  const initialWave=ctx.startWave();
  assert.equal(requests,1);
  release([list[0]]);
  await Promise.all([home,initialWave]);
  for(const queue of [state.queue,state.origQueue]) assert.equal(queue.map(t=>t.id).join(','),'a,b,c');
  const starts=[], deferred=new Map();
  const playback={
    state:{loadToken:0,store:{settings:{}},currentTracksMap:new Map()},
    document:{body:{classList:{add:noop,remove:noop}}},
    audio:{pause:noop,hasAttribute:()=>false,play(){starts.push(this.src)}},
    ytEngine:{stop:noop},isCached:()=>false,desktopGraph:null,
    bliss:{resolve:t=>new Promise(resolve=>deferred.set(t.id,resolve))}
  };
  for(const name of ['updatePlayerChrome','highlightCurrentRows','fetchLyricsFor',
    'updateMediaSession','notifyPresence','captureSessionSoon','ensureAudioGraph','pushHistory',
    'updateDownloadStatusUI','prefetchNext']) playback[name]=noop;
  vm.runInNewContext(controller('loadAudioSource')+'\n'+controller('loadAndPlay'),playback);
  const first=playback.loadAndPlay(list[0]),second=playback.loadAndPlay(list[1]);
  deferred.get('b')({src:'B'});
  await second;
  deferred.get('a')({src:'A'});
  await first;
  assert.deepEqual(starts,['B']);
  const players=[];
  class FakeHls extends EventEmitter {
    static Events={ERROR:'error',DESTROYING:'destroy',MEDIA_ATTACHED:'attach'};
    static isSupported(){return true;}
    constructor(options){super();this.options=options;players.push(this);}
    attachMedia(){this.emit('attach');}
    loadSource(url){this.url=url;}
    destroy(){this.destroyed=true;this.emit('destroy');}
  }
  Object.assign(playback,{URL,Hls:FakeHls});
  vm.runInNewContext(controller('playSoundCloudHls').replace(/const \{default:Hls\}=await import[^;]+;/,''),playback);
  const paused=playback.loadAndPlay(list[0],{playing:false,pos:23});
  deferred.get('a')({src:'https://media.sndcdn.com/test.m3u8',hls:true});
  await paused;
  assert.equal(players[0].options.startPosition,23);
  assert.equal(players[0].url,'https://media.sndcdn.com/test.m3u8');
  assert.throws(()=>players[0].options.xhrSetup({},'https://other.example/segment'));
  assert.doesNotThrow(()=>players[0].options.xhrSetup({},'https://playback.media-streaming.soundcloud.cloud/segment'));
  assert.throws(()=>players[0].options.xhrSetup({},'https://playback.media-streaming.soundcloud.cloud.example.org/segment'));
  assert.deepEqual(starts,['B']);
  const resumed=playback.loadAndPlay(list[1]);
  assert(players[0].destroyed);
  deferred.get('b')({src:'C'});
  await resumed;
  assert.deepEqual(starts,['B','C']);
  // Seamless prefetch + auto-source helpers
  const warmed=[], resolvedKeys=[], helperPlays=[];
  const helpers={
    isCached:()=>false,
    state:{queue:[{id:'sc:1',source:'sc'},{id:'yt:abcdefghijk',source:'yt'}],index:0,backend:'audio',loadToken:5,autoSourceTried:new Set()},
    ytEngine:{warm:vid=>warmed.push(vid)},
    toast:noop,
    loadAndPlay:async(t,start)=>{helperPlays.push([t.id,start]);},
    bliss:{
      resolve:async t=>{resolvedKeys.push(t.id);return {src:'x'};},
      search:async()=>[
        {id:'yt:zzzzzzzzzzz',source:'yt',title:'Totally Different',artist:'Someone Else',duration:999},
        {id:'yt:abcdefghijk',source:'yt',title:'Song (Official Audio)',artist:'The Artist',duration:182}
      ]
    }
  };
  vm.runInNewContext(['prefetchNext','normKey','alternateSource','autoFallback'].map(controller).join('\n'),helpers);
  helpers.prefetchNext();
  assert.deepEqual(warmed,['abcdefghijk']);
  assert.deepEqual(resolvedKeys,['yt:abcdefghijk']);
  helpers.isCached=()=>true;
  helpers.prefetchNext();
  assert.equal(resolvedKeys.length,1);
  const altTrack={id:'sc:42',source:'sc',title:'Song',artist:'The Artist',duration:180};
  assert.equal((await helpers.alternateSource(altTrack)).id,'yt:abcdefghijk');
  assert.equal(await helpers.autoFallback(altTrack,5,{pos:10,playing:true}),true);
  assert.deepEqual(helperPlays,[['yt:abcdefghijk',{pos:10,playing:true}]]);
  assert.equal(await helpers.autoFallback(altTrack,5,null),false);
  const main=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8');
  await testYoutube(main);
  await testCover();
  const stream={URL,crypto,access:{guard:noop},store:{downloads:[],settings:{}},
    isPremiumActive:()=>false,runYtdlp:async args=>{
      assert(args.includes('--print')&&!args.includes('-o'));
      const fmt=args[args.indexOf('-f')+1];
      assert(fmt.indexOf('[protocol=https]')>=0 && fmt.indexOf('[protocol^=m3u8]')>fmt.indexOf('[protocol=https]'));
      return 'https https://media.sndcdn.com/fixture';
    }};
  vm.runInNewContext(main.slice(main.indexOf('const streams=new Map()'),main.indexOf('/* ---',main.indexOf('async function resolveTrack'))),stream);
  assert.match((await stream.resolveTrack(list[0])).src,/^bliss:\/\/app\/stream\//);
  const sctrack=n=>({id:'sc:'+(1000+n),source:'sc',title:'t'+n,artist:'a',url:'https://soundcloud.com/x/y'+n});
  stream.runYtdlp=async()=> 'm3u8_native https://cf-hls-media.sndcdn.com/test.m3u8';
  assert.equal((await stream.resolveTrack(sctrack(1))).hls,true);
  stream.runYtdlp=async()=> 'm3u8_native https://playback.media-streaming.soundcloud.cloud/test.m3u8';
  const streaming=await stream.resolveTrack(sctrack(2));
  assert.equal(streaming.hls,true);
  assert.match(streaming.src,/^https:\/\/playback\.media-streaming\.soundcloud\.cloud\//);
  stream.runYtdlp=async()=> 'm3u8_native https://sndcdn.com.example.org/test.m3u8';
  await assert.rejects(stream.resolveTrack(sctrack(3)),/источник/);
  stream.runYtdlp=async()=> 'm3u8_native https://playback.media-streaming.soundcloud.cloud.example.org/test.m3u8';
  await assert.rejects(stream.resolveTrack(sctrack(4)),/источник/);
  // Cached resolve: yt-dlp must not run again for the same track.
  stream.runYtdlp=async()=>{throw Error('yt-dlp called');};
  assert.match((await stream.resolveTrack(list[0])).src,/^bliss:\/\/app\/stream\//);
  assert.equal((await stream.resolveTrack(sctrack(2))).hls,true);
  // Fast SoundCloud API path: no yt-dlp at all.
  Object.assign(stream,{
    AbortSignal,SC_UA:'fixture-ua',
    scApiClientId:async()=>'fixture-cid',
    scApiGet:async()=>({media:{transcodings:[
      {preset:'abr_sq',format:{protocol:'hls'},url:'https://api-v2.soundcloud.com/media/skip'},
      {preset:'aac_96k',format:{protocol:'hls'},url:'https://api-v2.soundcloud.com/media/soundcloud:tracks:1005/x/stream/hls'},
      {preset:'mp3_1_0',format:{protocol:'progressive'},url:'https://api-v2.soundcloud.com/media/soundcloud:tracks:1005/x/preview/progressive'}
    ]}}),
    fetch:async u=>{
      assert.equal(new URL(u).searchParams.get('client_id'),'fixture-cid');
      const target=u.pathname.endsWith('/hls')
        ? 'https://playback.media-streaming.soundcloud.cloud/pl.m3u8'
        : 'https://cf-preview-media.sndcdn.com/preview.mp3';
      return {ok:true,headers:{get:()=>null},json:async()=>({url:target})};
    }
  });
  const fast=await stream.resolveTrack(sctrack(5));
  assert.equal(fast.hls,true,'Free tier should pick aac_96k HLS over preview MP3');
  assert.match(fast.src,/^https:\/\/playback\.media-streaming\.soundcloud\.cloud\//);
  console.log('Queue, repeat, paused playback, cache, YouTube search and streams, cover fallback OK');
}
run().catch(err=>{console.error(err);process.exitCode=1});
