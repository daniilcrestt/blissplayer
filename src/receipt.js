'use strict';
const crypto=require('node:crypto');
const {plans}=require('./premium');
function subject(account,device) {
  return crypto.createHash('sha256').update(JSON.stringify([account,device])).digest('hex');
}
function verify(receipt,key,account,device,now=Date.now()) {
  try {
    if (!key || !receipt || typeof receipt.data!=='string'||receipt.data.length>1024) return null;
    const pub=crypto.createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(key,'base64').toString('base64url')}});
    if (!crypto.verify(null,Buffer.from(receipt.data),pub,Buffer.from(receipt.signature,'base64'))) return null;
    const r=JSON.parse(receipt.data);
    if (r.kind!=='bliss-premium-v1' || r.subject!==subject(account,device) || !Object.hasOwn(plans,r.plan) ||
        !Number.isSafeInteger(r.since) || !Number.isSafeInteger(r.expiresAt) || r.since>now+300000 || r.expiresAt<=now) return null;
    return {active:true,since:r.since,expiresAt:r.expiresAt,plan:r.plan,accountId:account,hwid:device,via:'cryptobot-'+r.id,receipt};
  } catch {return null;}
}
module.exports={subject,verify};
