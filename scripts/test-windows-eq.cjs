// Run with electron scripts/test-windows-eq.cjs. Uses only synthetic audio.
const {app, BrowserWindow} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'bliss-eq-')));
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');

async function test() {
  const {normalize,build,create} = globalThis.BlissWindowsEQ;
  function check(value,msg) { if (!value) throw Error(msg); }
  const eq = (db,enabled=true) => ({enabled,gains:Array.from({length:10},(_,i)=>i===5?db:0)});
  const saved = normalize(JSON.parse(JSON.stringify(eq(6))));
  check(saved.gains.length===15 && saved.gains[10]===6 && saved.enabled && saved.preset==='custom','profile reload');
  const repaired=normalize({preset:'bass',gains:[99,-99,null]},[{id:'bass',gains:Array(10).fill(4)}]);
  check(repaired.gains.slice(0,3).join()==='12,-12,4','repair');
  const results=[];
  for (const rate of [16000,44100,48000,96000]) {
    const channels=rate===16000?1:2;
    for (const db of [-12,6,12,0]) {
      const ctx=new OfflineAudioContext(channels,rate/4,rate);
      const osc=ctx.createOscillator();
      osc.frequency.value=1000;
      const graph=build(ctx,db?eq(db):eq(12,false));
      osc.connect(graph.input);
      osc.start();
      const out=await ctx.startRendering();
      for(let ch=0;ch<channels;ch++) {
        const x=out.getChannelData(ch).slice(-rate/10);
        const measured=10*Math.log10(2*x.reduce((a,v)=>a+v*v,0)/x.length);
        check(Math.abs(measured-db)<0.1,[rate,ch,db,measured].join());
        if (!ch) results.push([rate,db,measured.toFixed(2)]);
      }
    }
  }
  const rate=48000;
  const wav=new ArrayBuffer(44+rate*2), view=new DataView(wav);
  const str=(i,s)=>[...s].forEach((c,j)=>view.setUint8(i+j,c.charCodeAt(0)));
  const u32=(i,v)=>view.setUint32(i,v,true), u16=(i,v)=>view.setUint16(i,v,true);
  str(0,'RIFF'); u32(4,wav.byteLength-8); str(8,'WAVEfmt '); u32(16,16);
  u16(20,1);u16(22,1);u32(24,rate);u32(28,rate*2);u16(32,2);u16(34,16);
  str(36,'data');u32(40,rate*2);
  for(let i=0;i<rate;i++) view.setInt16(44+2*i,3000*Math.sin(2*Math.PI*i/48),true);
  const url=URL.createObjectURL(new Blob([wav],{type:'audio/wav'}));
  const devices=new EventTarget();
  let ctx;
  const errors=[];
  const engine=create({devices,isPlaying:()=>true,onError:e=>errors.push(String(e)),
    newContext:()=>ctx=new AudioContext({sampleRate:rate,sinkId:{type:'none'}})});
  const a=new Audio(), v=document.createElement('video');
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  engine.set(saved);
  for (const media of [a,v,a]) {
    media.src=url; media.loop=true;
    const analyser=engine.attach(media);
    check(analyser && engine.attach(media)===analyser,errors.join());
    await media.play();
    async function peak() {
      await wait(220);
      const data=new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(data);
      return Math.max(...data);
    }
    const wet=await peak();
    engine.set(eq(6,false));
    const dry=await peak();
    check(Math.abs(dry-3000/32768)<0.005 && Math.abs(20*Math.log10(wet/dry)-6)<0.25,'wet/dry '+[wet,dry]);
    engine.set(saved);
    await ctx.suspend();
    devices.dispatchEvent(new Event('devicechange'));
    const recovered=await peak();
    check(ctx.state==='running' && Math.abs(recovered-wet)<0.005,
      `device recovery: ${media.tagName}, ${ctx.state}, expected ${wet}, got ${recovered}, ${errors.join()}`);
    media.pause();
  }
  await ctx.close();
  URL.revokeObjectURL(url);
  check(!errors.length,errors.join());
  return results;
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,focusable:false,webPreferences:{backgroundThrottling:false}});
  win.webContents.setAudioMuted(true);
  await win.loadURL('about:blank');
  const src=fs.readFileSync(path.join(__dirname,'../src/windows-eq.js'),'utf8');
  console.log(await win.webContents.executeJavaScript(src+'\n;('+test.toString()+')()',true));
  console.log('Audio/video, bypass, profile, recovery OK');
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
setTimeout(()=>{console.error('EQ timeout');app.exit(1);},20000);
