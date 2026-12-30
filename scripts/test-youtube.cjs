'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {EventEmitter}=require('node:events');
const read=file=>process.argv[2]?require('@electron/asar').extractFile(process.argv[2],file).toString():fs.readFileSync(file,'utf8');
const old='aaaaaaaaaaa',next='bbbbbbbbbbb';
const noop=()=>{};

async function switchTrack(hiddenOverlay=false){
  const commands={},states=[],loads=[];
  let current=old;
  const video={paused:false,readyState:4,currentTime:0,duration:30,volume:.8,addEventListener:noop,
    pause(){this.paused=true;},async play(){this.paused=false;}};
  const player={getVideoData:()=>({video_id:current}),loadVideoById(id){loads.push(id);current=id;}};
  const document={querySelector:q=>q.startsWith('video')?video:
    hiddenOverlay && q.includes('.ytp-ad-player-overlay')?{checkVisibility:()=>false}:null,getElementById:()=>player};
  const location={href:`https://www.youtube.com/watch?v=${old}`};
  const electron={ipcRenderer:{on:(k,fn)=>commands[k]=fn,sendToHost:(k,data)=>states.push(data)},
    webFrame:{executeJavaScript:async code=>vm.runInNewContext(code,{document,URL,location})}};
  const ctx={setInterval:noop,document,location,URL,require:k=>k==='electron'?electron:{normalize:x=>x,create:()=>({})}};
  vm.runInNewContext(read('src/yt-preload.js'),ctx);
  await commands['yt:load']({},{vid:next,seq:1});
  for(let i=0;i<8;i++){video.currentTime++;await ctx.checkPlayerHealth();}
  assert.equal(loads.length,1,'The old page URL caused repeated loads');
  assert.equal(video.muted,false);
  assert.equal(states.at(-1).cur,8);
}

function stalled(mode){
  const view=new EventEmitter(),errors=[];
  view.addEventListener=view.on;
  view.send=noop;
  let now=0,tick;
  const create=vm.runInNewContext(read('renderer/yt-engine.js').replace(/^import .*$/m,'')
    .replace('export function','function')+'\ncreateYtEngine',
    {performance:{now:()=>now},BlissWindowsEQ:{normalize:x=>x},setInterval:fn=>{tick=fn;}});
  let position;
  const player=create(view,{onError:reason=>{position=player.currentTime;errors.push(reason);player.stop();}});
  player.load(old);
  player.load(next,{startAt:12});
  if(mode==='pause') player.pause();
  for(let i=1;i<=24;i++){
    now=i*1000;
    const msg={vid:next,seq:2,dur:80,cur:12,paused:false,buffering:false};
    if(mode==='playing') msg.cur+=i;
    if(mode==='ad'||mode==='silentGuest') msg.ad=true;
    if(mode==='silentGuest' && i>1){tick();continue;}
    if(mode==='pause') msg.paused=true;
    if(mode==='stale') msg.seq=1;
    if(mode==='missing') Object.assign(msg,{cur:0,dur:0,buffering:true});
    view.emit('ipc-message',{channel:'yt:state',args:[msg]});
    tick();
  }
  assert.equal(errors.length,['pause','playing','ad'].includes(mode)?0:1,mode);
  if(mode==='missing') assert.equal(position,12,'Lost resume position');
}
function warm(){
  const view=new EventEmitter(), muted=[];
  view.addEventListener=view.on;
  view.send=noop;
  view.setAudioMuted=m=>muted.push(m);
  const create=vm.runInNewContext(read('renderer/yt-engine.js').replace(/^import .*$/m,'')
    .replace('export function','function')+'\ncreateYtEngine',
    {performance,BlissWindowsEQ:{normalize:x=>x},setInterval:noop});
  const player=create(view,{});
  player.warm(old);
  assert.match(view.src,/youtube\.com\/watch\?v=aaaaaaaaaaa/);
  view.src='sentinel';
  player.warm(next);
  assert.equal(view.src,'sentinel','Second warm while warming must be a no-op');
  view.emit('dom-ready');
  assert.equal(muted.at(-1),true,'Warmed guest must stay muted while inactive');
  player.load(next);
  assert.equal(muted.at(-1),false,'Active playback must unmute the guest');
}
(async()=>{
  for(const [name,run] of [['switch',switchTrack],['hidden overlay',()=>switchTrack(true)],['warm',warm],...['frozen','missing','stale','pause','playing','ad','silentGuest'].map(m=>[m,()=>stalled(m)])]){
    try {await run();console.log('PASS',name);}
    catch(e){console.error('FAIL',name,e.message);process.exitCode=1;}
  }
})();
