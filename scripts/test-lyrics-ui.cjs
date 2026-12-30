'use strict';
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bliss-lyrics-'));
app.setPath('userData',dir);
const read=file=>fs.readFileSync(path.join(__dirname,'../renderer',file),'utf8');
const src=read('app.js');
function section(start,end) {
  const i=src.indexOf(start),j=src.indexOf(end,i);
  if(i<0 || j<i) throw Error(start);
  return src.slice(i,j);
}
app.whenReady().then(async()=>{
  const w=new BrowserWindow({show:false,width:600,height:500});
  const web=w.webContents;
  await web.loadURL('data:text/html,<main style="width:285px"></main><aside></aside>');
  await web.insertCSS(read('styles.css'));
  await web.executeJavaScript(`
    const state={current:{id:'yt:abcdefghijk'},lyricsData:{synced:[{t:1,text:'Test'}]},store:{settings:{}}};
    const $$=s=>document.querySelectorAll(s), esc=s=>s, icon=()=>'', saveSettings=()=>{},syncLyricTime=()=>{};
    let admin=false;
    const backdrop=()=>{},artwork=()=>{},accountKey=()=>'guest';
    const isAdmin=()=>admin;
    ${section('function lyricKey()', 'function fitAutoSyncedDuration')}
    ${section('const accents=', 'let wasInstalled')}
    ${section('function getOffsetSec()', '/* ------------------------------------------------- pulse')}
    document.querySelector('main').innerHTML=lyricsHeaderMarkup(state.lyricsData);
    if([...$$('main [data-action]')].map(el=>el.dataset.action).join(',')!=='lyrics-ru,lyrics-report,lyrics-search') throw Error('unexpected user actions');
    admin=true;
    document.querySelector('aside').innerHTML=lyricsHeaderMarkup(state.lyricsData);
    if(!document.querySelector('main [data-action=lyrics-report]') || !document.querySelector('aside [data-action=lyrics-pin]')) throw Error('roles');
    refreshLyricActions();
    if($$('[data-action=lyrics-pin]').length!==2) throw Error('role refresh');
    const tools=document.querySelector('main .ly-tools');
    if(tools.open) throw Error('editing should be collapsed');
    tools.querySelector('summary').click();
    if(!tools.open) throw Error('cannot open editing tools');
    for(const accent of Object.keys(accents)) {
      state.store.settings.accent=accent;
      for(const theme of ['light','dark']) {
        applyTheme(theme);
        if(getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()!==accents[accent][theme==='light'?2:1]) throw Error('accent');
      }
    }
    document.addEventListener('click',e=>{
      const a=e.target.dataset.action;
      if(false){}
      ${section("else if (a === 'offset-minus')","else if (a === 'offset-edit')")}
    });
  `);
  for(const theme of ['light','dark']) {
    for(const [key,val] of [['minus',-0.5],['plus',0],['plus',0.5],['minus',0]]) {
      const ok=await web.executeJavaScript(`(()=>{
        document.documentElement.dataset.theme='${theme}';
        const btn=document.querySelector('main [data-action=offset-${key}]');
        const r=btn.getBoundingClientRect();
        document.elementFromPoint(r.x+r.width/2,r.y+r.height/2).click();
        return [...$$('[data-offset-val]')].every(l=>l.textContent==='${val.toFixed(1)}s')
          && adjustedLines(state.lyricsData)[0].t===${1-val};
      })()`);
      if(!ok) throw Error(theme+' '+key);
    }
  }
  console.log('PASS lyric header hit testing, both themes, offsets, pin and report controls');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
