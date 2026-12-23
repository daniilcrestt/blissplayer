'use strict';
const crypto = require('node:crypto');
const {channel, validCode} = require('./room-channel');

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
  const at = Number.isInteger(s.index) && s.queue[s.index]?.id === s.currentId
    ? s.index : s.queue.findIndex(t => t?.id === s.currentId);
  const start = Math.max(0, at-10);
  const tracks = s.queue.slice(start, start+60).map(sharedTrack);
  const queue = tracks.filter(Boolean);
  const index = queue.indexOf(tracks[at-start]);
  return {queue, index, currentId:queue[index]?.id || null, playing:index >= 0 && s.playing === true,
    pos:Math.max(0, Number(s.pos) || 0), at:Date.now()};
}

function openRoom({code, host, name, notify, url, timeout=16000}) {
  if (!validCode(code)) throw Error('Код должен содержать 6 латинских букв или цифр');
  const me = {id:crypto.randomUUID(), name:String(name || 'Гость').slice(0,60)};
  const members = new Map([[me.id,me]]);
  const seen = new Map();
  let active=false, closed=false, lastHost=Date.now(), latest;
  let resolve, reject;
  const ready = new Promise((ok,fail)=>{resolve=ok; reject=fail;});
  const info = () => ({code,role:host?'host':'guest',meId:me.id,members:[...members.values()],state:latest});
  function finish(message) {
    if (closed) return;
    closed=true;
    clearTimeout(deadline);
    clearInterval(pulse);
    link.stop(!!message);
    if (!active) reject(Error(message || 'Подключение отменено'));
    else if (message) notify({__closed:message});
  }
  function connected() {
    if (active || closed) return;
    active=true;
    clearTimeout(deadline);
    resolve(info());
  }
  const roster = () => link.publish({type:'roster',members:[...members.values()],state:latest});
  const changed = () => notify({__membersOnly:true,members:[...members.values()]});
  const link=channel({host,code,id:me.id,url,fail:finish,receive,connected() {
    if (host) connected();
    else link.publish({type:'join',name:me.name});
  }});
  const deadline=setTimeout(()=>finish('Нет ответа от комнаты. Проверьте код и подключение создателя.'),timeout);
  const pulse=setInterval(()=>{
    link.expire();
    if (!active) return;
    if (!host) {
      if (Date.now()-lastHost>22000) return finish('Связь с создателем потеряна');
      link.publish({type:'ping',name:me.name});
    } else {
      let removed=false;
      for (const [id,time] of seen) if (Date.now()-time>22000) {
        seen.delete(id); members.delete(id); removed=true;
      }
      if (removed) changed();
      link.publish({type:'heartbeat',members:[...members.values()]});
    }
  },5000);
  function receive(from,m) {
    if (closed) return;
    if (host) {
      if (m.type==='leave') {
        link.forget(from);
        seen.delete(from);
        if (members.delete(from)) { changed(); roster(); }
      } else if (m.type==='join' || m.type==='ping') {
        const fresh=!members.has(from);
        if (fresh && members.size>=32) return;
        seen.set(from,Date.now());
        members.set(from,{id:from,name:String(m.name || 'Гость').slice(0,60)});
        if (fresh) { changed(); roster(); }
      }
      return;
    }
    lastHost=Date.now();
    if (m.type==='end') return finish('Создатель закрыл комнату');
    if (!active && (m.type!=='roster' || !Array.isArray(m.members) || !m.members.some(x=>x?.id===me.id))) return;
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
  }
  return {ready,info,publish(s) {
    if (!active || !host || !(latest=snapshot(s))) return false;
    return link.publish({type:'state',state:latest});
  },close(){
    if (closed) return;
    link.publish({type:host?'end':'leave'});
    finish('');
  }};
}
module.exports={openRoom, snapshot};
