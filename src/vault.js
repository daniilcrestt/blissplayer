'use strict';
const crypto = require('node:crypto');
const prefix = 'BLISSENC2:';
function ready(os) {
  if (!os.isEncryptionAvailable() || os.getSelectedStorageBackend?.() === 'basic_text')
    throw Error('Protected storage unavailable');
}
function seal(os, text) {
  ready(os);
  // Rotate the data key with each atomic snapshot. Only the OS can unwrap it.
  const key = crypto.randomBytes(32);
  try {
    const wrapped = os.encryptString(key.toString('base64'));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(prefix));
    const body = Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
    return prefix + [wrapped,iv,cipher.getAuthTag(),body].map(b=>b.toString('base64')).join('.');
  } finally { key.fill(0); }
}
function open(os, raw) {
  ready(os);
  if (raw.startsWith('BLISSENC1:')) return os.decryptString(Buffer.from(raw.slice(10),'base64'));
  if (!raw.startsWith(prefix)) {
    if (!raw.trimStart().startsWith('{')) throw Error('Invalid snapshot');
    return raw;
  }
  const parts = raw.slice(prefix.length).split('.');
  if (parts.length!==4 || parts.some(s=>!s || Buffer.from(s,'base64').toString('base64')!==s)) throw Error('Invalid snapshot');
  const [wrapped,iv,tag,body] = parts.map(s=>Buffer.from(s,'base64'));
  if (iv.length!==12 || tag.length!==16) throw Error('Invalid snapshot');
  const key = Buffer.from(os.decryptString(wrapped),'base64');
  try {
    const cipher = crypto.createDecipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(prefix));
    cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(body),cipher.final()]).toString('utf8');
  } finally { key.fill(0); }
}
function hash(pin, salt=crypto.randomBytes(16).toString('hex')) {
  return `scrypt:${salt}:${crypto.scryptSync(pin,salt,32).toString('hex')}`;
}
function unlock(bundle,id,pin,save,now=Date.now()) {
  if (!bundle.pinHash) return;
  if (bundle.lockUntil>now) throw Error('Слишком много попыток. Попробуйте позже.');
  const legacy = !bundle.pinHash.startsWith('scrypt:');
  const actual = legacy ? crypto.createHash('sha256').update(id+':'+pin).digest('hex')
    : hash(pin,bundle.pinHash.split(':')[1]);
  const expected = Buffer.from(bundle.pinHash);
  if (expected.length!==actual.length || !crypto.timingSafeEqual(expected,Buffer.from(actual))) {
    bundle.attempts = (bundle.attempts||0)+1;
    if (bundle.attempts>=5) bundle.lockUntil=now+Math.min(900000,30000*2**(bundle.attempts-5));
    save();
    throw Error('Неверный PIN');
  }
  if (legacy) bundle.pinHash=hash(pin);
  delete bundle.attempts;
  delete bundle.lockUntil;
  save();
}
module.exports={seal,open,hash,unlock,prefix};
