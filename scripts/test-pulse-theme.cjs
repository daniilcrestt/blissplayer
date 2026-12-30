const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bliss-theme-'));
app.setPath('userData',dir);
app.setPath('sessionData',dir);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
global.fetch=async()=>{throw Error('Offline test')};
fs.writeFileSync(path.join(dir,'bliss-store.json'),JSON.stringify({
  installed:true,localOnly:true,account:{seen:true,via:'guest'},
  settings:{pulseModeName:'Тор'}
}));
app.once('browser-window-created',(_,win)=>{
  win.show=()=>{};
  win.setFocusable(false);
  const wc=win.webContents;
  wc.setBackgroundThrottling(false);
  const run=js=>wc.executeJavaScript(js);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const click=selector=>run('document.querySelector('+JSON.stringify(selector)+').click()');
  const theme=()=>run('getComputedStyle(document.body).backgroundColor');
  wc.once('did-finish-load',async()=>{
    try {
      await wait(2800);
      await run("document.querySelector('dialog[open]')?.close()");
      assert.equal(await theme(),'rgb(4, 4, 4)');
      await click('[data-go=settings]');
      await click('#settings-appearance summary');
      await click('[data-theme-choice=light]');
      assert.equal(await theme(),'rgb(251, 251, 251)');
      await click('[data-pop=player]');
      await click('.player-tools [data-action=pulse]');
      assert(await run("document.querySelector('#popover').hidden"));
      assert.equal(await run("document.querySelector('#pulse-modes .active').textContent"),'Каскад');
      assert.equal(await run("document.querySelectorAll('[data-pulse-mode]').length"),4);
      for(const i of [3]){
        await click('[data-pulse-mode="'+i+'"]');
        // В скрытом окне rAF идёт ~2-3 fps и нерегулярно — ждём первый нарисованный кадр поллингом.
        let drawn=false;
        for(let attempt=0;attempt<16&&!drawn;attempt++){
          await wait(500);
          drawn=await run("(()=>{var c=document.querySelector('#pulse-canvas');if(!c||c.width<10)return false;var d=c.getContext('2d').getImageData(c.width>>1,0,1,c.height).data;var s={};for(var i=0;i<d.length;i+=4)s[d[i]]=1;return Object.keys(s).length>5;})()");
        }
        assert(drawn);
      }
      const loaded=new Promise(resolve=>wc.once('did-finish-load',resolve));
      wc.reload();
      await loaded;
      await wait(2600);
      assert.equal(await theme(),'rgb(251, 251, 251)');
      await click('[data-go=settings]');
      await click('#settings-appearance summary');
      await click('[data-theme-choice=dark]');
      assert.equal(await theme(),'rgb(4, 4, 4)');
      console.log('PASS theme change, reload, Tor migration, four modes, canvas');
      app.exit(0);
    } catch(e){console.error(e);app.exit(1)}
  });
});
setTimeout(()=>app.exit(2),20000);
require('../src/main');
