'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=process.argv[2] ? require('@electron/asar').extractFile(process.argv[2],'src/main.js').toString() :
  fs.readFileSync(require.resolve('../src/main.js'),'utf8');
async function test() {
  const store={};
  let saved=0,checks=0;
  const ctx=vm.createContext({
    store,authBusy:false,crypto:require('node:crypto'),win:null,AUTH_PORT:{},REDIRECT:{},TOKEN_URL:{},
    hasKeys:()=>true,authKeys:()=>({id:'fixture',secret:'fixture'}),buildAuthorize:(_,__,state)=>state,
    loopbackAuth:async({authorizeUrl})=>({state:authorizeUrl,code:'fixture'}),
    exchangeToken:async()=>({access_token:'sample',refresh_token:'sample-refresh'}),
    fetch:async(url,{headers})=>{
      assert.equal(headers.Authorization,url.includes('soundcloud')?'OAuth sample':'Bearer sample');
      return Response.json({id:'123456789012345678',sub:'test',username:'tester'});
    },
    discordAvatar:()=>'',saveStore:()=>saved++,rememberProfile:()=>null,
    access:{refresh:async()=>{checks++;assert.equal(store.discord.access,'sample');}}
  });
  vm.runInContext(source.slice(source.indexOf('async function loginService('),source.indexOf('async function accessToken(')),ctx);
  for(const svc of ['discord','google','soundcloud']){
    const result=await ctx.loginService(svc);
    assert.equal(result.user.id,store[svc].user.id);
    assert.equal(store[svc].refresh,'sample-refresh');
    assert.equal(ctx.authBusy,false);
  }
  assert.equal(store.account.via,'discord');
  assert.equal(checks,1);
  assert.equal(saved,3);
  console.log('Login and Discord permission refresh OK');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
