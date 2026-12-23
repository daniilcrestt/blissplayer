/* Мобильный порт комнат совместного прослушивания (src/room-channel.js + src/rooms.js):
   тот же протокол bliss/v2 — SRP-рукопожатие пары и AES-256-GCM пакеты через MQTT,
   поэтому телефон и десктоп заходят в одни комнаты. Отличия только в транспорте крипты:
   Node crypto/Buffer заменены на WebCrypto, SRP грузится лениво из vendor-бандла. */
(function () {
  'use strict';
  const enc = new TextEncoder(), dec = new TextDecoder();
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz';
  const validCode = code => typeof code === 'string' && /^[a-zA-Z0-9]{6}$/.test(code);
  function generateCode() {
    const a = new Uint8Array(6);
    crypto.getRandomValues(a);
    return Array.from(a, b => alphabet[b % alphabet.length]).join('');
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
  const isHex = (v, n) => typeof v === 'string' && v.length === n && /^[a-f0-9]+$/i.test(v);
  const isId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);

  const hexToBytes = h => {
    const a = new Uint8Array(h.length / 2);
    for (let i = 0; i < a.length; i++) a[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
    return a;
  };
  const bytesToB64 = b => {
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const b64ToBytes = s => {
    const bin = atob(s);
    const a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  };
  const randomBytes = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; };
  async function aesKey(raw) {
    return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }
  const clientSRP = () => window.__srpRequire('srp/client');
  const serverSRP = () => window.__srpRequire('srp/server');

  function channel({ host, code, id, url, connected, receive, fail }) {
    const mqtt = window.mqtt;
    if (!mqtt) throw new Error('MQTT недоступен в этой сборке');
    const topic = 'bliss/v2/' + code.slice(0, 2);
    const broker = mqtt.connect(url || 'wss://broker.hivemq.com:8884/mqtt', {
      reconnectPeriod: 0, connectTimeout: 9000, keepalive: 15, queueQoSZero: false
    });
    const allow = rateLimit(10);
    const challenges = new Map();
    const peers = new Map();
    let stopped = false, claimed = false, echo = false, owner;
    let claimTimer, retryTimer, presence;
    const ephemeral = host ? null : clientSRP().generateEphemeral();
    let session;

    function send(type, to, fields = {}) {
      if (stopped || !broker.connected) return;
      broker.publish(topic, JSON.stringify({ type, from: id, to, ...fields }));
    }
    function stop(force) {
      if (stopped) return;
      stopped = true;
      clearTimeout(claimTimer);
      clearTimeout(retryTimer);
      clearInterval(presence);
      peers.clear();
      challenges.clear();
      try { broker.end(force); } catch {}
    }
    function error(message) {
      if (stopped) return;
      stop(true);
      fail(message);
    }
    function start() {
      if (!host) {
        send('hello', null, { A: ephemeral.public });
        return;
      }
      send('probe');
      retryTimer = setTimeout(() => send('probe'), 800);
      claimTimer = setTimeout(() => {
        if (!echo) return error('Не удалось подключиться к серверу комнат');
        claimed = true;
        send('owner');
        presence = setInterval(() => send('owner'), 6000);
        connected();
      }, 2200);
    }
    function addPeer(peer, keyHex) {
      const kb = hexToBytes(keyHex);
      peers.set(peer, { keyPromise: aesKey(kb), tx: 0, rx: 0, last: Date.now(), chain: Promise.resolve() });
    }
    function handshake(m) {
      if (host) {
        if (m.type === 'probe') {
          if (claimed || id < m.from) send('busy', m.from);
          else error(busy);
          return;
        }
        if (m.type === 'busy' && !claimed) return error(busy);
        if (m.type === 'owner') {
          if (!claimed || m.from < id) error(busy);
          else send('busy', m.from);
          return;
        }
        if (!claimed || peers.has(m.from)) return;
        if (m.type === 'hello' && isHex(m.A, 512)) {
          if (challenges.has(m.from)) return;
          if (peers.size >= 31 || !allow()) return send('limit', m.from);
          const salt = clientSRP().generateSalt();
          const username = topic + '/' + id + '/' + m.from;
          const verifier = clientSRP().deriveVerifier(clientSRP().derivePrivateKey(salt, username, code));
          const pair = serverSRP().generateEphemeral(verifier);
          challenges.set(m.from, { salt, username, verifier, pair, A: m.A, at: Date.now() });
          send('challenge', m.from, { salt, B: pair.public });
        } else if (m.type === 'proof' && m.to === id && challenges.has(m.from)) {
          const c = challenges.get(m.from);
          challenges.delete(m.from);
          if (Date.now() - c.at > 12000 || !isHex(m.proof, 64) || peers.size >= 31) return;
          try {
            const result = serverSRP().deriveSession(c.pair.secret, c.A, c.salt, c.username, c.verifier, m.proof);
            addPeer(m.from, result.key);
            send('verified', m.from, { proof: result.proof });
          } catch { send('denied', m.from); }
        }
      } else if (m.to === id && !peers.size) {
        if (m.type === 'limit') return error(limited);
        if (!owner && m.type === 'challenge' && isHex(m.B, 512) && isHex(m.salt, 64)) {
          owner = m.from;
          const username = topic + '/' + owner + '/' + id;
          const privateKey = clientSRP().derivePrivateKey(m.salt, username, code);
          session = clientSRP().deriveSession(ephemeral.secret, m.B, m.salt, username, privateKey);
          send('proof', owner, { proof: session.proof });
        } else if (owner === m.from && m.type === 'denied') error(invalid);
        else if (owner === m.from && m.type === 'verified' && isHex(m.proof, 64)) {
          clientSRP().verifySession(ephemeral.public, session, m.proof);
          addPeer(owner, session.key);
          connected();
        }
      }
    }
    function publish(data) {
      if (stopped || !broker.connected || (!claimed && !peers.size)) return false;
      for (const [to, p] of peers) {
        const seq = ++p.tx;
        const bodyStr = JSON.stringify({ data, seq });
        p.chain = p.chain.then(async () => {
          try {
            const iv = randomBytes(12);
            const key = await p.keyPromise;
            const ct = new Uint8Array(await crypto.subtle.encrypt(
              { name: 'AES-GCM', iv, additionalData: enc.encode(id + '/' + to) }, key, enc.encode(bodyStr)));
            const packet = new Uint8Array(12 + ct.length);
            packet.set(iv, 0);
            packet.set(ct, 12);
            send('data', to, { body: bytesToB64(packet) });
          } catch {}
        });
      }
      return true;
    }
    broker.on('error', () => error('Сервер комнат недоступен'));
    broker.on('close', () => error('Связь с сервером комнат потеряна'));
    broker.on('connect', () => broker.subscribe(topic, (err, grants) => {
      if (err || grants?.[0]?.qos === 128) return error('Сервер комнат недоступен');
      if (!stopped) start();
    }));
    broker.on('message', (name, raw, packet) => {
      if (stopped || name !== topic || packet.retain || raw.length > 180000) return;
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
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
      (async () => {
        let payload;
        try {
          const packet = b64ToBytes(m.body);
          const key = await p.keyPromise;
          const plain = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: packet.subarray(0, 12), additionalData: enc.encode(m.from + '/' + id) },
            key, packet.subarray(12));
          payload = JSON.parse(dec.decode(plain));
        } catch { return; }
        if (!Number.isSafeInteger(payload?.seq) || payload.seq <= p.rx || !payload.data) return;
        p.rx = payload.seq;
        p.last = Date.now();
        receive(m.from, payload.data);
      })();
    });
    function expire() {
      for (const [peer, c] of challenges) if (Date.now() - c.at > 12000) challenges.delete(peer);
      for (const [peer, p] of peers) if (Date.now() - p.last > 22000) peers.delete(peer);
    }
    return { publish, expire, forget: peer => peers.delete(peer), stop };
  }

  function sharedTrack(t) {
    if (!t || typeof t.id !== 'string') return null;
    let url, cover = '';
    if (t.source === 'yt' && /^yt:[\w-]{11}$/.test(t.id)) {
      url = 'https://www.youtube.com/watch?v=' + t.id.slice(3);
      cover = 'https://i.ytimg.com/vi/' + t.id.slice(3) + '/hqdefault.jpg';
    } else if (t.source === 'sc' && /^sc:\d+$/.test(t.id)) {
      if (!/^https:\/\/(?:www\.|m\.)?soundcloud\.com\/[\w-]+\/[\w-]+\/?(?:\?|$)/i.test(t.url)) return null;
      url = t.url.split('?')[0];
      if (/^https:\/\/[\w-]+\.sndcdn\.com\/[\w.-]+$/.test(t.cover)) cover = t.cover;
    } else return null;
    return {
      id: t.id, source: t.source, title: String(t.title || '').slice(0, 180),
      artist: String(t.artist || '').slice(0, 100), duration: Number(t.duration) || 0, url, cover
    };
  }

  function snapshot(s) {
    if (!Array.isArray(s?.queue)) return null;
    const at = Number.isInteger(s.index) && s.queue[s.index]?.id === s.currentId
      ? s.index : s.queue.findIndex(t => t?.id === s.currentId);
    const start = Math.max(0, at - 10);
    const tracks = s.queue.slice(start, start + 60).map(sharedTrack);
    const queue = tracks.filter(Boolean);
    const index = queue.indexOf(tracks[at - start]);
    return {
      queue, index, currentId: queue[index]?.id || null, playing: index >= 0 && s.playing === true,
      pos: Math.max(0, Number(s.pos) || 0), at: Date.now()
    };
  }

  function openRoom({ code, host, name, notify, url, timeout = 16000 }) {
    if (!validCode(code)) throw Error('Код должен содержать 6 латинских букв или цифр');
    const me = { id: crypto.randomUUID(), name: String(name || 'Гость').slice(0, 60) };
    const members = new Map([[me.id, me]]);
    const seen = new Map();
    let active = false, closed = false, lastHost = Date.now(), latest;
    let resolve, reject;
    const ready = new Promise((ok, fail) => { resolve = ok; reject = fail; });
    const info = () => ({ code, role: host ? 'host' : 'guest', meId: me.id, members: [...members.values()], state: latest });
    function finish(message) {
      if (closed) return;
      closed = true;
      clearTimeout(deadline);
      clearInterval(pulse);
      link.stop(!!message);
      if (!active) reject(Error(message || 'Подключение отменено'));
      else if (message) notify({ __closed: message });
    }
    function connected() {
      if (active || closed) return;
      active = true;
      clearTimeout(deadline);
      resolve(info());
    }
    const roster = () => link.publish({ type: 'roster', members: [...members.values()], state: latest });
    const changed = () => notify({ __membersOnly: true, members: [...members.values()] });
    const link = channel({
      host, code, id: me.id, url, fail: finish, receive, connected() {
        if (host) connected();
        else link.publish({ type: 'join', name: me.name });
      }
    });
    const deadline = setTimeout(() => finish('Нет ответа от комнаты. Проверьте код и подключение создателя.'), timeout);
    const pulse = setInterval(() => {
      link.expire();
      if (!active) return;
      if (!host) {
        if (Date.now() - lastHost > 22000) return finish('Связь с создателем потеряна');
        link.publish({ type: 'ping', name: me.name });
      } else {
        let removed = false;
        for (const [id2, time] of seen) if (Date.now() - time > 22000) {
          seen.delete(id2); members.delete(id2); removed = true;
        }
        if (removed) changed();
        link.publish({ type: 'heartbeat', members: [...members.values()] });
      }
    }, 5000);
    function receive(from, m) {
      if (closed) return;
      if (host) {
        if (m.type === 'leave') {
          link.forget(from);
          seen.delete(from);
          if (members.delete(from)) { changed(); roster(); }
        } else if (m.type === 'join' || m.type === 'ping') {
          const fresh = !members.has(from);
          if (fresh && members.size >= 32) return;
          seen.set(from, Date.now());
          members.set(from, { id: from, name: String(m.name || 'Гость').slice(0, 60) });
          if (fresh) { changed(); roster(); }
        }
        return;
      }
      lastHost = Date.now();
      if (m.type === 'end') return finish('Создатель закрыл комнату');
      if (!active && (m.type !== 'roster' || !Array.isArray(m.members) || !m.members.some(x => x?.id === me.id))) return;
      if (Array.isArray(m.members)) {
        const before = JSON.stringify([...members.values()]);
        members.clear();
        for (const x of m.members.slice(0, 32)) if (x?.id) members.set(x.id, { id: x.id, name: String(x.name).slice(0, 60) });
        if (active && before !== JSON.stringify([...members.values()])) changed();
      }
      if (m.state) {
        latest = snapshot(m.state);
        if (active && latest) notify(latest);
      }
      connected();
    }
    return {
      ready, info,
      publish(s) {
        if (!active || !host || !(latest = snapshot(s))) return false;
        return link.publish({ type: 'state', state: latest });
      },
      close() {
        if (closed) return;
        link.publish({ type: host ? 'end' : 'leave' });
        finish('');
      }
    };
  }

  window.__blissRooms = { openRoom, generateCode, validCode, rateLimit, busy, limited };
})();
