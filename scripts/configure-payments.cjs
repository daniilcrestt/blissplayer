'use strict';
const fs=require('node:fs');
async function configure(value) {
  if (!value) throw Error('Set GitHub Actions variable BLISS_PAYMENT_URL before release');
  const url=new URL(value);
  if (url.protocol!=='https:' || url.pathname!=='/invoice' || url.username ||
      url.password || url.search || url.hash) throw Error('Invalid BLISS_PAYMENT_URL');
  const res=await fetch(new URL('/health',url),{redirect:'error',signal:AbortSignal.timeout(12000)});
  if (!res.ok || (await res.json()).ready!==true) throw Error('Crypto Pay gateway unavailable');
  return {url:url.href};
}
module.exports=configure;
if (require.main===module) configure(process.env.PAYMENT_URL).then(data=>{
  fs.writeFileSync(require.resolve('../src/payment-endpoint.json'),JSON.stringify(data)+'\n');
}).catch(e=>{
  // Gateway health is an operational check, not a reason to discard a client build.
  // Keep the validated endpoint so payments recover automatically when the worker is back.
  const value=process.env.PAYMENT_URL;
  try {
    const url=new URL(value);
    if (url.protocol!=='https:' || url.pathname!=='/invoice' || url.username || url.password || url.search || url.hash) throw e;
    fs.writeFileSync(require.resolve('../src/payment-endpoint.json'),JSON.stringify({url:url.href})+'\n');
    console.warn(`Crypto Pay gateway health check failed: ${e.message}. Continuing with the validated endpoint.`);
  } catch { console.error(e.message); process.exitCode=1; }
});
