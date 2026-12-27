'use strict';
const assert=require('node:assert/strict');
const {transact}=require('../src/crypto-pay');
const configure=require('./configure-payments.cjs');
async function test() {
  const worker=(await import('../tools/payment-worker.mjs')).default;
  const limiter={limit:async()=>({success:true})};
  const env={BLISS_CRYPTOBOT_TOKEN:'fixture',CREATE_LIMIT:limiter,STATUS_LIMIT:limiter};
  const gateway='https://payments.example/invoice';
  const order={amount:5,code:'f'.repeat(32)};
  const link='https://t.me/CryptoBot?start=test';
  const invoice={invoice_id:42,bot_invoice_url:link,status:'active',payload:order.code,amount:'5.00',asset:'USDT'};
  global.fetch=async (url,opts)=>{
    if (new URL(url).hostname==='payments.example') {
      assert(!opts.headers?.['Crypto-Pay-API-Token']);
      const request=new Request(url,opts);
      if (opts.body) request.headers.set('Content-Length',String(opts.body.length));
      return worker.fetch(request,env);
    }
    assert.equal(new URL(url).origin,'https://pay.crypt.bot');
    assert.equal(opts.redirect,'manual');
    assert.equal(opts.headers['Crypto-Pay-API-Token'],'fixture');
    if (url.endsWith('/getMe')) return Response.json({ok:true});
    const body=JSON.parse(opts.body);
    if (url.endsWith('/createInvoice')) {
      assert.equal(body.payload,invoice.payload);
      assert.equal(body.amount,invoice.amount);
      return Response.json({ok:true,result:invoice});
    }
    assert.equal(body.invoice_ids,'42');
    return Response.json({ok:true,result:{items:[invoice]}});
  };
  await assert.rejects(configure(''));
  await assert.rejects(configure('http://payments.example/invoice'));
  assert.equal((await configure(gateway)).url,gateway);
  assert.deepEqual(await transact(order,{gateway}),{id:'42',url:link});
  const paid=async()=> (await transact({...order,id:'42'},{gateway})).paid;
  assert.equal(await paid(),false);
  invoice.status='paid';
  assert.equal(await paid(),true);
  for (const [k,v] of Object.entries({invoice_id:43,amount:'4',asset:'TON',payload:'other',status:'expired'})) {
    const old=invoice[k];invoice[k]=v;
    assert.equal(await paid(),false);
    invoice[k]=old;
  }
  const crypto=require('node:crypto');
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  env.BLISS_PREMIUM_PUBLIC_KEY=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url').toString('base64');
  env.BLISS_PREMIUM_PRIVATE_KEY=privateKey.export({type:'pkcs8',format:'der'}).toString('base64');
  const receipts=require('../src/receipt');
  const subject=receipts.subject('user','pc');
  const premiumOrder={...order,subject,plan:'month',amount:1.99};
  Object.assign(invoice,{payload:`month:${order.code}:${subject}`,amount:'1.99',paid_at:new Date().toISOString()});
  assert.equal((await transact(premiumOrder,{gateway})).url,link);
  const result=await transact({...premiumOrder,id:'42'},{gateway});
  assert(receipts.verify(result.receipt,env.BLISS_PREMIUM_PUBLIC_KEY,'user','pc').active);
  assert.equal((await transact({...premiumOrder,id:'42',subject:'0'.repeat(64)},{gateway})).paid,false);
  Object.assign(invoice,{payload:order.code,amount:'5.00'});
  invoice.bot_invoice_url='https://example.org';
  await assert.rejects(transact(order,{gateway}));
  env.CREATE_LIMIT={limit:async()=>({success:false})};
  await assert.rejects(transact(order,{gateway}));
  const vm=require('node:vm');
  const main=require('node:fs').readFileSync(require.resolve('../src/main.js'),'utf8');
  const subscription=require('../src/premium');
  const start=main.indexOf('function grantSupport');
  const store={support:{total:0,history:[]}};
  const jan=Date.UTC(2024,0,31);
  const p=subscription.extend(null,'month','user','pc','test',jan);
  assert.equal(p.expiresAt,Date.UTC(2024,1,29));
  const renewed=subscription.extend(p,'year','user','pc','test',jan+1);
  assert.equal(renewed.expiresAt,Date.UTC(2025,1,28));
  assert(!subscription.active(p,'user','pc',p.expiresAt));
  assert(!subscription.active(p,'other','pc',jan));
  assert(!subscription.active(p,'user','other',jan));
  assert(subscription.active({...p,expiresAt:undefined},'user','pc'));
  await assert.rejects(transact({...order,plan:'year'},{gateway}));

  const invoices=[];
  const ctx=vm.createContext({
    crypto:require('node:crypto'),paymentConfig:()=>({gateway}),currentAccountId:()=> 'user',
    transact:async o=>{if(o.id)return {id:o.id,paid:true};invoices.push(o);return {id:'42',url:link};},
    subscription,store,access:{guard(){}},premiumStatus:()=>store.premium||{},computeHwid:()=>"pc",isPremiumActive:()=>!!store.premium,saveStore:()=>{},win:null,
    setInterval:()=>1,setTimeout:()=>2,clearInterval:()=>{},clearTimeout:()=>{}
  });
  vm.runInContext(main.slice(start,main.indexOf('/*',main.indexOf('async function startPaymentFlow'))),ctx);
  const pending=ctx.startPaymentFlow(5,'donation');
  ctx.stopPaymentServer();
  assert.equal((await pending).ok,false);
  assert.equal((await ctx.startPaymentFlow(5,'donation')).ok,true);
  const polling=ctx.pollPaymentOrder();
  ctx.stopPaymentServer();
  await polling;
  assert.equal(store.support.total,0);
  await ctx.startPaymentFlow(5,'donation');
  await Promise.all([ctx.pollPaymentOrder(),ctx.pollPaymentOrder()]);
  assert.equal(store.support.total,5);
  assert.equal(store.support.donor,true);
  assert.equal(store.premium,undefined);
  store.support={total:0,history:[],donor:false};
  for (const [plan,price] of [['month',1.99],['year',19.99]]) {
    assert.equal((await ctx.startPaymentFlow(0.01,plan)).ok,true);
    assert.equal(invoices.at(-1).amount,price);
    await ctx.pollPaymentOrder();
    assert.equal(store.premium.plan,plan);
    assert.equal(store.support.total,0);
    assert.equal(store.support.donor,false);
  }
  assert.equal((await ctx.startPaymentFlow(1,'unknown')).ok,false);
  console.log('Crypto Pay gateway, invoices, status, release checks OK');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
