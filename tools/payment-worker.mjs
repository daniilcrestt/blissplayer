import payments from '../src/crypto-pay.js';
import premium from '../src/premium.js';
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const encode=s=>new TextEncoder().encode(s);
export async function issue(order,result,env) {
  const key=await crypto.subtle.importKey('pkcs8',bytes(env.BLISS_PREMIUM_PRIVATE_KEY),'Ed25519',false,['sign']);
  const pub=await crypto.subtle.importKey('raw',bytes(env.BLISS_PREMIUM_PUBLIC_KEY),'Ed25519',false,['verify']);
  if (!order.id) {
    const probe=encode('bliss-key-check');
    if (!await crypto.subtle.verify('Ed25519',pub,await crypto.subtle.sign('Ed25519',key,probe),probe)) throw Error();
    return {...result,signed:true};
  }
  if (!result.paid) return result;
  const since=result.paidAt;
  if (!Number.isSafeInteger(since)||since>Date.now()+300000) throw Error();
  let previous;
  const p=order.previous;
  if (p) {
    if (!await crypto.subtle.verify('Ed25519',pub,bytes(p.signature),encode(p.data))) throw Error();
    const old=JSON.parse(p.data);
    if (old.kind!=='bliss-premium-v1'||old.subject!==order.subject||old.since>=since||old.id===result.id) throw Error();
    previous={active:true,accountId:order.subject,hwid:'signed',expiresAt:old.expiresAt};
  }
  const {expiresAt}=premium.extend(previous,order.plan,order.subject,'signed',result.id,since);
  const data=JSON.stringify({kind:'bliss-premium-v1',subject:order.subject,plan:order.plan,id:result.id,since,expiresAt});
  const signature=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('Ed25519',key,encode(data)))));
  return {id:result.id,paid:true,receipt:{data,signature}};
}

export default {
  async fetch(request, env) {
    if (request.method==='GET' && new URL(request.url).pathname==='/health') {
      const {success}=await env.CREATE_LIMIT.limit({key:request.headers.get('CF-Connecting-IP') || 'unknown'});
      if (!success || !env.BLISS_CRYPTOBOT_TOKEN) return new Response(null,{status:503});
      try {
        const res=await fetch('https://pay.crypt.bot/api/getMe',{
          headers:{'Crypto-Pay-API-Token':env.BLISS_CRYPTOBOT_TOKEN},redirect:'manual',signal:AbortSignal.timeout(8000)
        });
        const data=await res.json().catch(()=>null);
        const ready=res.ok && data?.ok===true;
        return Response.json({ready,...(!ready ? {status:res.status} : {})},{headers:{'Cache-Control':'no-store'}});
      } catch {
        return Response.json({ready:false,status:502},{status:502});
      }
    }
    if (request.method!=='POST' || new URL(request.url).pathname!=='/invoice')
      return new Response(null,{status:404});
    if (!env.BLISS_CRYPTOBOT_TOKEN) return new Response(null,{status:503});
    try {
      if (Number(request.headers.get('Content-Length') || Infinity)>2048)
        return new Response(null,{status:413});
      const order = await request.json();
      const limiter = order?.id == null ? env.CREATE_LIMIT : env.STATUS_LIMIT;
      const {success} = await limiter.limit({key:request.headers.get('CF-Connecting-IP') || 'unknown'});
      if (!success) return new Response(null,{status:429});
      const result = await payments.transact(order,{token:env.BLISS_CRYPTOBOT_TOKEN});
      const body=order.subject?await issue(order,result,env):result;
      return Response.json(body,{headers:{'Cache-Control':'no-store'}});
    } catch {
      return new Response(null,{status:400});
    }
  }
};
