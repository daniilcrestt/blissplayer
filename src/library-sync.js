'use strict';
const crypto=require('node:crypto');
const fields=['likes','history','playlists','settings','remote','pinned'];
const safeUrl=(u,hosts)=>{
  try {
    const url=new URL(u);
    return url.protocol==='https:' && !url.username && !url.password &&
      hosts.some(h=>url.hostname===h || url.hostname.endsWith('.'+h)) ? url.href:'';
  } catch {return '';}
};
function tracks(items) {
  return items.filter(t=>!t.path && /^(yt:[\w-]{11}|sc:\d{1,20})$/.test(t.id)).map(t=>({
    id:t.id,source:t.id.split(':')[0],title:String(t.title||''),artist:String(t.artist||''),
    duration:Number(t.duration)||0,cover:safeUrl(t.cover,['ytimg.com','sndcdn.com','ggpht.com']),
    url:safeUrl(t.url,['youtube.com','youtu.be','soundcloud.com'])
  }));
}
function snapshot(s) {
  const settings={};
  for(const k of ['theme','accent','autoWave','playbackRate','djFade','djLevel','djTempo','coverAccent','wallOpacity'])
    if(['string','number','boolean'].includes(typeof s.settings[k])) settings[k]=s.settings[k];
  return {likes:tracks(s.likes),history:tracks(s.history),playlists:s.playlists.map(p=>{
    if(!/^[\w-]{1,100}$/.test(p.id)) throw Error('Некорректный ID плейлиста');
    const pl={id:p.id,name:String(p.name||''),folder:p.folder?String(p.folder):null,tracks:tracks(p.tracks||[])};
    if(p.smart) pl.smart={type:String(p.smart.type),artist:String(p.smart.artist||'')};
    return pl;
  }),settings};
}
function restore(s,remote){
  const data=snapshot(remote);
  const local=a=>a.filter(t=>t.source==='local'||t.path);
  for(const k of ['likes','history']) data[k].push(...local(s[k]));
  for(const p of s.playlists){
    const keep=local(p.tracks||[]);
    if(!keep.length) continue;
    const match=data.playlists.find(x=>x.id===p.id);
    if(match) match.tracks.push(...keep);
    else data.playlists.push({...p,tracks:keep});
  }
  Object.assign(s,data,{settings:{...s.settings,...data.settings}});
}
const digest=s=>crypto.createHash('sha256').update(JSON.stringify(snapshot(s))).digest('hex');
function createSync(store,request,save){
  const id=()=>store.discord?.user?.id || 'guest';
  let controller, busy=false;
  const metadata=()=> (store.cloudState??={})[id()]??={};
  function cancel(){controller?.abort(); controller=null;busy=false;}
  function select(next,defaults){
    cancel();
    const slots=store.librarySlots??={};
    slots[id()]=structuredClone(Object.fromEntries(fields.map(k=>[k,store[k]])));
    const target=slots[next] || Object.values(store.profiles||{}).find(p=>p.discord?.user?.id===next);
    for(const k of fields) store[k]=structuredClone(target?.[k]??defaults[k]);
  }
  async function sync(mode='auto'){
    if(mode==='off'){cancel();metadata().enabled=false;save();return 'Отключено';}
    if(id()==='guest') throw Error('Войдите через Discord');
    const meta=metadata();
    if(busy || (mode==='auto' && !meta.enabled)) return;
    busy=true;
    const job=controller=new AbortController();
    const check=()=>{if(job!==controller||job.signal.aborted) throw Error('Сеанс изменился');};
    try {
      const start=digest(store);
      const remote=await request({action:'libraryRead'},job.signal);
      check();
      const dirty=meta.hash!==start;
      if(mode==='auto' && remote.version!==meta.version && dirty){
        meta.enabled=false;save();return 'Конфликт изменений. Выберите версию в настройках';
      }
      if(mode==='download'||(mode==='auto' && remote.version!==meta.version)){
        if(!remote.version) throw Error('В облаке пока нет библиотеки');
        if(digest(store)!==start) throw Error('Библиотека изменилась, повторите загрузку');
        restore(store,remote.data);
        meta.hash=digest(store);meta.version=remote.version;
      } else if(mode==='upload'||dirty){
        if(digest(store)!==start) throw Error('Библиотека изменилась, повторите синхронизацию');
        const result=await request({action:'libraryWrite',version:remote.version,data:snapshot(store)},job.signal);
        check();meta.hash=start;meta.version=result.version;
      } else return;
      meta.enabled=true;save();return 'Библиотека синхронизирована';
    } finally {if(controller===job) busy=false;}
  }
  return {select,cancel,sync,id,enabled:()=>!!metadata().enabled};
}
module.exports={snapshot,restore,createSync};
