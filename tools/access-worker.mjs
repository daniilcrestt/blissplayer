import policy from '../src/access-policy.js';
import pins from '../src/lyric-pin.js';

const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
async function identify(url,token) {
  if (!token) throw Error();
  const r=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'manual',signal:AbortSignal.timeout(8000)});
  if (!r.ok) throw Error();
  return r.json();
}
export default {
  async fetch(request,env) {
    if (request.method==='GET' && new URL(request.url).pathname==='/health') {
      if (!policy.validId(env.OWNER_ID) || !env.ACCESS || !env.LIMIT) return reply({ready:false},503);
      const check=await env.LIMIT.limit({key:'health:'+ (request.headers.get('CF-Connecting-IP')||'unknown')});
      if (!check.success) return reply({},429);
      return env.ACCESS.get(env.ACCESS.idFromName('bliss')).fetch('https://internal/health');
    }
    const path=new URL(request.url).pathname;
    if(request.method==='GET' && path.startsWith('/lyrics/')) {
      if(!pins.validTrack(path.slice(8))) return reply({},400);
      const rate=await env.LIMIT.limit({key:'lyrics:'+(request.headers.get('CF-Connecting-IP')||'unknown')});
      if(!rate.success) return reply({},429);
      return env.ACCESS.get(env.ACCESS.idFromName('bliss')).fetch('https://internal'+path);
    }
    if (request.method!=='POST'||path!=='/access') return reply({},404);
    if (!policy.validId(env.OWNER_ID)) return reply({},503);
    const {success}=await env.LIMIT.limit({key:request.headers.get('CF-Connecting-IP')||'unknown'});
    if (!success) return reply({},429);
    try {
      const size=Number(request.headers.get('Content-Length')||Infinity);
      if (size>1048576) return reply({},413);
      const input=await request.json();
      const library=['libraryRead','libraryWrite'].includes(input.action);
      if(size>(input.action==='pinLyrics'?96000:2048) && input.action!=='libraryWrite') return reply({},413);
      const discord=await identify('https://discord.com/api/users/@me',request.headers.get('X-Discord'));
      const actor=discord.id;
      if (!policy.validId(actor)) return reply({},403);
      if (!['self','logoutAll'].includes(input.action) && !library) {
        const yt=await identify('https://www.googleapis.com/youtube/v3/channels?part=id&mine=true&maxResults=1',request.headers.get('X-YouTube'));
        if (!yt.items?.[0]?.id) return reply({},403);
      }
      const db=env.ACCESS.get(env.ACCESS.idFromName('bliss'));
      const epoch=request.headers.get('X-Bliss-Epoch');
      return db.fetch('https://internal/',{method:'POST',body:JSON.stringify({actor,input,epoch})});
    } catch { return reply({error:'Не удалось подтвердить Discord или YouTube'},403); }
  }
};

export class Access {
  constructor(ctx,env) { this.storage=ctx.storage; this.owner=env.OWNER_ID; }
  async fetch(request) {
    if (request.method==='GET' && new URL(request.url).pathname==='/health') {
      await this.storage.get('health');
      return reply({service:'bliss-access',version:1,ready:true});
    }
    if(request.method==='GET') {
      const id=new URL(request.url).pathname.slice(8);
      if(!pins.validTrack(id)) return reply({},400);
      return reply(await this.storage.get('lyrics:'+id) || null);
    }
    const {actor,input,epoch}=await request.json();
    const sessionKey='epoch:'+actor;
    const current=await this.storage.get(sessionKey)||0;
    if (epoch!=null && epoch!==String(current)) return reply({revoked:true},401);
    if (input.action==='logoutAll') {
      if (epoch!==String(current)) return reply({},403);
      await this.storage.put(sessionKey,current+1);
      return reply({revoked:true});
    }
    if(['libraryRead','libraryWrite'].includes(input.action)){
      const key='library:'+actor;
      const result=await this.storage.transaction(async tx=>{
        if(policy.blocked(await tx.get(actor))) return {status:403};
        const version=await tx.get(key)||0;
        if(input.action==='libraryRead') return {version,data:version?await tx.get(key+':data'):null};
        if(input.version!==version) return {status:409};
        const d=input.data;
        if(!d?.settings || !['likes','history','playlists'].every(k=>Array.isArray(d[k]))) return {status:400};
        await tx.put(key+':data',d);
        await tx.put(key,version+1);
        return {version:version+1};
      });
      return reply(result,result.status||200);
    }
    if(input.action==='pinLyrics') {
      try {
        const synced=pins.validate(input.track,input.lines);
        const revision=Date.now();
        const saved=await this.storage.transaction(async tx=>{
          const account=await tx.get(actor);
          if(policy.blocked(account) || (actor!==this.owner && account?.admin!==true)) return false;
          await tx.put('lyrics:'+input.track,{synced,revision});
          return true;
        });
        return saved?reply({revision}):reply({error:'Нет прав администратора'},403);
      } catch { return reply({error:'Не удалось сохранить текст. Проверьте тайминги.'},400); }
    }
    if (input.action==='self') {
      const {history,...row}=await this.storage.get(actor)||{};
      return reply({id:actor,row,owner:actor===this.owner,epoch:current});
    }
    if (!policy.validId(input.target)) return reply({},400);
    try {
      const row=await this.storage.transaction(async tx=>{
        const entries=await tx.get([...new Set([actor,input.target])]);
        const next=policy.change(Object.fromEntries(entries),this.owner,actor,input);
        if (input.action!=='lookup') await tx.put(input.target,next);
        return next;
      });
      return reply({id:input.target,row,owner:input.target===this.owner});
    } catch (e) { return reply({error:e.message},403); }
  }
}
