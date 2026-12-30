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
  store.settings.djFade=6;
  assert.deepEqual(snapshot(store).settings,{theme:'light'});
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
library().then(()=>console.log('Cloud isolation, conflict and cancellation OK')).catch(e=>{console.error(e);process.exitCode=1});
