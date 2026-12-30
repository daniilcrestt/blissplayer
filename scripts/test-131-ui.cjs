const {app,protocol,BrowserWindow,net}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{pathToFileURL}=require('node:url');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'bliss-ui131-')));
protocol.registerSchemesAsPrivileged([{scheme:'bliss',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
app.whenReady().then(async()=>{
  protocol.handle('bliss',request=>{
    const url=new URL(request.url);
    const file=path.join(__dirname,'..',url.pathname);
    if(url.pathname==='/renderer/app.js'){
      const src=fs.readFileSync(file,'utf8').replace('const bliss = window.bliss;', 'const empty=async()=>({});const api=new Proxy({}, {get:()=>empty}); const bliss=new Proxy({},{get:()=>api});')
        .replace(/\ninit\(\);\s*$/, '\nwindow.runTest=()=>{wireEvents();state.store.accounts={discord:{user:{id:"111111111111111111"}}};renderSettings($("#view"));localStorage.setItem("bliss.lastVersion","1.5.3");showRelease("1.5.4",true);};');
      return new Response(src.replace('get:()=>api','get:(o,k)=>k==="resolve"?empty:k==="repairTiming"?async()=>[{line:2,seconds:4.215}]:k==="setup"?{...api,onProgress:empty,status:async()=>({installed:true})}:api')+`
        window.previewView=async view=>{
          if(view==='now'){
            const canvas=document.createElement('canvas');
            canvas.width=canvas.height=96;
            const ctx=canvas.getContext('2d');
            const gradient=ctx.createLinearGradient(0,0,96,96);
            gradient.addColorStop(0,'#f49275');gradient.addColorStop(.5,'#a44577');gradient.addColorStop(1,'#20224e');
            ctx.fillStyle=gradient;ctx.fillRect(0,0,96,96);
            state.current.cover=canvas.toDataURL();
            go('now');
          } else if(view==='lyrics') {
            state.lyricsData={checkedAt:Date.now(),synced:Array.from({length:24},(_,i)=>({t:i,text:'Строка для проверки '+(i+1)}))};
            if (!state.npLyricsOpen) $('#np-ly-btn').click();
          } else {
            state.npLyricsOpen=false;
            go(view);
          }
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));
          const el=$('#view');
          if (el.scrollWidth>el.clientWidth+1)throw Error(view+' overflow');
          if (view==='now'||view==='lyrics'){
            if(el.scrollHeight>el.clientHeight+2)throw Error(view+' player too tall: '+el.scrollHeight+' / '+el.clientHeight);
            if(view==='lyrics' && !$('.np-lyrics .ly.now'))throw Error('missing lyric highlight');
          }
        };
        window.testEssence=async()=>{
          const check=(ok,label)=>{if(!ok)throw Error(label)};
          const rows=Array.from({length:9},(_,i)=>({
            id:'sc:'+i,source:'sc',title:i===1?'Длинное название '.repeat(8):'Трек '+(i+1),artist:'Исполнитель',duration:182
          }));
          state.current=null;
          state.store.likes=[];
          state.store.playlists=[];
          state.trending=rows;
          await enterAfterGate();
          check($('#splash').hidden && !$('#app').hidden && !state.panelOpen,'returning user');
          check($('.home-start [data-action="import"]') && !$('.home canvas'),'empty home');
          const silk=$('.home-wave > svg path');
          const curves=()=>silk.getAttribute('d');
          const initial=curves();
          check(initial.split('M').length===17 && !initial.includes('NaN'),'silk geometry');
          const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
          if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
            for(let i=0;i<12 && initial===curves();i++) await nextFrame();
            check(initial!==curves(),'silk motion while paused');
          }
          $('.home-start [data-go="search"]').click();
          check(document.activeElement===$('#search-input'),'search focus');
          const stopped=curves();
          await nextFrame();
          await nextFrame();
          check(!state.homeSilk && stopped===curves(),'silk stops after navigation');
          $('.side-nav [data-go="library"]').click();
          check($('#view [data-action="import"]'),'library import');
          state.store.localFiles=Array.from({length:201},(_,i)=>({...rows[0],id:'local:'+i,source:'local'}));
          $('[data-lib-tab=local]').click();
          check($$('#lib-body .trk').length===80 && state.listContexts['lib-local'].length===201,'paged library');
          $('.more-tracks').click();
          check($$('#lib-body .trk').length===160 && $('#lib-body [data-idx="159"]').dataset.id==='local:159','page indices');
          state.store.localFiles=[];
          state.store.role='user';
          $('#profile-chip').click();
          $('#popover [data-action="acct-settings"]').click();
          check($('#settings-accounts').open && $('#moderation-panel').hidden,'profile settings');
          $('#settings-system summary').click();
          renderView();
          check($('#settings-system').open && $('#settings-accounts').open,'settings refresh');
          state.store.localFiles=rows.slice(0,1);
          go('home');
          check($('[data-open-lib="local"]'),'local fallback');
          state.store.likes=rows.slice(0,2);
          go('home');
          check($('[data-open-lib="likes"]'),'likes fallback');
          state.store.history=rows;
          go('home');
          check($$('.cards .card').length===6 && $('[data-open-lib="history"]'),'recent shelf');
          const original=loadAndPlay;
          loadAndPlay=async t=>{state.current=t;document.body.classList.remove('no-track');updatePlayerChrome();highlightCurrentRows();};
          $('.favourites .artist').click();
          check(state.queue.length===9 && state.index===0,'artist queue deduplication');
          $('.picks .pick').click();
          check(state.queue.length===9 && state.index===0,'daily selection');
          state.current=null;
          $$('.cards .card')[2].click();
          loadAndPlay=original;
          check(state.queue.length===9 && state.index===2 && $('.card.current').dataset.id==='sc:2','queue and selection');
          const more=$('[data-pop="player"]');
          more.click();
          $('.player-tools [data-ctl="speed"]').click();
          check($('.player-tools [data-rate]').textContent==='1.25x','speed');
          $('.player-tools [data-pop="sleep"]').click();
          $('[data-sleep="track"]').click();
          check(state.sleep.mode==='track' && $('#popover').hidden,'sleep timer');
          clearSleep();
          more.click();
          $('.player-tools [data-pop="eq"]').click();
          check(!$('#popover').hidden && $$('.eq-band').length===15,'EQ shortcut');
          document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
          check($('#popover').hidden && more.getAttribute('aria-expanded')==='false','close menu');
          $('#pl-cover').click();
          check(state.route==='now' && $('.np-tools [data-action="pulse"]'),'now playing');
          check(getComputedStyle($('#player')).display==='none','duplicate playback controls');
          $('.np-tools [data-panel=queue]').click();
          check(state.panelOpen && $('#q-clear'),'queue in full player');
          const next=state.queue[4];
          $('[data-q-next="4"]').click();
          check(state.queue[3]===next,'move next');
          $('#panel-close').click();
          state.current.cover='https://example.invalid/artwork';
          updatePlayerChrome();
          check($('.np').style.getPropertyValue('--np-art').includes('artwork'),'cover backdrop');
          state.current.cover='';
          updatePlayerChrome();
          check($('.np').style.getPropertyValue('--np-art')==='none','backdrop reset');
          state.lyricsTrackId=state.current.id;
          state.lyricsData={checkedAt:Date.now(),synced:[{text:'Первая строка',t:0},{text:'Вторая строка',t:1}]};
          $('#np-ly-btn').click();
          check($('.np-lyrics .ly.now') && !state.coverRing,'active lyrics');
          $('.np-lyrics').dispatchEvent(new Event('scroll'));
          check(!$('.np-lyrics').dataset.manualUntil,'automatic scrolling must not suppress sync');
          $('.np-lyrics').dispatchEvent(new WheelEvent('wheel'));
          check(Number($('.np-lyrics').dataset.manualUntil)>performance.now(),'manual lyric scroll');
          $('#np-ly-btn').click();
          check(state.coverRing && !$('.np-lyrics .ly'),'ring restored');
          $('#np-close').click();
          check(state.route==='home','return from now playing');
          check(!performance.getEntriesByType('resource').some(e=>e.name.endsWith('/scene.js')),'unexpected 3D scene');
        };
        window.test152=async()=>{
          const check=(ok,label)=>{if(!ok)throw Error(label)};
          const thumb=document.createElement('div');
          thumb.className='trk-img';
          thumb.style.backgroundImage='url("https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg")';
          document.body.append(thumb);
          check(getComputedStyle(thumb).backgroundSize.includes('133.33'),'YT thumbnail crop');
          thumb.remove();
          const a={id:'sc:1',source:'sc',title:'Alpha',artist:'Fixture'},b={...a,id:'sc:2',title:'Beta'};
          state.store.likes=[a];
          createPlaylistModal(a);
          $('#pl-new-name').value='Fixture';
          $('[data-pltype="liked-recent"]').click();
          $('#pl-new-ok').click();
          const pl=state.store.playlists[0];
          go('playlist',{playlistId:pl.id});
          openTrackMenu(b,{clientX:30,clientY:30});
          $('[data-m="pl"]').click();
          check($('#view').textContent.includes('Beta') && pl.smart,'immediate smart update');
          state.store.playlists=JSON.parse(JSON.stringify(state.store.playlists));
          renderView();
          const original=loadAndPlay;
          loadAndPlay=async t=>{state.current=t;};
          $('#pl-play-all').click();
          check(state.queue.length===2 && state.queue[1].id===b.id,'playlist queue');
          loadAndPlay=original;
          renderEqPop($('#popover'));
          check($$('.eq-band').length===15,'EQ bands');
          check(!$('#eq-source') && !$('#eq-device'),'no device menu');
          const cover=color=>{
            const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
            canvas.width=canvas.height=32;
            ctx.fillStyle=color;
            ctx.fillRect(0,0,32,32);
            return canvas.toDataURL();
          };
          const root=document.documentElement;
          const accent=()=>getComputedStyle(root).getPropertyValue('--accent').trim();
          for(const theme of ['light','dark']){
            applyTheme(theme);
            const settings={coverAccent:true,theme};
            const base=accent();
            const pending=artwork(settings,cover('red'));
            await artwork(settings,cover('blue'));
            await pending;
            check(accent()===(theme==='light'?'rgb(0 0 115)':'rgb(120 120 255)'),'latest cover accent');
            const gray=cover('#808080');
            await artwork(settings,gray);
            check(root.hasAttribute('data-art') && accent()!==base,'gray artwork');
            await artwork({...settings,coverAccent:false},gray);
            check(!root.hasAttribute('data-art') && accent()===base,'reset artwork');
          }
          for(const synced of [[{text:'A',t:1}],[],[{text:'B',t:1}]]){
            state.lyricsData={synced}; renderLyricsTargets();
            check(($('#pulse-lyric').style.visibility==='hidden')===!synced.length,'lyric visibility');
          }
        };
        window.testTiming=async()=>{
          state.current={id:"sc:98",duration:10,title:"Fixture"};
          state.lyricsData={revision:12,synced:[{t:1,text:"A"},{t:1,text:"B"},{t:7,text:"C"}]};
          for(const role of ['user','donor']){
            state.store.role=role;
            openLyricEditorModal();
            openAiLyricsModal({issues:[]},state.current);
            if($('#ly-edit-save') || $('#ai-fix')) throw Error('admin only editor');
          }
          state.store.role='admin';
          openAiLyricsModal({issues:["между строками 1 и 2"],score:60},state.current);
          await $('#ai-fix').onclick();
          const summary=$('.time-change')?.textContent;
          if(!summary?.includes("0:01.000 → 0:04.215") || state.store.settings.lyricEdits["sc:98@12"][1]!==4.215) throw Error('diff '+summary);
          $('#diff-edit').click();
          if($$('.ly-edit-row.ai-flagged').length!==2 || $$('.ly-edit-t')[1].value!=="4.215") throw Error('editor');
          $('#ly-edit-save').click();
          openLyricEditorModal();
          if($$('.ly-edit-row.ai-flagged').length!==2) throw Error('lost highlight');
          closeModal();
          openAiLyricsModal({issues:[],score:100},state.current);
          await $('#ai-fix').onclick();
          if($('.time-change')||!$('#ai-fix')) throw Error('unchanged result');
        };
      `,{headers:{'Content-Type':'text/javascript'}});
    }
    if(file.endsWith('.mjs'))return new Response(fs.readFileSync(file),{headers:{'Content-Type':'text/javascript'}});
    return net.fetch(pathToFileURL(file).href);
  });
  const w=new BrowserWindow({show:false,width:1080,height:650,webPreferences:{backgroundThrottling:false}});
  w.webContents.setAudioMuted(true);
  const errors=[];
  w.webContents.on('console-message',(ev,...args)=>{
    const message=ev.message||args[1]||'';
    if(ev.level==='error'||args[0]===3)console.log(message);
    if(message.startsWith('Uncaught ')) errors.push(message);
  });
  await w.loadURL('bliss://app/renderer/index.html');
  await w.webContents.executeJavaScript('runTest()');
  if(!await w.webContents.executeJavaScript(`document.querySelector('.release-news h2')?.textContent==='Nuk 1.5.4 — Behind the Silence' && document.querySelector('.release-news p')?.textContent.includes('Security & Privacy')`)) throw Error('1.5.4 release notes');
  await w.webContents.executeJavaScript(`(()=>{
    const news=document.querySelector(".release-news");
    if(!news || news.getBoundingClientRect().bottom>innerHeight) throw Error('dialog');
    news.close();
    const sections=[...document.querySelectorAll('.settings-section')];
    if(sections.map(s=>s.id.slice(9)).join()!=='accounts,updates,appearance,sound,library,connections,support,system')throw Error('settings order');
    if(!sections[1].querySelector('#set-update-check')||!sections[0].querySelector('[data-action=set-pin]'))throw Error('security and updates');
    if(document.querySelectorAll('[data-cloud]').length!==2||document.querySelector('[data-fade]'))throw Error('settings');
  })()`);
  await w.webContents.executeJavaScript('testTiming()');
  console.log('Timing changes, persistence, editor and unchanged response OK');
  await w.webContents.executeJavaScript('test152()');
  console.log('Smart playlist, queue, EQ devices, artwork and lyric visibility OK');
  await w.webContents.executeJavaScript('testEssence()');
  for(const width of [1080,800,380,1320]){
    w.setContentSize(width,700);
    const fit=await w.webContents.executeJavaScript(`(async()=>{
      await document.fonts.ready;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));
      return ['.home','.cards','.card','#player','#side-lib'].every(sel=>{
        const el=document.querySelector(sel);
        return el.scrollWidth<=el.clientWidth+1;
      });
    })()`);
    if(!fit)throw Error('Home overflow: '+width);
    if(process.env.BLISS_UI_CAPTURE)fs.writeFileSync(path.join(process.env.BLISS_UI_CAPTURE,'bliss-home-'+width+'.png'),(await w.webContents.capturePage()).toPNG());
    if(width===380||width===1320){
      for (const view of ['now','lyrics','settings','home']){
        await w.webContents.executeJavaScript('previewView("'+view+'")');
        if(process.env.BLISS_UI_CAPTURE)fs.writeFileSync(path.join(process.env.BLISS_UI_CAPTURE,'bliss-'+view+'-'+width+'.png'),(await w.webContents.capturePage()).toPNG());
      }
    }
  }
  console.log('Home, quick play, compact controls and responsive layout OK');
  if(errors.length)throw Error(errors.join('\n'));
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
setTimeout(()=>{console.error('UI test timeout');app.exit(1)},process.env.BLISS_UI_CAPTURE?90000:60000);
