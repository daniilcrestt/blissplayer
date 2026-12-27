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

async function testYoutube(main) {
  const calls=[];
  const context={
    URL, crypto, clearTimeout, setTimeout, process:{env:{}}, fs:{existsSync:()=>true},
    YTDLP:'yt-dlp', findNodeBinary:()=> 'node', access:{guard:noop},
    store:{settings:{},downloads:[]}, isPremiumActive:()=>false,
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

async function testYoutubeSwitch(){
  const commands={},events=[],loads=[];
  let current='old', pauses=0;
  const video={paused:false,readyState:4,currentTime:1,duration:30,volume:.8,addEventListener:noop,pause(){pauses++;}};
  const player={getVideoData:()=>({video_id:current}),loadVideoById(id){loads.push(id);current=id;}};
  const document={querySelector:q=>q.startsWith('video')?video:null,getElementById:()=>player};
  const electron={ipcRenderer:{on:(key,fn)=>commands[key]=fn,sendToHost:(key,data)=>events.push(data)},
    webFrame:{executeJavaScript:async code=>vm.runInNewContext(code,{document,URL,location:ctx.location})}};
  const ctx={setInterval:noop,document,location:{href:'https://www.youtube.com/watch?v=old'},URL,
    require:name=>name==='electron'?electron:{normalize:x=>x,create:()=>({})}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/yt-preload.js'),'utf8'),ctx);
  await commands['yt:load']({},{vid:'new',seq:1});
  for(let i=0;i<8;i++){video.currentTime++;await ctx.checkPlayerHealth();}
  assert.deepEqual(loads,['new']);
  assert.equal(pauses,0);
  assert.equal(video.muted,false);
  assert.equal(events.at(-1).cur,9);
}

async function run() {
  await testYoutubeSwitch();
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
    ytEngine:{stop:noop},isCached:()=>false,desktopGraph:null,hlsPlayer:null,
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
  await testYoutube(main);
  await testCover();
  const stream={URL,crypto,access:{guard:noop},store:{downloads:[],settings:{}},
    isPremiumActive:()=>false,runYtdlp:async args=>{
      assert(args.includes('--print')&&!args.includes('-o'));
      assert(args[args.indexOf('-f')+1].includes('[protocol^=m3u8]'));
      return 'https https://media.sndcdn.com/fixture';
    }};
  vm.runInNewContext(main.slice(main.indexOf('const streams=new Map()'),main.indexOf('/* ---',main.indexOf('async function resolveTrack'))),stream);
  assert.match((await stream.resolveTrack(list[0])).src,/^bliss:\/\/app\/stream\//);
  stream.runYtdlp=async()=> 'm3u8_native https://cf-hls-media.sndcdn.com/test.m3u8';
  assert.equal((await stream.resolveTrack(list[0])).hls,true);
  console.log('Queue, repeat, paused playback, cache, YouTube search and streams, cover fallback OK');
}
run().catch(err=>{console.error(err);process.exitCode=1});
