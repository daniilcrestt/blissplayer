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
        .replace(/\ninit\(\);\s*$/, '\nwindow.runTest=()=>{wireEvents();state.store.accounts={discord:{user:{id:"111111111111111111"}}};renderSettings($("#view"));showRelease("1.3.1",true);};');
      return new Response(src,{headers:{'Content-Type':'text/javascript'}});
    }
    if(file.endsWith('.mjs'))return new Response(fs.readFileSync(file),{headers:{'Content-Type':'text/javascript'}});
    return net.fetch(pathToFileURL(file).href);
  });
  const w=new BrowserWindow({show:false,width:1080,height:650});
  w.webContents.setAudioMuted(true);
  w.webContents.on('console-message',(ev,...args)=>{if(ev.level==='error'||args[0]===3)console.log(ev.message||args[1]);});
  await w.loadURL('bliss://app/renderer/index.html');
  await w.webContents.executeJavaScript('runTest()');
  const res=await w.webContents.executeJavaScript('(()=>{const news=document.querySelector(".release-news");if(!news || news.getBoundingClientRect().bottom>innerHeight) throw Error("dialog");news.close();document.querySelector("[data-fade=\\"6\\"]").click();document.querySelector("[data-pref=djLevel]").click();return [document.querySelectorAll("[data-cloud]").length,document.querySelector("[data-fade].active").textContent,document.querySelector("[data-pref=djLevel]").classList.contains("on")];})()');
  console.log(res);
  if(res[0]!==2 || res[1]!=='6 с'||!res[2])throw Error('Settings');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
setTimeout(()=>app.exit(1),18000);
