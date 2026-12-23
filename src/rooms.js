'use strict';
const crypto = require('node:crypto');
const mqtt = require('mqtt');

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
  return { id:t.id, source:t.source, title:String(t.title || '').slice(0,180),
    artist:String(t.artist || '').slice(0,100), duration:Number(t.duration) || 0, url, cover };
}

function snapshot(s) {
  if (!Array.isArray(s?.queue)) return null;
  const at = s.queue.findIndex(t => t?.id === s.currentId);
  const queue = s.queue.slice(Math.max(0, at-10), Math.max(0, at-10)+60).map(sharedTrack).filter(Boolean);
  const index = queue.findIndex(t => t.id === s.currentId);
  return {queue, index, currentId:queue[index]?.id || null, playing:index >= 0 && s.playing === true,
    pos:Math.max(0, Number(s.pos) || 0), at:Date.now()};
}

function openRoom({code, host, name, notify, timeout=15000}) {
  const key = Buffer.from(code,'base64url');
  if (key.length !== 16 || key.toString('base64url') !== code) throw Error('Неверный код комнаты');
  const topic = 'bliss/v1/' + crypto.createHash('sha256').update(key).digest('hex');
  const me = {id:crypto.randomUUID(), name:String(name || 'Гость').slice(0,60)};
  const members = new Map([[me.id, me]]);
  const seen = new Map();
  const client = mqtt.connect('wss://broker.hivemq.com:8884/mqtt', {
    reconnectPeriod:0, connectTimeout:9000, keepalive:15, queueQoSZero:false
  });
  let active=false, closed=false, lastHost=Date.now(), hostId, lastSeq=0, seq=0, latest;
  let resolve, reject;
  const ready = new Promise((ok,fail)=>{resolve=ok; reject=fail;});
  const info = () => ({code, role:host?'host':'guest', meId:me.id, members:[...members.values()], state:latest});
  function send(type, data={}) {
    if (closed || !client.connected) return false;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-128-gcm', key, iv);
    const body = cipher.update(JSON.stringify({type,from:me.id,ts:Date.now(),seq:++seq,...data}));
    client.publish(topic, Buffer.concat([iv,body,cipher.final(),cipher.getAuthTag()]));
    return true;
  }
  function finish(message) {
    if (closed) return;
    closed=true;
    clearTimeout(deadline);
    clearInterval(pulse);
    client.end(!!message);
    if (!active) reject(Error(message));
    else if (message) notify({__closed:message});
  }
  function connected() {
    if (active) return;
    active=true;
    clearTimeout(deadline);
    resolve(info());
  }
  const roster = () => send('roster',{members:[...members.values()],state:latest});
  const changed = () => notify({__membersOnly:true,members:[...members.values()]});
  const deadline=setTimeout(()=>finish('Нет ответа от комнаты. Проверьте код и подключение создателя.'),timeout);
  const pulse=setInterval(()=>{
    if (!active) return;
    if (!host) {
      if (Date.now()-lastHost>22000) return finish('Связь с создателем потеряна');
      send('ping',{member:me});
    } else {
      for (const [id,time] of seen) if (Date.now()-time>22000) {
        seen.delete(id); members.delete(id); changed();
      }
      send('heartbeat',{members:[...members.values()]});
    }
  },5000);
  client.on('error',()=>finish('Сервер комнат недоступен'));
  client.on('close',()=>finish('Соединение с комнатой закрыто'));
  client.on('connect',()=>client.subscribe(topic,(err,grants)=>{
    if (err || grants?.[0]?.qos===128) return finish('Не удалось подключиться к комнате');
    if (host) connected();
    else send('join',{member:me});
  }));
  client.on('message',(channel,buf)=>{
    if (closed || channel!==topic || buf.length<29 || buf.length>110000) return;
    let m;
    try {
      const cipher=crypto.createDecipheriv('aes-128-gcm',key,buf.subarray(0,12));
      cipher.setAuthTag(buf.subarray(-16));
      m=JSON.parse(Buffer.concat([cipher.update(buf.subarray(12,-16)),cipher.final()]));
    } catch { return; }
    if (!m?.from || m.from===me.id || Math.abs(Date.now()-m.ts)>120000) return;
    if (host) {
      if (m.type==='leave' && members.delete(m.from)) {
        seen.delete(m.from); changed(); roster();
      } else if (['join','ping'].includes(m.type) && m.member?.id===m.from) {
        const fresh=!members.has(m.from);
        if (fresh && members.size>=32) return;
        seen.set(m.from,Date.now());
        members.set(m.from,{id:m.from,name:String(m.member.name).slice(0,60)});
        if (fresh || m.type==='join') { changed(); roster(); }
      }
      return;
    }
    if (!active) {
      if (m.type!=='roster' || !Array.isArray(m.members) || !m.members.some(x=>x?.id===me.id)) return;
      hostId=m.from;
    }
    if (m.from!==hostId || m.seq<=lastSeq) return;
    lastSeq=m.seq;
    lastHost=Date.now();
    if (m.type==='end') return finish('Создатель закрыл комнату');
    if (Array.isArray(m.members)) {
      const before=JSON.stringify([...members.values()]);
      members.clear();
      for (const x of m.members.slice(0,32)) if (x?.id) members.set(x.id,{id:x.id,name:String(x.name).slice(0,60)});
      if (active && before!==JSON.stringify([...members.values()])) changed();
    }
    if (m.state) {
      latest=snapshot(m.state);
      if (active && latest) notify(latest);
    }
    connected();
  });
  return {ready, info, publish(s) {
    if (!active || !host || !(latest=snapshot(s))) return false;
    return send('state',{state:latest});
  }, close(){
    send(host?'end':'leave');
    finish('');
  }};
}
module.exports={openRoom, snapshot};
