'use strict';
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const vault=require('../src/vault');
const boundary=require('../src/boundary');
const bridgeCode=fs.readFileSync(path.join(__dirname,'../src/preload.js'),'utf8');
const policyCode=fs.readFileSync(path.join(__dirname,'../src/boundary.js'),'utf8');
void (async()=>{
for(const [,channel] of bridgeCode.matchAll(/ipcRenderer\.(?:invoke|send)\('([^']+)'/g))
  assert(policyCode.includes(`'${channel}'`),'Missing policy for '+channel);
const storage={isAsyncEncryptionAvailable:async()=>true,encryptStringAsync:async s=>Buffer.from(s),decryptStringAsync:async b=>b.toString()};
const text=JSON.stringify({key:'fixture-token'});
const blob=await vault.seal(storage,text);
assert.equal(await vault.open(storage,blob),text);
assert(!blob.includes('fixture-token'));
assert.notEqual(blob,await vault.seal(storage,text));
assert.equal(await vault.open(storage,'BLISSENC1:'+Buffer.from(text).toString('base64')),text);
assert.equal(await vault.open(storage,text),text);
const pieces=blob.split('.');
pieces[2]=Buffer.alloc(16).toString('base64');
await assert.rejects(()=>vault.open(storage,pieces.join('.')));
const bundle={pinHash:crypto.createHash('sha256').update('user:1234').digest('hex')};
const check=(pin,now=1)=>vault.unlock(bundle,'user',pin,()=>{},now);
for(let i=0;i<5;i++) assert.throws(()=>check('0000'));
assert.throws(()=>check('1234'));
check('1234',31000);
assert.match(bundle.pinHash,/^scrypt:/);
check('1234');
const frame={url:'bliss://app/renderer/index.html'};
const wc={mainFrame:frame,isDestroyed:()=>false};
const handlers={};
const bridge=boundary.bridge({handle:(k,fn)=>handlers[k]=fn},()=>({webContents:wc}));
bridge.handle('store:set',()=>true);
const event={sender:wc,senderFrame:frame};
const set=(e,k,v)=>handlers['store:set'](e,k,v);
assert(set(event,'likes',[]));
assert.throws(()=>set({...event,senderFrame:{...frame}},'likes',[]));
for(const key of ['premium','support','profiles','google','downloads','constructor','newField']) assert.throws(()=>set(event,key,{}));
frame.url='https://example.org';
assert.throws(()=>set(event,'likes',[]));
assert(boundary.external('https://t.me/CryptoBot?start=sample'));
for(const url of ['https://example.org','file:///','https://youtube.com.example.org','http://youtube.com','https://user@youtube.com']) assert(!boundary.external(url));
assert.deepEqual(boundary.linkInfo('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s'),
  {source:'yt',id:'yt:dQw4w9WgXcQ',url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ'});
assert.equal(boundary.linkInfo('https://youtu.be/dQw4w9WgXcQ?si=x').id,'yt:dQw4w9WgXcQ');
assert.equal(boundary.linkInfo('https://music.youtube.com/watch?v=dQw4w9WgXcQ').source,'yt');
assert.equal(boundary.linkInfo('https://www.youtube.com/shorts/dQw4w9WgXcQ').id,'yt:dQw4w9WgXcQ');
assert.deepEqual(boundary.linkInfo('https://soundcloud.com/nasa/apollo-11-we-have-a-lift-off?si=x'),
  {source:'sc',url:'https://soundcloud.com/nasa/apollo-11-we-have-a-lift-off'});
for(const url of ['https://soundcloud.com/you','https://soundcloud.com/nasa/sets/apollo',
  'https://www.youtube.com/@channel','https://youtube.com.example.org/watch?v=dQw4w9WgXcQ',
  'http://soundcloud.com/nasa/track','https://user@youtube.com/watch?v=dQw4w9WgXcQ','not a url'])
  assert.equal(boundary.linkInfo(url),null,url);
assert(boundary.valid('link:lookup',['https://youtu.be/dQw4w9WgXcQ'],{local:()=>false,resolve:()=>''}));
assert(!boundary.valid('link:lookup',['https://example.org/x'],{local:()=>false,resolve:()=>''}));
assert(!boundary.resource('src/main.js'));
assert(boundary.resource('renderer/app.js'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'bliss-policy-'));
try {
  const file=path.join(temp,'fixture.mp3');
  fs.writeFileSync(file,'');
  const policy=boundary.mediaPolicy('cache','covers',new Set(['.mp3']));
  const t={source:'local',id:'local:sample',path:file};
  assert(!policy.resolve(file));
  assert(!boundary.valid('resolve',[t],policy));
  policy.grant(t);
  assert(boundary.valid('resolve',[t],policy));
} finally {fs.rmSync(temp,{recursive:true});}
async function callbackTest(){
  const Module=require('node:module');
  const load=Module._load;
  let launch;
  const launched=new Promise(r=>launch=r);
  Module._load=function(id,...args){return id==='electron'?{shell:{openExternal:async url=>launch(url)}}:load.call(this,id,...args);};
  const {loopbackAuth}=require('../src/oauth');
  Module._load=load;
  const port=4821;
  const uri=`http://localhost:${port}/callback`;
  const authorizeUrl='https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({state:'test',redirect_uri:uri});
  const pending=loopbackAuth({port,authorizeUrl,timeoutMs:5000});
  await Promise.race([pending,launched]);
  const request=query=>new Promise((resolve,reject)=>{
    require('node:http').get(`http://127.0.0.1:${port}/callback?${query}`,{headers:{Host:`localhost:${port}`}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject);
  });
  assert.equal(await request('state=other&code=test'),400);
  assert.equal(await request('state=test&state=test&code=test'),400);
  assert.equal(await request('state=test&code=test'),200);
  assert.deepEqual(await pending,{state:'test',code:'test'});
}
async function premiumTest() {
  const {issue}=await import('../tools/payment-worker.mjs');
  const {subject,verify}=require('../src/receipt');
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const key=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64');
  const env={BLISS_PREMIUM_PUBLIC_KEY:key,BLISS_PREMIUM_PRIVATE_KEY:privateKey.export({type:'pkcs8',format:'der'}).toString('base64')};
  const order={subject:subject('test','device'),plan:'month',id:'10'};
  const paid={paid:true,paidAt:Date.now()-5000,id:'10'};
  const {receipt}=await issue(order,paid,env);
  const p=verify(receipt,key,'test','device');
  assert(p.active);
  assert(!verify(receipt,key,'other','device'));
  assert(!verify(receipt,key,'test','device',p.expiresAt));
  assert(!verify({...receipt,data:receipt.data+' '},key,'test','device'));
  await assert.rejects(issue({...order,previous:receipt},paid,env));
  const renewed=await issue({...order,id:'11',previous:receipt},{...paid,id:'11',paidAt:Date.now()},env);
  assert(verify(renewed.receipt,key,'test','device').expiresAt>p.expiresAt);
  const {verifyUpdate}=require('../src/update-trust');
  await assert.rejects(verifyUpdate('a.exe','',''),/trust/);
}
await Promise.all([callbackTest(),premiumTest()]);
console.log('Vault, PIN, IPC, URL, media, receipts and OAuth callback OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
