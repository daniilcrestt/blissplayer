'use strict';
const fs=require('node:fs');
const url=new URL(process.env.BLISS_ACCESS_URL);
if(url.protocol!=='https:' || url.pathname!=='/access' || url.username ||
   url.password || url.search || url.hash) throw Error('Expected trusted HTTPS /access endpoint');
async function configure() {
  const res=await fetch(new URL('/health',url),{redirect:'error',signal:AbortSignal.timeout(12000)});
  if (!res.ok) throw Error('Access server unavailable');
  const status=await res.json();
  if (status.service!=='bliss-access' || status.version!==1 || status.ready!==true)
    throw Error('Unexpected access service');
  fs.writeFileSync(require.resolve('../src/access-endpoint.json'),JSON.stringify({url:url.href})+'\n');
  console.log('Bliss access endpoint verified');
}
configure().catch(e=>{console.error(e.message);process.exitCode=1;});
