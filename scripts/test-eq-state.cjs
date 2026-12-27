'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');
const {normalize} = require('../src/windows-eq');
const profile = normalize({enabled:true,gains:[6,5,4,2,0,0,0,1,2,2]});
const read = file => fs.readFileSync(require.resolve(file),'utf8');

async function verify() {
  const app = new EventEmitter();
  const files = new Map();
  const store = {settings:{eq:profile},room:'private'};
  let timer, finish;
  const code = read('../src/main.js');
  const ctx = vm.createContext({
    app, store, STORE_FILE:'test', process:{pid:1}, console, encryptSnapshot:value=>value,
    setTimeout:fn => { timer=fn; }, clearTimeout:()=>{timer=null;},
    fs:{writeFileSync:(p,data)=>files.set(p,data),renameSync:(p,d)=>files.set(d,files.get(p))},
    fsp:{writeFile:(p,data)=>new Promise(resolve=>{finish=()=>{files.set(p,data); resolve();};})}
  });
  vm.runInContext('let saveTimer;'+code.slice(code.indexOf('let storeRevision'),code.indexOf('/* ---',code.indexOf('let storeRevision'))),ctx);
  ctx.saveStore();
  timer();
  await Promise.resolve();
  store.settings.eq={...profile,enabled:false};
  ctx.saveStore();
  app.emit('will-quit');
  finish();
  await vm.runInContext('storeWrites',ctx);
  assert.deepEqual(JSON.parse(files.get('test')),{settings:store.settings,room:null});

  const view = new EventEmitter();
  view.addEventListener=view.on;
  const sent=[];
  view.send=(name,value)=>sent.push([name,value]);
  let failures=0;
  const create = vm.runInNewContext(read('../renderer/yt-engine.js')
    .replace(/^import .*$/m,'').replace('export function','function')+'\ncreateYtEngine',
    {performance,BlissWindowsEQ:{normalize},setInterval:()=>{}});
  const player=create(view,{onEqError:()=>failures++});
  player.setEq(profile);
  player.load('test',{autoplay:false});
  view.emit('dom-ready');
  assert.deepEqual(sent.map(x=>x[0]),['yt:volume','yt:eq','yt:rate','yt:load']);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[1][1])).gains,profile.gains);
  const fail=seq=>view.emit('ipc-message',{channel:'yt:eq-error',args:[{vid:'test',seq}]});
  fail(0);
  assert.equal(failures,0);
  fail(1);
  assert.equal(failures,1);
  assert.equal(player.wantsPlayback,false);
  view.emit('did-start-navigation',{isMainFrame:true});
  player.setEq(store.settings.eq);
  assert.equal(sent.length,4);
  view.emit('dom-ready');
  assert.equal(sent.filter(([name])=>name==='yt:eq').at(-1)[1].enabled,false);
  fail(1);
  assert.equal(failures,1);
  console.log('EQ quit during save, YouTube profile replay, fallback guards OK');
}
verify().catch(e=>{console.error(e);process.exitCode=1;});
