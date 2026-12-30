'use strict';
const fs=require('node:fs');
const path=require('node:path');
const index='bliss://app/renderer/index.html', blocked='bliss://app/renderer/blocked.html';
const record=x=>!!x && typeof x==='object' && Object.getPrototypeOf(x)===Object.prototype;
const text=(s,n=1024)=>typeof s==='string' && s.length<=n && !s.includes('\0');
function https(value,hosts) {
  try {
    if (!text(value,4096)) return false;
    const u=new URL(value);
    return u.protocol==='https:' && !u.port && !u.username && !u.password && hosts.includes(u.hostname);
  } catch {return false;}
}
const youtube=['www.youtube.com','youtube.com','music.youtube.com','consent.youtube.com'];
const soundcloud=['www.soundcloud.com','soundcloud.com','m.soundcloud.com','api.soundcloud.com','api-v2.soundcloud.com'];
const genius=['genius.com','www.genius.com'];
const guest=url=>url==='about:blank'||https(url,youtube);
function linkInfo(value){
  if(!text(value,2048)) return null;
  let u; try{u=new URL(value);}catch{return null;}
  if(u.protocol!=='https:'||u.port||u.username||u.password) return null;
  const host=u.hostname;
  if(host==='youtu.be'||host.endsWith('.youtube.com')){
    let id=host==='youtu.be'?u.pathname.split('/').filter(Boolean)[0]:u.searchParams.get('v');
    if(!id){const m=u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/);id=m?.[1];}
    return id&&/^[\w-]{11}$/.test(id)?{source:'yt',id:'yt:'+id,url:`https://www.youtube.com/watch?v=${id}`}:null;
  }
  if(['soundcloud.com','www.soundcloud.com','m.soundcloud.com'].includes(host)){
    const parts=u.pathname.split('/').filter(Boolean);
    if(parts.length!==2||!/^[\w-]+$/.test(parts[0])||!/^[\w-]+$/.test(parts[1])) return null;
    if(['you','discover','upload','settings','stream','inbox','sets','tags','charts','search'].includes(parts[0].toLowerCase())) return null;
    return {source:'sc',url:`https://soundcloud.com/${parts[0]}/${parts[1]}`};
  }
  return null;
}
const linkUrl=value=>!!linkInfo(value);
const external=url=>https(url,[...youtube,...soundcloud,...genius,'youtu.be']) ||
  (https(url,['t.me']) && /^\/cryptobot$/i.test(new URL(url).pathname) && !!new URL(url).searchParams.get('start'));
const resource=rel=>rel==='node_modules/hls.js/dist/hls.light.mjs' ||
  /^(?:renderer\/[\w.-]+\.(?:html|m?js|css|svg|png)|assets\/[\w.-]+\.(?:png|svg)|src\/windows-eq\.js|node_modules\/three\/build\/three\.(?:module|core)\.js|node_modules\/@fontsource\/(?:manrope|unbounded)\/(?:files\/)?[\w.-]+\.(?:woff2?|css))$/.test(rel);
function plain(value) {
  let size=0;
  function walk(v,depth) {
    if (depth>18 || ++size>16000000) return false;
    if (typeof v==='string') return (size+=v.length)<=16000000;
    if (v==null || typeof v==='boolean') return true;
    if (typeof v==='number') return Number.isFinite(v);
    if (Array.isArray(v)) return v.length<=50000 && v.every(x=>walk(x,depth+1));
    return record(v) && Object.keys(v).every(k=>text(k,512) && !['__proto__','constructor','prototype'].includes(k) && walk(v[k],depth+1));
  }
  return walk(value,0);
}
function libraryValue(k,v) {
  switch(k) {
    case 'likes':case 'history':case 'localFiles':
      return Array.isArray(v) && v.every(t=>record(t)&&text(t.id,128)&&text(t.title||'',4096));
    case 'playlists':
      return Array.isArray(v)&&v.every(p=>record(p)&&/^[\w-]{1,100}$/.test(p.id)&&text(p.name,512)&&libraryValue('likes',p.tracks||[]));
    case 'settings':return record(v) && (!v.eq || (record(v.eq)&&Array.isArray(v.eq.gains)&&v.eq.gains.length<=32&&v.eq.gains.every(Number.isFinite)));
    case 'pinned':return Array.isArray(v)&&v.every(id=>text(id,256));
    case 'session':return v===null || (record(v)&&libraryValue('likes',v.queue)&&Number.isInteger(v.index)&&!!v.queue[v.index]&&Number.isFinite(v.position));
    case 'account':return record(v)&&typeof v.seen==='boolean'&&['','guest','discord'].includes(v.via);
    case 'installed':return v===false;
    default:return false;
  }
}
function canonical(file) {
  if (!text(file,32767)||!path.isAbsolute(file)||/^[\\/]{2}/.test(file)||file.slice(path.parse(file).root.length).includes(':')) return '';
  try {
    const real=fs.realpathSync.native(file);
    return !/^[\\/]{2}/.test(real) && fs.statSync(real).isFile()?real:'';
  } catch {return '';}
}
function mediaPolicy(cache,covers,audio) {
  const approved=new Map();
  function grant(t) {
    if (t?.source==='local' && text(t.id,128) && text(t.path,32767) && audio.has(path.extname(t.path).toLowerCase()))
      approved.set(t.path,t.id);
  }
  function local(t) {
    return t?.source==='local' && approved.has(t.path) && approved.get(t.path)===t.id;
  }
  function resolve(file) {
    const real=canonical(file);
    if (!real) return '';
    const ext=path.extname(real).toLowerCase();
    if (approved.has(file) && audio.has(ext) && path.relative(path.resolve(file),real)==='') return real;
    for (const dir of [cache,covers]) {
      if (path.dirname(file)!==dir || path.relative(fs.realpathSync.native(dir),path.dirname(real))!=='') continue;
      if (dir===cache?audio.has(ext):['.jpg','.jpeg','.png','.webp'].includes(ext)) return real;
    }
    return '';
  }
  return {grant,local,resolve};
}
function trusted(event,win,channel) {
  if (!win || win.isDestroyed?.()) return false;
  const wc=win?.webContents, frame=event.senderFrame;
  if (!wc || wc.isDestroyed() || event.sender!==wc || !frame || frame!==wc.mainFrame) return false;
  if (frame.url==='bliss://app/renderer/locked.html') return ['auth:unlock','win'].includes(channel);
  return frame.url===index || (frame.url===blocked && ['win','store:get'].includes(channel));
}
const empty=new Set(['store:get','auth:logout-all','diag:collect','library:export','library:import',
  'setup:status','setup:install','cache:info','cache:list','cache:clear','support:status','support:pay-cancel',
  'moderation:list','room:create','room:leave','room:state-get','updater:check','updater:download',
  'updater:install','ytdlp:update','ytdlp:version']);
function valid(channel,args,media) {
  if (empty.has(channel)) return args.length===0;
  if (!plain(args)) return false;
  const [a,b]=args;
  if (['resolve','related','cache:lookup','cache:download','lyrics'].includes(channel)) {
    if (!record(a) || !text(a.id,128)) return false;
    if (a.path || a.source==='local') return media.local(a) && !!media.resolve(a.path);
    return (a.source==='yt' && /^yt:[\w-]{11}$/.test(a.id)) ||
      (a.source==='sc' && /^sc:\d{1,20}$/.test(a.id) && https(a.url,soundcloud));
  }
  switch(channel) {
    case 'auth:login':case 'auth:logout':case 'auth:sync':return ['google','soundcloud','discord'].includes(a);
    case 'auth:pin':return text(a,256)&&typeof b==='boolean';
    case 'cloud:sync':return ['auto','off','upload','download'].includes(a)&&text(b,128);
    case 'files:import':return ['files','folder'].includes(a);
    case 'presence:update':return a===null||record(a);
    case 'trending':return typeof a==='boolean';
    case 'support:pay-start':return Number.isFinite(a)&&a>0&&['month','year','donation'].includes(b);
    case 'lyrics:pin':return text(a,128)&&Array.isArray(b);
    case 'lyrics:ai-check':return record(a)&&Array.isArray(b);
    case 'lyrics:report':return record(a)&&text(b,64)&&text(args[2],4096)&&(args[3]==null||Array.isArray(args[3]));
    case 'moderation:decide':return text(a,100)&&['approved','rejected'].includes(b);
    case 'lyrics:pick':return https(a?.url,genius)&&record(b);
    case 'lyrics:search':return text(a);
    case 'search':return text(a)&&['yt','sc','all'].includes(b);
    case 'auth:remove-profile':case 'auth:switch-profile':return text(a,320)&&(b==null||text(b,32));
    case 'auth:unlock':case 'auth:set-profile-pin':return args.every(x=>x==null||text(x,32));
    case 'setup:finish':return typeof a==='boolean';
    case 'store:set':return libraryValue(a,b) && (a!=='localFiles'||b.every(media.local));
    case 'room:set-server':return text(a,300)&&(!a||/^wss:\/\/[^@\s]+$/i.test(a));
    case 'room:publish':return record(a)&&Array.isArray(a.queue);
    case 'room:join':return text(a,12);
    case 'lyrics:translate':return Array.isArray(a)&&a.length<=2000;
    case 'lyrics:repair':case 'access:manage':return record(a);
    case 'link:lookup':return !!linkInfo(a);
    case 'open:external':return external(a);
    case 'open:folder':return text(a);
    case 'win':return ['min','max','close'].includes(a);
    default:return false;
  }
}
function bridge(ipc,getWin,media,locked=()=>false) {
  const limits=new Map();
  function allow(event,key,args) {
    if (locked() && !['auth:unlock','win'].includes(key)) return false;
    if (!trusted(event,getWin(),key) || !valid(key,args,media)) return false;
    const max=key==='room:publish'?30:key.startsWith('auth:')?6:60;
    const now=Date.now();
    if (!limits.has(key)||limits.get(key).until<=now) limits.set(key,{until:now+1000,count:0});
    return ++limits.get(key).count<=max;
  }
  return {
    handle:(key,fn)=>ipc.handle(key,(e,...args)=>{
      if (getWin()?.isDestroyed?.()) return false;
      if (!allow(e,key,args)) throw Error('Запрос отклонён: '+key);
      return fn(e,...args);
    }),
    on:(key,fn)=>ipc.on(key,(e,...args)=>{if (allow(e,key,args)) fn(e,...args);})
  };
}
module.exports={bridge,trusted,plain,libraryValue,mediaPolicy,guest,external,resource,valid,linkInfo,linkUrl};
