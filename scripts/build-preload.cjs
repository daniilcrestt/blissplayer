'use strict';
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname,'../src');
const read = file=>fs.readFileSync(path.join(dir,file),'utf8');
const entry = read('yt-preload.js');
const marker = "require('./windows-eq')";
if (!entry.includes(marker)) throw Error('Unexpected EQ import');
const bundle = entry.replace(marker,()=>`(()=>{const module={exports:{}};
${read('windows-eq.js')}
return module.exports;})()`);
fs.writeFileSync(path.join(dir,'yt-bundle.js'),bundle);
const signer=(process.env.BLISS_SIGNER_SHA256||'').toLowerCase();
const premiumKey=process.env.BLISS_PREMIUM_PUBLIC_KEY||'';
if (signer && !/^[0-9a-f]{64}$/.test(signer)) throw Error('Invalid signer fingerprint');
if (premiumKey && !/^[A-Za-z0-9+/]{43}=$/.test(premiumKey)) throw Error('Invalid public key');
fs.writeFileSync(path.join(dir,'trust.json'),JSON.stringify({signer,premiumKey}));
