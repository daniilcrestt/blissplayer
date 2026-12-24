'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {execFileSync,spawnSync,spawn}=require('node:child_process');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'bliss-lock-'));
const csc=path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
const options={windowsHide:true,timeout:30000,encoding:'utf8'};
const source=fs.readFileSync(path.join(__dirname,'BlissSetup.cs'),'utf8');
function compile(name,src,flags=[]){
  const file=path.join(tmp,name+'.cs'),exe=path.join(tmp,name+'.exe');
  fs.writeFileSync(file,src);
  execFileSync(csc,['/nologo','/platform:x64','/codepage:65001','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/out:'+exe,...flags,file],options);
  return exe;
}
const root=path.join(tmp,'install'),target=path.join(root,'app'),payload=path.join(tmp,'payload');
fs.mkdirSync(target,{recursive:true});
fs.mkdirSync(payload);
fs.writeFileSync(path.join(target,'.bliss-install'),'Bliss');
fs.writeFileSync(path.join(target,'version'),'old');
fs.writeFileSync(path.join(payload,'version'),'new');
const zip=path.join(tmp,'payload.zip');
execFileSync(compile('pack',source,['/define:PACK']),[payload,zip],options);
const flags=['/resource:'+zip+',Bliss.zip'];
compile('production',source,flags);
compile('uninstall',source,['/define:REMOVE']);
const fixture=source.replace(/static readonly string Root = .*;/,'static readonly string Root = @"'+root+'";')
  .replace(/static void Register\(\) \{[\s\S]*?static void RemoveApp/,'static void Register() {} static void RemoveApp')
  .replace(/Process.Start\(new ProcessStartInfo\(Path.Combine\(Target,.*;/,'if (Array.IndexOf(args,"fail")>=0) throw new IOException("test failure");')
  .replace(/MessageBox.Show\(e.Message,.*;/,'Console.Error.WriteLine(e.Message);');
assert(!fixture.includes('LocalApplicationData')&&!fixture.includes('Process.Start(new ProcessStartInfo(Path.Combine(Target')&&!fixture.includes('CreateSubKey'));
const exe=compile('fixture',fixture,flags);
for(const fail of [true,false]){
  const result=spawnSync(exe,['--updated',fail?'fail':'ok'],{...options,cwd:target});
  assert.equal(result.status,fail?1:0,result.stderr);
  if(fail)assert.match(result.stderr,/test failure/);
  assert.equal(fs.readFileSync(path.join(target,'version'),'utf8'),fail?'old':'new');
  assert.deepEqual(fs.readdirSync(root),['app']);
}
async function concurrentUpdate(){
  const ready=path.join(tmp,'ready');
  const app=compile('Bliss','class Dummy { static void Main(string[] args) { System.IO.File.WriteAllText(args[0],"ready"); System.Threading.Thread.Sleep(3000); } }');
  const running=path.join(target,'Bliss.exe');
  fs.copyFileSync(app,running);
  const old=spawn(running,[ready],{cwd:target,windowsHide:true});
  const waitFor=async file=>{
    for(let i=0;i<100;i++){
      if(fs.existsSync(file))return;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    throw Error('Missing test signal: '+path.basename(file));
  };
  await waitFor(ready);
  const first=spawn(exe,['--updated'],{cwd:target,windowsHide:true});
  const done=new Promise(resolve=>first.once('exit',resolve));
  await waitFor(path.join(root,'.update.lock'));
  const second=spawnSync(exe,['--updated'],{...options,cwd:target});
  assert.equal(second.status,1,'Concurrent update must stop');
  assert.equal(old.exitCode,null);
  assert(fs.existsSync(running));
  assert.equal(await done,0);
  assert.equal(old.exitCode,0);
  assert(!fs.existsSync(running));
  assert.deepEqual(fs.readdirSync(root),['app']);
  console.log('PASS inherited directory, rollback, replacement, graceful exit and concurrent update');
}
concurrentUpdate().catch(e=>{console.error(e);process.exitCode=1});
