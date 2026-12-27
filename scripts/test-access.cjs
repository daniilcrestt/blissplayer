'use strict';
const assert=require('node:assert/strict');
const {change,blocked,effectivePremium}=require('../src/access-policy');
const owner=require('../src/admins.json')[0], admin='12345678901234567', user='23456789012345678';
const rows={};
const now=Date.UTC(2024,0,31);
const act=(actor,target,action,extra={})=>rows[target]=change(rows,owner,actor,{target,action,...extra},now);
assert.throws(()=>act(user,admin,'admin'));
assert.throws(()=>act(owner,owner,'ban',{reason:'x'}));
assert.throws(()=>act(owner,123,'month'));
act(owner,admin,'admin');
assert.throws(()=>act(admin,user,'admin'));
assert.throws(()=>act(admin,owner,'revoke'));
assert.throws(()=>act(admin,admin,'year'));
act(admin,user,'month');
assert.equal(rows[user].premiumUntil,Date.UTC(2024,1,29));
act(admin,user,'year');
assert.equal(rows[user].premiumUntil,Date.UTC(2025,1,28));
assert(effectivePremium({},rows[user],now).active);
act(admin,user,'revoke');
assert(!effectivePremium({active:true,since:now-1},rows[user],now).active);
assert(effectivePremium({active:true,since:now+1},rows[user],now+2).active);
act(admin,user,'donor');assert(rows[user].donor);
act(admin,user,'undonor');assert(!rows[user].donor);
for (const minutes of [0,1.1,525601]) assert.throws(()=>act(admin,user,'tempban',{minutes,reason:'x'}));
act(admin,user,'tempban',{minutes:60,reason:'test'});
assert(blocked(rows[user],now+3599999));
assert(!blocked(rows[user],now+3600000));
act(admin,user,'ban',{reason:'test'});
assert(blocked(rows[user],now+1e12));
act(admin,user,'unban');assert(!blocked(rows[user],now));
act(owner,admin,'unadmin');assert.throws(()=>act(admin,user,'donor'));

async function test() {
  const {default:worker,Access}=await import('../tools/access-worker.mjs');
  const map=new Map();
  const storage={get:async k=>Array.isArray(k)?new Map(k.map(id=>[id,map.get(id)])):map.get(k),
    put:async(k,v)=>map.set(k,v),transaction:fn=>fn(storage)};
  const db=new Access({storage},{OWNER_ID:owner});
  const env={OWNER_ID:owner,LIMIT:{limit:async()=>({success:true})},
    ACCESS:{idFromName:()=>1,get:()=>({fetch:(url,opt)=>db.fetch(new Request(url,opt))})}};
  const endpoint='https://example.org/access';
  global.fetch=async(url,opts)=>{
    if(String(url).startsWith('https://example.org/lyrics/')) return worker.fetch(new Request(url,opts),env);
    if(String(url)===endpoint) {
      const r=new Request(url,opts);
      r.headers.set('content-length',Buffer.byteLength(opts.body));
      return worker.fetch(r,env);
    }
    const token=opts.headers.Authorization.split(' ')[1];
    if(url.includes('discord.com'))return Response.json({id:token});
    return Response.json({items:token==='linked'?[{id:'channel'}]:[]});
  };
  require('../src/access-endpoint.json').url=endpoint;
  const {createClient}=require('../src/access-client');
  function client(id,yt='linked') {
    return createClient({discord:{user:{id}}},async svc=>svc==='discord'?id:yt,()=>{},()=>{});
  }
  const root=client(owner),other=client(user);
  const blank={likes:[],history:[],playlists:[],settings:{}};
  const read={action:'libraryRead'};
  assert.equal((await client(user,'unlinked').request(read)).version,0);
  await root.request({action:'libraryWrite',version:0,data:blank});
  assert.deepEqual((await root.request(read)).data,blank);
  assert.equal((await other.request({...read,actor:owner})).version,0);
  await assert.rejects(root.request({action:'libraryWrite',version:0,data:blank}));
  const pin={action:'pinLyrics',track:'yt:abcdefghijk',lines:[{t:1,text:'Тест'},{t:2,text:'Проверка'}]};
  assert.equal(await other.pinned(pin.track),null);
  await assert.rejects(other.request({...pin,actor:owner}));
  await assert.rejects(client(owner,'unlinked').request(pin));
  await assert.rejects(root.request({...pin,track:'local:abc'}));
  await assert.rejects(root.request({...pin,lines:pin.lines.slice().reverse()}));
  await root.request({action:'admin',target:admin});
  const resultPin=await client(admin).request(pin);
  const saved=await other.pinned(pin.track);
  assert.deepEqual(saved.synced,pin.lines);
  assert.equal(saved.revision,resultPin.revision);
  await root.request({action:'unadmin',target:admin});
  await assert.rejects(client(admin).request(pin));
  assert.equal(await other.pinned('sc:123'),null);
  await root.request({...pin,lines:pin.lines.slice(1)});
  assert.deepEqual((await other.pinned(pin.track)).synced,pin.lines.slice(1));
  const grant={action:'month',target:user};
  await assert.rejects(client(owner,'unlinked').request(grant));
  await assert.rejects(other.request({...grant,actor:owner}));
  await root.request(grant);
  await other.refresh();
  assert(other.row().premiumUntil>Date.now());
  assert.equal(other.row().history,undefined);
  await root.request({action:'ban',target:user,reason:'test'});
  await other.refresh();assert.throws(other.guard);
  await root.request({action:'unban',target:user});
  await other.refresh();other.guard();
  const result=await root.request({action:'lookup',target:user});
  assert.equal(result.row.history.length,3);
  const second=client(user);
  await second.refresh();
  await other.request({action:'logoutAll'});
  await assert.rejects(second.refresh(),/Сессия завершена/);
  await client(user).refresh();
  console.log('Access policy and two simulated clients OK');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
