import policy from '../src/access-policy.js';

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
    if (request.method!=='POST'||new URL(request.url).pathname!=='/access') return reply({},404);
    if (!policy.validId(env.OWNER_ID)) return reply({},503);
    const {success}=await env.LIMIT.limit({key:request.headers.get('CF-Connecting-IP')||'unknown'});
    if (!success) return reply({},429);
    try {
      if (Number(request.headers.get('Content-Length')||Infinity)>2048) return reply({},413);
      const input=await request.json();
      const discord=await identify('https://discord.com/api/users/@me',request.headers.get('X-Discord'));
      const actor=discord.id;
      if (!policy.validId(actor)) return reply({},403);
      if (input.action!=='self') {
        const yt=await identify('https://www.googleapis.com/youtube/v3/channels?part=id&mine=true&maxResults=1',request.headers.get('X-YouTube'));
        if (!yt.items?.[0]?.id) return reply({},403);
      }
      const db=env.ACCESS.get(env.ACCESS.idFromName('bliss'));
      return db.fetch('https://internal/',{method:'POST',body:JSON.stringify({actor,input})});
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
    const {actor,input}=await request.json();
    if (input.action==='self') {
      const {history,...row}=await this.storage.get(actor)||{};
      return reply({id:actor,row,owner:actor===this.owner});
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
