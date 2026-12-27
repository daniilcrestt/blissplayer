'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {SERVICES_URL}=require('../src/service-contract');

function settings(env) {
  const read=name=>{
    const value=env[name]?.trim();
    if(!value) throw Error('Missing GitHub secret: '+name);
    return value;
  };
  const services={},clients={};
  for(const svc of ['discord','google','soundcloud']){
    const prefix=svc.toUpperCase()+'_CLIENT_';
    const id=read(prefix+'ID');
    if (svc==='soundcloud' && !env.SOUNDCLOUD_CLIENT_SECRET?.trim()) continue;
    const secret=read(prefix+'SECRET');
    if(id===secret || !/^[a-zA-Z0-9._-]+$/.test(id)) throw Error('Check '+prefix+'ID');
    services[prefix+'ID']=clients[svc]=id;
    services[prefix+'SECRET']=secret;
  }
  if(env.BLISS_LOCAL_AI_KEY?.trim()) services.BLISS_LOCAL_AI_KEY=read('BLISS_LOCAL_AI_KEY');
  const payments=env.BLISS_CRYPTOBOT_TOKEN?.trim()?{BLISS_CRYPTOBOT_TOKEN:env.BLISS_CRYPTOBOT_TOKEN.trim()}:null;
  if (payments && env.BLISS_PREMIUM_PUBLIC_KEY) {
    payments.BLISS_PREMIUM_PUBLIC_KEY=read('BLISS_PREMIUM_PUBLIC_KEY');
    payments.BLISS_PREMIUM_PRIVATE_KEY=read('BLISS_PREMIUM_PRIVATE_KEY');
  }
  if(!payments && !env.PAYMENT_URL) throw Error('Set BLISS_CRYPTOBOT_TOKEN or BLISS_PAYMENT_URL');
  return {services,clients,payments};
}

async function deploy(env) {
  if(env.GITHUB_ACTIONS!=='true') throw Error('Run in GitHub Actions');
  const required=['DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET','GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET',
    'SOUNDCLOUD_CLIENT_ID','CLOUDFLARE_API_TOKEN'];
  if(!env.PAYMENT_URL) required.push('BLISS_CRYPTOBOT_TOKEN');
  const missing=required.filter(name=>!env[name]?.trim());
  if(missing.length) throw Error('::error::Missing configuration: '+missing.join(', '));
  const {services,clients,payments}=settings(env);
  if(!clients.soundcloud) console.log('SoundCloud account linking disabled for this build');
  const cli=path.join(env.RUNNER_TEMP,'bliss-cli/node_modules/wrangler/bin/wrangler.js');
  const childEnv={...env,WRANGLER_SEND_METRICS:'false',CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV:'false'};
  for(const k of [...Object.keys(services),'BLISS_CRYPTOBOT_TOKEN','BLISS_PREMIUM_PRIVATE_KEY']) delete childEnv[k];
  if(!childEnv.CLOUDFLARE_ACCOUNT_ID?.trim()){
    delete childEnv.CLOUDFLARE_ACCOUNT_ID;
    const info=spawnSync(process.execPath,[cli,'whoami','--json'],{
      env:{...childEnv,WRANGLER_HIDE_BANNER:'true'},cwd:env.RUNNER_TEMP,encoding:'utf8',timeout:30000
    });
    let accounts;
    try { accounts=JSON.parse(info.stdout).accounts; } catch {}
    if(info.status!==0 || accounts?.length!==1 || !/^[a-f0-9]{32}$/i.test(accounts[0]?.id))
      throw Error('::error::Set CLOUDFLARE_ACCOUNT_ID. Cannot identify a single account.');
    childEnv.CLOUDFLARE_ACCOUNT_ID=accounts[0].id;
  }
  console.log('::add-mask::'+childEnv.CLOUDFLARE_ACCOUNT_ID);
  function upload(config,values) {
    const dir=fs.mkdtempSync(path.join(env.RUNNER_TEMP,'bliss-worker-'));
    const file=path.join(dir,'bindings.json');
    try {
      fs.writeFileSync(file,JSON.stringify(values),{flag:'wx',mode:0o600});
      const secretArgs=Object.keys(values).length?['--secrets-file',file]:[];
      const result=spawnSync(process.execPath,[cli,'deploy','--config',path.resolve(config),...secretArgs],
        {env:childEnv,cwd:dir,stdio:'inherit'});
      if(result.status!==0) throw Error('Deployment failed for '+config);
    } finally {
      fs.rmSync(file,{force:true});
    }
  }
  upload('tools/services-wrangler.jsonc',services);
  upload('tools/access-wrangler.jsonc',{});
  if(payments) upload('tools/wrangler.jsonc',payments);
  for(let i=0;i<12;i++){
    const res=await fetch(SERVICES_URL+'/health',{redirect:'error',signal:AbortSignal.timeout(8000)}).catch(()=>null);
    const check=res?.ok?await res.json().catch(()=>null):null;
    if(check?.lyrics && Object.keys(clients).every(s=>check.clients?.[s]===clients[s])) {
      fs.writeFileSync('src/services.json',JSON.stringify({clients,lyrics:true})+'\n');
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,5000));
  }
  throw Error('Bliss OAuth/AI service did not confirm release configuration');
}
module.exports={settings};
if(require.main===module) deploy(process.env).catch(e=>{console.error(e.message);process.exitCode=1;});
