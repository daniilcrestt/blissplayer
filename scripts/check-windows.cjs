'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const {getCurrentFuseWire,FuseV1Options}=require('@electron/fuses');
const {version,build}=require('../package.json');
async function check(){
  const wire=await getCurrentFuseWire('dist/win-unpacked/Bliss.exe');
  for (const [key,value] of Object.entries(build.electronFuses)) {
    const name=key[0].toUpperCase()+key.slice(1);
    assert.equal(wire[FuseV1Options[name]],value?49:48,name);
  }
  const file=`dist/Bliss-Setup-${version}.exe`;
  const hash=crypto.createHash('sha512');
  for await(const chunk of fs.createReadStream(file)) hash.update(chunk);
  const checksum=hash.digest('base64');
  const entries=[...fs.readFileSync('dist/latest.yml','utf8').matchAll(/^\s*sha512: (\S+)/gm)];
  assert.deepEqual(entries.map(m=>m[1]),[checksum,checksum]);
  if(process.env.BLISS_RELEASE==='true')
    await require('../src/update-trust').verifyUpdate(require('node:path').resolve(file),process.env.BLISS_SIGNER_SHA256.toLowerCase(),checksum);
  console.log('Windows fuses and installer SHA-512 OK');
}
check().catch(e=>{console.error(e);process.exitCode=1;});
