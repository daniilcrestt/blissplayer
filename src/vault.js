'use strict';
const crypto = require('node:crypto');
const prefix = 'BLISSENC2:';
async function ready(os) {
  const asyncAvailable = typeof os.isAsyncEncryptionAvailable === 'function'
    ? await os.isAsyncEncryptionAvailable() : false;
  const available = asyncAvailable || (typeof os.isEncryptionAvailable === 'function' && os.isEncryptionAvailable());
  if (!available)
    throw Error('Protected storage unavailable');
}
async function encrypt(os, value) {
  if (typeof os.encryptStringAsync === 'function') {
    const result = await os.encryptStringAsync(value);
    if (Buffer.isBuffer(result) || result instanceof Uint8Array) return Buffer.from(result);
  }
  return os.encryptString(value);
}
async function decrypt(os, value) {
  if (typeof os.decryptStringAsync === 'function') {
    const result = await os.decryptStringAsync(value);
    if (typeof result === 'string') return result;
  }
  // Electron 45 exposes the async method but may return a native wrapper for
  // containers created by the sync API. Keep the DPAPI compatibility path for
  // existing user stores; newer runtimes take the async branch above.
  if (typeof os.decryptString === 'function') return os.decryptString(value);
  throw Error('Encrypted storage format is not supported by this Electron runtime');
}
async function seal(os, text) {
  await ready(os);
  // Rotate the data key with each atomic snapshot. Only the OS can unwrap it.
  const key = crypto.randomBytes(32);
  try {
    const wrapped = await encrypt(os,key.toString('base64'));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(prefix));
    const body = Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
    return prefix + [wrapped,iv,cipher.getAuthTag(),body].map(b=>b.toString('base64')).join('.');
  } finally { key.fill(0); }
}
async function open(os, raw) {
  await ready(os);
  if (raw.startsWith('BLISSENC1:')) return await decrypt(os,Buffer.from(raw.slice(10),'base64'));
  if (!raw.startsWith(prefix)) {
    if (!raw.trimStart().startsWith('{')) throw Error('Invalid snapshot');
    return raw;
  }
  const parts = raw.slice(prefix.length).split('.');
  if (parts.length!==4 || parts.some(s=>!s || Buffer.from(s,'base64').toString('base64')!==s)) throw Error('Invalid snapshot');
  const [wrapped,iv,tag,body] = parts.map(s=>Buffer.from(s,'base64'));
  if (iv.length!==12 || tag.length!==16) throw Error('Invalid snapshot');
  const key = Buffer.from(await decrypt(os,wrapped),'base64');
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
