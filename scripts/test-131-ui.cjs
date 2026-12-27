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
        .replace(/\ninit\(\);\s*$/, '\nwindow.runTest=()=>{wireEvents();state.store.accounts={discord:{user:{id:"111111111111111111"}}};renderSettings($("#view"));localStorage.setItem("bliss.lastVersion","1.5.2");showRelease("1.5.3",true);};');
      return new Response(src.replace('get:()=>api','get:(o,k)=>k==="repairTiming"?async()=>[{line:2,seconds:4.215}]:api')+`
        window.test152=async()=>{
          const check=(ok,label)=>{if(!ok)throw Error(label)};
          const {default:Hls}=await import('../node_modules/hls.js/dist/hls.light.mjs');
          check(Hls.isSupported(),'HLS support');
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
          check(!$('#eq-source') && $('#eq-device').options.length===3,'device profiles only');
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
  const w=new BrowserWindow({show:false,width:1080,height:650});
  w.webContents.setAudioMuted(true);
  const errors=[];
  w.webContents.on('console-message',(ev,...args)=>{
    const message=ev.message||args[1]||'';
    if(ev.level==='error'||args[0]===3)console.log(message);
    if(message.startsWith('Uncaught ')) errors.push(message);
  });
  await w.loadURL('bliss://app/renderer/index.html');
  await w.webContents.executeJavaScript('runTest()');
  if(!await w.webContents.executeJavaScript(`document.querySelector('.release-news h2')?.textContent.includes('1.5.3') && document.querySelector('.release-news p')?.textContent.includes('YouTube')`)) throw Error('1.5.3 release notes');
  const res=await w.webContents.executeJavaScript('(()=>{const news=document.querySelector(".release-news");if(!news || news.getBoundingClientRect().bottom>innerHeight) throw Error("dialog");news.close();document.querySelector("[data-fade=\\"6\\"]").click();document.querySelector("[data-pref=djLevel]").click();return [document.querySelectorAll("[data-cloud]").length,document.querySelector("[data-fade].active").textContent,document.querySelector("[data-pref=djLevel]").classList.contains("on")];})()');
  console.log(res);
  await w.webContents.executeJavaScript('testTiming()');
  console.log('Timing changes, persistence, editor and unchanged response OK');
  await w.webContents.executeJavaScript('test152()');
  console.log('Smart playlist, queue, EQ devices, artwork and lyric visibility OK');
  if(res[0]!==2 || res[1]!=='6 с'||!res[2])throw Error('Settings');
  if(errors.length)throw Error(errors.join('\n'));
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
setTimeout(()=>app.exit(1),18000);
