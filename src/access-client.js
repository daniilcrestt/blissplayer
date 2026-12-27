'use strict';
const policy=require('./access-policy');
const pins=require('./lyric-pin');
const {url}=require('./access-endpoint.json');

function createClient(store,accessToken,save,notify,onRevoke) {
  let checkedId='', lastCheck=0, pending;
  const id=()=>store.discord?.user?.id;
  const row=()=>id() && store.accessRecord?.id===id() ? store.accessRecord.row : {};
  const banned=()=>policy.blocked(row());
  const delegated=()=>!!url && checkedId===id() && Date.now()-lastCheck<90000 && row().admin===true && !banned();
  async function request(input,signal) {
    if (!url) throw Error('Сервер прав не подключён к сборке');
    const endpoint=new URL(url);
    if (endpoint.protocol!=='https:' || endpoint.pathname!=='/access') throw Error('Неверный адрес сервера');
    const discord=store.discord, google=store.google;
    if (!discord) throw Error('Войдите через Discord');
    const headers={'Content-Type':'application/json','X-Discord':await accessToken('discord')};
    const library=['libraryRead','libraryWrite'].includes(input.action);
    if (!['self','logoutAll'].includes(input.action) && !library) headers['X-YouTube']=await accessToken('google');
    if (discord.sessionEpoch!=null) headers['X-Bliss-Epoch']=String(discord.sessionEpoch);
    const check=()=>{
      if (discord!==store.discord || google!==store.google) throw Error('Аккаунт изменился');
    };
    check();
    const res=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify(input),
      redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(12000)});
    if(res.status===413) throw Error('Библиотека превышает 1 МБ');
    if(res.status===409) throw Error('Библиотека изменена на другом устройстве');
    const result=await res.json();
    check();
    if (res.status===401 && result.revoked) {onRevoke?.();throw Error('Сессия завершена');}
    if (!res.ok) throw Error(result.error||'Сервер отклонил запрос');
    if (input.action==='logoutAll' && result.revoked===true) return result;
    if (input.action==='self' && result.id===id() && Number.isSafeInteger(result.epoch) && discord.sessionEpoch==null) {
      discord.sessionEpoch=result.epoch;
      const bundle=store.profiles?.['discord:'+id()];
      if (bundle?.discord) bundle.discord.sessionEpoch=result.epoch;
      save();
    }
    if(library && Number.isSafeInteger(result.version)) return result;
    if(input.action==='pinLyrics' && Number.isSafeInteger(result.revision)) return result;
    if (result.id!==(input.action==='self'?id():input.target) || !result.row)
      throw Error('Несовпадение Discord ID');
    return result;
  }
  async function refresh() {
    if (!url || !id()) return;
    if (pending?.session===store.discord) return pending.promise;
    const session=store.discord;
    const promise=request({action:'self'}).then(result=>{
      if (session!==store.discord) return;
      const changed=JSON.stringify(store.accessRecord)!==JSON.stringify(result);
      const wasAdmin=delegated();
      checkedId=result.id;
      lastCheck=Date.now();
      if (changed) { store.accessRecord=result; save(); }
      if (changed || wasAdmin!==delegated()) notify();
    }).finally(()=>{ if (pending?.session===session) pending=null; });
    pending={session,promise};
    return promise;
  }
  function guard() { if (banned()) throw Error('Аккаунт заблокирован'); }
  async function pinned(id) {
    if(!url || !pins.validTrack(id)) return null;
    try {
      const res=await fetch(new URL('/lyrics/'+id,url),{redirect:'error',signal:AbortSignal.timeout(2500)});
      const data=res.ok && await res.json();
      if(data?.revision) return {synced:pins.validate(id,data.synced),revision:data.revision,source:'Закреплено'};
    } catch { /* Offline: retain normal lyric lookup. */ }
    return null;
  }
  return {refresh,request,row,banned,guard,delegated,pinned,configured:!!url};
}
module.exports={createClient};
