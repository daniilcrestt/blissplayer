const {app,BrowserWindow}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
app.setPath('userData',fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bliss-access-')));
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,focusable:false,width:400,height:640});
  await win.loadURL('about:blank');
  const js=fs.readFileSync(path.join(__dirname,'../renderer/access-panel.js'),'utf8');
  await win.webContents.insertCSS(fs.readFileSync(path.join(__dirname,'../renderer/styles.css'),'utf8'));
  const result=await win.webContents.executeJavaScript(`(async()=>{
    document.body.innerHTML='<div id="modal"></div>';
    const q=s=>document.querySelector(s);
    const calls=[];
    const api={manage:async input=>{calls.push(input);return {id:input.target,row:{}};}};
    ${js.replace('export function','function')}
    openAccessPanel(q('#modal'),api,false,true,()=>{});
    if(q('[value="admin"]'))throw Error('admin grant visible');
    openAccessPanel(q('#modal'),api,true,true,()=>{});
    if(!q('[value="admin"]'))throw Error('missing owner action');
    q('#ac-id').value='123456789012345678';
    q('form').requestSubmit();
    await Promise.resolve();
    const select=q('#ac-action');
    select.value='tempban';select.onchange();
    q('#ac-reason').value='test';
    q('#ac-apply').click();
    if(calls.length!==1)throw Error('missing confirmation');
    q('#ac-apply').click();
    await Promise.resolve();
    if(q('.access-box').scrollWidth>q('.access-box').clientWidth+1)throw Error('overflow');
    return calls;
  })()`);
  require('node:assert/strict').deepEqual(result.map(r=>r.action),['lookup','tempban']);
  require('node:assert/strict').equal(result[1].minutes,60);
  console.log('Access UI, owner controls and confirmation OK');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
