'use strict';
const {app,webContents,powerMonitor,safeStorage}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {once}=require('node:events');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bliss-security-'));
app.setPath('userData',dir);
app.setPath('sessionData',dir);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
global.fetch=async()=>{throw Error('offline');};
const store=path.join(dir,'bliss-store.json');
const fixture=JSON.stringify({installed:true,localOnly:true,account:{seen:true,via:'guest'},
  google:{user:{id:'fixture'},access:'test-secret',refresh:'test-secret',expires:Date.now()+900000}});
app.whenReady().then(()=>{
  const initial=process.argv.includes('--legacy') ?
    'BLISSENC1:'+safeStorage.encryptString(fixture).toString('base64') : fixture;
  fs.writeFileSync(store,initial);
});
const errors=[];
app.on('web-contents-created',(_,wc)=>wc.on('preload-error',(_,file,error)=>errors.push(error.message)));
app.once('browser-window-created',(_,win)=>{
  win.show=()=>{};
  const wc=win.webContents;
  const run=code=>wc.executeJavaScript(code);
  wc.once('did-finish-load',async()=>{
    try {
      const prefs=wc.getLastWebPreferences();
      const migrated=fs.readFileSync(store,'utf8');
      assert(migrated.startsWith('BLISSENC2:') && !migrated.includes('test-secret'));
      const vault=require('../src/vault');
      const restored=JSON.parse(vault.open(safeStorage,migrated));
      assert.equal(restored.google.user.id,'fixture');
      assert.equal(restored.google.refresh,'test-secret');
      assert(prefs.sandbox&&prefs.contextIsolation&&!prefs.nodeIntegration);
      assert.equal(await run('typeof require'),'undefined');
      assert.equal(await run('typeof bliss.store.get'),'function');
      assert(await run(`import('../node_modules/hls.js/dist/hls.light.mjs').then(({default:Hls})=>Hls.isSupported())`));
      assert(!await run(`Promise.all([bliss.store.get(),bliss.diag.collect()]).then(v=>JSON.stringify(v).includes('test-secret'))`));
      const waitForHome=()=>run(`new Promise(resolve=>{
        const ready=()=>document.querySelector('#app:not([hidden]) .home-wave');
        if(ready()) return resolve();
        const observer=new MutationObserver(()=>{
          if(ready()){observer.disconnect();resolve();}
        });
        observer.observe(document.body,{attributes:true,childList:true,subtree:true});
      })`);
      await waitForHome();
      assert(await run(`document.querySelector('#splash').hidden &&
        !document.querySelector('.home canvas') &&
        !performance.getEntriesByType('resource').some(e=>e.name.endsWith('/scene.js'))`));
      const backup=path.join(dir,'library.json');
      const {dialog}=require('electron');
      dialog.showSaveDialog=async()=>({filePath:backup});
      dialog.showOpenDialog=async()=>({filePaths:[backup]});
      await run('bliss.library.export()');
      const exported=JSON.parse(fs.readFileSync(backup,'utf8'));
      assert(!JSON.stringify(exported).includes('test-secret'));
      assert.deepEqual(Object.keys(exported.store).sort(),['history','likes','localFiles','pinned','playlists','settings']);
      exported.store.premium={active:true};
      exported.store.google=null;
      fs.writeFileSync(backup,JSON.stringify(exported));
      assert((await run('bliss.library.import()')).ok);
      assert(await run('bliss.store.get().then(s=>!!s.accounts.google&&!s.premium.active)'));
      // Import silence via the real file picker handler and play it from Home.
      const sample=path.join(dir,'Fixture - Local.wav');
      const wav=Buffer.alloc(44+8000*2*6);
      wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
      wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
      wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
      wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);
      wav.writeUInt32LE(wav.length-44,40);
      fs.writeFileSync(sample,wav);
      dialog.showOpenDialog=async()=>({filePaths:[sample]});
      await run(`new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('Local playback: '+document.querySelector('#toast').textContent)),7000);
        const observe=new MutationObserver(()=>{
          const card=document.querySelector('.home .card');
          if(!card)return;
          observe.disconnect();
          const playing=new MutationObserver(()=>{
            if(!document.body.classList.contains('playing'))return;
            playing.disconnect();
            clearTimeout(timer);
            document.querySelector('#player [data-ctl=play]').click();
            resolve();
          });
          playing.observe(document.body,{attributes:true,attributeFilter:['class']});
          card.click();
        });
        observe.observe(document.querySelector('#view'),{childList:true,subtree:true});
        document.querySelector('.home-start [data-action=import]').click();
      })`);
      assert(await run(`bliss.store.get().then(s=>s.localFiles.length===1 && s.localFiles[0].title==='Local')`));
      await run(`(()=>{
        document.querySelector('[data-go=settings]').click();
        document.querySelector('#settings-appearance summary').click();
        document.querySelector('[data-theme-choice=light]').click();
      })()`);
      const reloaded=once(wc,'did-finish-load');
      wc.reload();
      await reloaded;
      await waitForHome();
      assert(await run(`bliss.store.get().then(s=>s.settings.theme==='light' && s.accounts.google &&
        s.session?.queue[s.session.index]?.title==='Local' && document.querySelector('#pl-title').textContent==='Local' &&
        !document.body.classList.contains('playing'))`),'restore paused local session, settings and account');
      await assert.rejects(run(`bliss.store.set('premium',{})`));
      await assert.rejects(run(`bliss.openExternal('https://example.invalid')`));
      assert.equal(await run(`fetch('bliss://app/src/main.js').then(r=>r.status)`),403);
      assert.equal(await run(`fetch('bliss://app/media?p=unknown.jpg').then(r=>r.status)`),403);
      assert.equal(await run(`(()=>{const s=document.createElement('script');s.textContent='window.inlineTest=true';document.body.append(s);return !!window.inlineTest})()`),false);
      await run('bliss.setup.finish(true)');
      const data=fs.readFileSync(store,'utf8');
      assert(data.startsWith('BLISSENC2:')&&!data.includes('test-secret'));
      const guest=webContents.getAllWebContents().find(w=>w.getType()==='webview');
      assert(guest,'YouTube guest missing');
      assert(guest.getLastWebPreferences().sandbox);
      assert.equal(await guest.executeJavaScript('typeof window.bliss'),'undefined');
      await run("bliss.auth.setProfilePin('5678')");
      const locked=once(wc,'did-finish-load');
      powerMonitor.emit('lock-screen');
      await locked;
      assert.equal(await run('typeof bliss.store'),'undefined');
      await assert.rejects(run("bliss.unlock('1111')"));
      const unlocked=once(wc,'did-finish-load');
      await run("bliss.unlock('5678')");
      await unlocked;
      await run("bliss.auth.logout('google')");
      const final=vault.open(safeStorage,fs.readFileSync(store,'utf8'));
      assert(!final.includes('test-secret'));
      assert.deepEqual(errors,[]);
      console.log('PASS migration, local playback, session restore, settings, sandbox, guest preload, CSP, IPC, encrypted setup, lock, logout');
      app.exit(0);
    } catch(e){console.error(e);app.exit(1);}
  });
});
setTimeout(()=>app.exit(2),30000);
require(process.argv.includes('--from-asar')?'../dist/win-unpacked/resources/app.asar/src/main.js':'../src/main');
