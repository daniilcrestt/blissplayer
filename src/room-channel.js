'use strict';
const crypto = require('node:crypto');
const mqtt = require('mqtt');
const clientSRP = require('secure-remote-password/client');
const serverSRP = require('secure-remote-password/server');

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz';
const validCode = code => typeof code === 'string' && /^[a-zA-Z0-9]{6}$/.test(code);
function generateCode() {
  return Array.from({length:6}, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
}

function rateLimit(limit, interval = 60000) {
  const times = [];
  return (now = Date.now()) => {
    while (times.length && now - times[0] >= interval) times.shift();
    if (times.length >= limit) return false;
    times.push(now);
    return true;
  };
}

const busy = 'Код занят. Создайте комнату ещё раз.';
const invalid = 'Неверный код или комната закрыта';
const limited = 'Слишком много попыток. Повторите через минуту.';
const isHex = (v,n) => typeof v === 'string' && v.length === n && /^[a-f0-9]+$/i.test(v);
const isId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);

// Only a routing prefix is public. Never publish the invitation or a digest of it.
// Each pair negotiates its own session. Guests cannot send host playback packets.
function channel({host, code, id, url, connected, receive, fail}) {
  const topic = 'bliss/v2/' + code.slice(0,2);
  const broker = mqtt.connect(url || 'wss://broker.hivemq.com:8884/mqtt', {
    reconnectPeriod:0, connectTimeout:9000, keepalive:15, queueQoSZero:false
  });
  const allow = rateLimit(10);
  const challenges = new Map();
  const peers = new Map();
  let stopped = false, claimed = false, echo = false, owner;
  let claimTimer, retryTimer, presence;
  const ephemeral = host ? null : clientSRP.generateEphemeral();
  let session;

  function send(type, to, fields = {}) {
    if (stopped || !broker.connected) return;
    broker.publish(topic, JSON.stringify({type, from:id, to, ...fields}));
  }
  function stop(force) {
    if (stopped) return;
    stopped = true;
    clearTimeout(claimTimer);
    clearTimeout(retryTimer);
    clearInterval(presence);
    peers.clear();
    challenges.clear();
    broker.end(force);
  }
  function error(message) {
    if (stopped) return;
    stop(true);
    fail(message);
  }
  function start() {
    if (!host) {
      send('hello', null, {A:ephemeral.public});
      return;
    }
    // Require broker loopback, probe twice and break simultaneous ties by UUID.
    send('probe');
    retryTimer = setTimeout(() => send('probe'), 800);
    claimTimer = setTimeout(() => {
      if (!echo) return error('Сервер не подтвердил регистрацию комнаты');
      claimed = true;
      send('owner');
      presence = setInterval(() => send('owner'), 6000);
      connected();
    }, 2200);
  }
  function addPeer(peer, key) {
    peers.set(peer, {key:Buffer.from(key,'hex'), tx:0, rx:0, last:Date.now()});
  }
  function handshake(m) {
    if (host) {
      if (m.type === 'probe') {
        if (claimed || id < m.from) send('busy',m.from);
        else error(busy);
        return;
      }
      if (m.type === 'busy' && !claimed) return error(busy);
      if (m.type === 'owner') {
        if (!claimed || m.from < id) error(busy);
        else send('busy',m.from);
        return;
      }
      if (!claimed || peers.has(m.from)) return;
      if (m.type === 'hello' && isHex(m.A,512)) {
        if (challenges.has(m.from)) return;
        if (peers.size >= 31 || !allow()) return send('limit',m.from);
        const salt = clientSRP.generateSalt();
        const username = topic + '/' + id + '/' + m.from;
        const verifier = clientSRP.deriveVerifier(clientSRP.derivePrivateKey(salt,username,code));
        const pair = serverSRP.generateEphemeral(verifier);
        challenges.set(m.from,{salt,username,verifier,pair,A:m.A,at:Date.now()});
        send('challenge',m.from,{salt,B:pair.public});
      } else if (m.type === 'proof' && m.to === id && challenges.has(m.from)) {
        const c = challenges.get(m.from);
        challenges.delete(m.from);
        if (Date.now()-c.at > 12000 || !isHex(m.proof,64) || peers.size >= 31) return;
        try {
          const result = serverSRP.deriveSession(c.pair.secret,c.A,c.salt,c.username,c.verifier,m.proof);
          addPeer(m.from,result.key);
          send('verified',m.from,{proof:result.proof});
        } catch { send('denied',m.from); }
      }
    } else if (m.to === id && !peers.size) {
      if (m.type === 'limit') return error(limited);
      if (!owner && m.type === 'challenge' && isHex(m.B,512) && isHex(m.salt,64)) {
        owner = m.from;
        const username = topic + '/' + owner + '/' + id;
        const privateKey = clientSRP.derivePrivateKey(m.salt,username,code);
        session = clientSRP.deriveSession(ephemeral.secret,m.B,m.salt,username,privateKey);
        send('proof',owner,{proof:session.proof});
      } else if (owner === m.from && m.type === 'denied') error(invalid);
      else if (owner === m.from && m.type === 'verified' && isHex(m.proof,64)) {
        clientSRP.verifySession(ephemeral.public,session,m.proof);
        addPeer(owner,session.key);
        connected();
      }
    }
  }
  function publish(data) {
    if (stopped || !broker.connected || !claimed && !peers.size) return false;
    for (const [to, p] of peers) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm',p.key,iv);
      cipher.setAAD(Buffer.from(id + '/' + to));
      const body = cipher.update(JSON.stringify({data,seq:++p.tx}));
      send('data',to,{body:Buffer.concat([iv,body,cipher.final(),cipher.getAuthTag()]).toString('base64')});
    }
    return true;
  }
  broker.on('error',()=>error('Сервер комнат недоступен'));
  broker.on('close',()=>error('Связь с комнатой потеряна'));
  broker.on('connect',()=>broker.subscribe(topic,(err,grants)=>{
    if (err || grants?.[0]?.qos === 128) return error('Нет доступа к серверу комнат');
    if (!stopped) start();
  }));
  broker.on('message',(name,raw,packet)=>{
    if (stopped || name !== topic || packet.retain || raw.length > 180000) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!isId(m?.from) || (m.to && m.to !== id)) return;
    if (m.from === id) {
      if (m.type === 'probe') echo = true;
      return;
    }
    if (m.type !== 'data') {
      if (raw.length <= 1600) {
        try { handshake(m); } catch { if (!host) error(invalid); }
      }
      return;
    }
    const p = peers.get(m.from);
    if (!p || m.to !== id || typeof m.body !== 'string') return;
    let payload;
    try {
      const b = Buffer.from(m.body,'base64');
      const d = crypto.createDecipheriv('aes-256-gcm',p.key,b.subarray(0,12));
      d.setAAD(Buffer.from(m.from + '/' + id));
      d.setAuthTag(b.subarray(-16));
      payload = JSON.parse(Buffer.concat([d.update(b.subarray(12,-16)),d.final()]));
    } catch { return; }
    if (!Number.isSafeInteger(payload?.seq) || payload.seq <= p.rx || !payload.data) return;
    p.rx = payload.seq;
    p.last = Date.now();
    receive(m.from,payload.data);
  });
  function expire() {
    for (const [peer,c] of challenges) if (Date.now()-c.at > 12000) challenges.delete(peer);
    for (const [peer,p] of peers) if (Date.now()-p.last > 22000) peers.delete(peer);
  }
  return {publish, expire, forget:peer=>peers.delete(peer), stop};
}

module.exports = { channel, validCode, generateCode, rateLimit, busy, limited };
