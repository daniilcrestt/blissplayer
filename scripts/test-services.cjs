'use strict';
const assert=require('node:assert/strict');
const {settings}=require('./deploy-services.cjs');
const {TOKEN_URL,REDIRECT}=require('../src/service-contract');
async function test(){
  const env={BLISS_LOCAL_AI_KEY:'fixture-ai',BLISS_CRYPTOBOT_TOKEN:'fixture-pay'};
  for(const svc of Object.keys(TOKEN_URL)){
    env[svc.toUpperCase()+'_CLIENT_ID']=svc+'-id';
    env[svc.toUpperCase()+'_CLIENT_SECRET']=svc+'-private';
  }
  assert.throws(()=>settings({}),/DISCORD_CLIENT_ID/);
  const {clients,services}=settings(env);
  assert(!services.BLISS_CRYPTOBOT_TOKEN);
  for(const value of [undefined,'','  ']){
    const optional=settings({...env,SOUNDCLOUD_CLIENT_SECRET:value});
    assert.deepEqual(optional.clients,{discord:clients.discord,google:clients.google});
    assert(!Object.hasOwn(optional.services,'SOUNDCLOUD_CLIENT_SECRET'));
    assert(!Object.hasOwn(optional.services,'SOUNDCLOUD_CLIENT_ID'));
  }
  for(const key of ['DISCORD_CLIENT_SECRET','GOOGLE_CLIENT_SECRET','SOUNDCLOUD_CLIENT_ID'])
    assert.throws(()=>settings({...env,[key]:''}),new RegExp(key));
  const {default:worker}=await import('../tools/services-worker.mjs');
  const limit={limit:async()=>({success:true})};
  const bindings={...services,AUTH_LIMIT:limit,LYRICS_LIMIT:limit};
  const call=(path,body)=>worker.fetch(new Request('https://test.invalid/'+path,
    body?{method:'POST',headers:{'Content-Length':String(Buffer.byteLength(body))},body}:{}),bindings);
  assert.deepEqual(await (await call('health')).json(),{clients,lyrics:true});
  assert.equal((await call('token/discord','grant_type=client_credentials')).status,400);
  const verifier='a'.repeat(43);
  global.fetch=async(_,opts)=>{
    assert.equal(opts.body.get('code_verifier'),verifier);
    return Response.json({access_token:'mock'});
  };
  assert.equal((await call('token/google','grant_type=authorization_code&code=a&code_verifier='+verifier)).status,200);
  assert.equal((await call('token/google','grant_type=authorization_code&code=a&code_verifier=short')).status,400);
  for(const svc of Object.keys(TOKEN_URL)){
    for(const grant of ['authorization_code','refresh_token']){
      global.fetch=async(url,opts)=>{
        assert.equal(url,TOKEN_URL[svc]);
        assert.equal(opts.redirect,'manual');
        assert.equal(opts.body.get('client_secret'),svc+'-private');
        assert.equal(opts.body.get('client_id'),svc+'-id');
        assert.equal(opts.body.get('redirect_uri'),grant==='refresh_token' && svc==='google'?null:REDIRECT[svc]);
        assert.equal(opts.body.get('grant_type'),grant);
        return Response.json({access_token:'test',debug:svc+'-private'});
      };
      const response=await call('token/'+svc,'grant_type='+grant+'&code=a&refresh_token=b&redirect_uri=invalid');
      assert.deepEqual(await response.json(),{access_token:'test'});
    }
  }
  global.fetch=async()=>Response.json({error:'fixture-ai'},{status:401});
  const failure=await call('lyrics',JSON.stringify({model:'openai/gpt-oss-20b',user:'Трек: X Строки (номер, тайминг, текст):'}));
  assert.equal(failure.status,401);
  assert(!(await failure.text()).includes('fixture-ai'));
  delete bindings.BLISS_LOCAL_AI_KEY;
  const result={score:75,confidence:0.8,verdict:'warn',issues:['Ошибка'],suggestions:[]};
  bindings.AI={run:async(name,input)=>{
    assert(name.startsWith('@cf/'));
    assert.equal(input.response_format.type,'json_schema');
    return {response:result};
  }};
  const body=JSON.stringify({model:'openai/gpt-oss-20b',user:'Трек: X Строки (номер, тайминг, текст):'});
  const report=await (await call('lyrics',body)).json();
  assert.deepEqual(JSON.parse(report.choices[0].message.content),result);
  bindings.AI.run=async()=>({response:'bad JSON'});
  assert.equal((await call('lyrics',body)).status,503);
  bindings.BLISS_LOCAL_AI_KEY='fixture';
  global.fetch=async()=>Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
  assert.equal((await call('lyrics',body)).status,200);
  const cache=new Map();
  global.caches={default:{match:async k=>cache.get(k)?.clone(),put:async(k,v)=>cache.set(k,v)}};
  let calls=0;
  bindings.AI.run=async()=>{calls++;return {response:{lines:['Один','Два']}};};
  const lines=JSON.stringify({lines:['One','Two']});
  for(let i=0;i<2;i++)assert.deepEqual(await (await call('translate',lines)).json(),{translations:['Один','Два']});
  assert.equal(calls,1);
  assert.equal((await call('translate',JSON.stringify({lines:['One']}))).status,502);
  const {planTiming,problemRows}=await import('../renderer/timing.mjs');
  const rows=[{t:1,text:'A'},{t:1,text:'B'},{t:7,text:'C'}];
  bindings.AI.run=async(_,opts)=>{
    assert.equal(JSON.parse(opts.messages[1].content).lines[1][0],2);
    return {response:{times:[1,3.125,7]}};
  };
  const repair=await (await call('repair',JSON.stringify({lines:rows,duration:10}))).json();
  assert.equal(planTiming(rows,repair.changes,10)[0].to,3.125);
  assert.deepEqual(repair.changes,[{line:2,seconds:3.125}]);
  bindings.AI.run=async()=>({response:{times:[1,1,7]}});
  assert.deepEqual(await (await call('repair',JSON.stringify({lines:rows,duration:10}))).json(),{changes:[]});
  bindings.AI.run=async()=>({response:{times:[1]}});
  assert.equal((await call('repair',JSON.stringify({lines:rows,duration:10}))).status,502);
  assert.equal(planTiming(rows,[],10)[0].to,4);
  assert.deepEqual(problemRows(['наложение между строками 1 и 2'],rows),[0,1]);
  for(const seconds of [-1,11,9,NaN]) assert.throws(()=>planTiming(rows,[{line:2,seconds}],10));
  console.log('Server-only credentials, OAuth exchange and refresh OK');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
