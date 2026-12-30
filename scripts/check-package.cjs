'use strict';
const assert=require('node:assert/strict');
const asar=require('@electron/asar');
const file=process.argv[2]||'dist/win-unpacked/resources/app.asar';
const entries=asar.listPackage(file);
for(const entry of entries){
  const name=entry.slice(1).replaceAll('\\','/');
  if(/(^|\/)\.env($|\.)|^src\/internal\/registry\.js$/i.test(name)) throw Error('Unexpected packaged file: '+name);
  if(!/^(src|renderer)\/.*\.(m?js|json|html)$/i.test(name)) continue;
  const text=asar.extractFile(file,entry.slice(1)).toString();
  if(/gsk_[\w-]{15,}|AIza[\w-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text))
    throw Error('Possible embedded credential in '+name);
}
for(const item of ['renderer/index.html','renderer/locked.html','renderer/app.js','renderer/library.mjs','renderer/visualizer.js','renderer/extras.mjs','src/yt-bundle.js','src/boundary.js'])
  assert(asar.extractFile(file,item).length);
const trust=JSON.parse(asar.extractFile(file,'src/trust.json'));
if (process.env.BLISS_RELEASE==='true') {
  assert(trust.signer && trust.signer===process.env.BLISS_SIGNER_SHA256.toLowerCase());
  assert(trust.premiumKey && trust.premiumKey===process.env.BLISS_PREMIUM_PUBLIC_KEY);
} else if (!entries.some(k=>k.replaceAll('\\','/')==='/src/services.json')) {
  console.log('Local package exclusions OK. No release service credentials.');
  process.exit(0);
}
const config=JSON.parse(asar.extractFile(file,'src/services.json'));
assert.deepEqual(Object.keys(config).sort(),['clients','lyrics']);
const expected=['discord','google'];
if(Object.hasOwn(config.clients,'soundcloud')) expected.push('soundcloud');
assert.deepEqual(Object.keys(config.clients).sort(),expected);
assert(Object.values(config.clients).every(value=>typeof value==='string' && /^[a-zA-Z0-9._-]+$/.test(value)));
assert.equal(config.lyrics,true);
console.log('Public client configuration and package exclusions OK');
