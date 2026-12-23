'use strict';
const assert=require('node:assert/strict');
const asar=require('@electron/asar');
const file=process.argv[2]||'dist/win-unpacked/resources/app.asar';
const entries=asar.listPackage(file);
for(const entry of entries){
  const name=entry.slice(1).replaceAll('\\','/');
  if(/(^|\/)\.env($|\.)|^src\/internal\/registry\.js$/i.test(name)) throw Error('Unexpected packaged file: '+name);
  if(!/^(src|renderer)\/.*\.(js|json|html)$/i.test(name)) continue;
  const text=asar.extractFile(file,entry.slice(1)).toString();
  if(/gsk_[\w-]{15,}|AIza[\w-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text))
    throw Error('Possible embedded credential in '+name);
}
const config=JSON.parse(asar.extractFile(file,'src/services.json'));
assert.deepEqual(Object.keys(config).sort(),['clients','lyrics']);
const expected=['discord','google'];
if(Object.hasOwn(config.clients,'soundcloud')) expected.push('soundcloud');
assert.deepEqual(Object.keys(config.clients).sort(),expected);
assert(Object.values(config.clients).every(value=>typeof value==='string' && /^[a-zA-Z0-9._-]+$/.test(value)));
assert.equal(config.lyrics,true);
console.log('Public client configuration and package exclusions OK');
