const {app,BrowserWindow}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const {plans}=require('../src/premium');
app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bliss-checkout-')));
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,focusable:false,width:800,height:600});
  await win.loadURL('about:blank');
  const js=fs.readFileSync(path.join(__dirname,'../renderer/app.js'),'utf8');
  const css=fs.readFileSync(path.join(__dirname,'../renderer/styles.css'),'utf8');
  await win.webContents.insertCSS(css);
  const result=await win.webContents.executeJavaScript(`(async()=>{
    document.body.innerHTML='<div id="modal"></div>';
    const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
    const state={store:{premiumPlans:${JSON.stringify(plans)}}};
    const calls=[];
    const bliss={support:{payStart:async(...args)=>{calls.push(args);return {ok:true,url:'mock'};}},openExternal:async()=>{}};
    const icon=()=>'',toast=()=>{},isPremium=()=>false;
    ${js.slice(js.indexOf('function openSupportModal'),js.indexOf('function openAiLyricsModal'))}
    for(const plan of ['month','year','donation']){
      if(plan==='donation') openSupportModal(); else openPremiumModal();
      if(!!$('#sup-amount')!==(plan==='donation')) throw Error('wrong checkout');
      if(plan!=='donation') $('[data-plan="'+plan+'"]').click();
      const box=$('.modal-box');
      if(box.scrollWidth>box.clientWidth+1)throw Error('overflow');
      await $('#sup-go').onclick();
    }
    return calls;
  })()`);
  require('node:assert/strict').deepEqual(result,[[1.99,'month'],[19.99,'year'],[5,'donation']]);
  console.log('Checkout UI OK',result);
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
