import payments from '../src/crypto-pay.js';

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
      if (Number(request.headers.get('Content-Length') || Infinity)>512)
        return new Response(null,{status:413});
      const order = await request.json();
      const limiter = order?.id == null ? env.CREATE_LIMIT : env.STATUS_LIMIT;
      const {success} = await limiter.limit({key:request.headers.get('CF-Connecting-IP') || 'unknown'});
      if (!success) return new Response(null,{status:429});
      const result = await payments.transact(order,{token:env.BLISS_CRYPTOBOT_TOKEN});
      return Response.json(result,{headers:{'Cache-Control':'no-store'}});
    } catch {
      return new Response(null,{status:400});
    }
  }
};
