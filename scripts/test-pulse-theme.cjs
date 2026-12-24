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
      await click('[data-theme-choice=light]');
      assert.equal(await theme(),'rgb(251, 251, 251)');
      await click('[data-action=pulse]');
      assert.equal(await run("document.querySelector('#pulse-modes .active').textContent"),'Рельеф');
      assert.equal(await run("document.querySelectorAll('[data-pulse-mode]').length"),5);
      for(const i of [3,4]){
        await click('[data-pulse-mode="'+i+'"]');
        await wait(450);
        assert(await run(`(()=>{
          const c=document.querySelector('#pulse-canvas');
          const data=c.getContext('2d').getImageData(c.width>>1,0,1,c.height).data;
          return new Set(data.filter((_,i)=>i%4===0)).size>5;
        })()`));
      }
      const loaded=new Promise(resolve=>wc.once('did-finish-load',resolve));
      wc.reload();
      await loaded;
      await wait(2600);
      assert.equal(await theme(),'rgb(251, 251, 251)');
      await click('[data-go=settings]');
      await click('[data-theme-choice=dark]');
      assert.equal(await theme(),'rgb(4, 4, 4)');
      console.log('PASS theme change, reload, Tor migration, five modes, both canvases');
      app.exit(0);
    } catch(e){console.error(e);app.exit(1)}
  });
});
setTimeout(()=>app.exit(2),20000);
require('../src/main');
