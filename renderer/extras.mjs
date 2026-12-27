const root=document.documentElement;
let lastCover,sequence=0;
async function sampleCover(url){
  const img=new Image();
  img.crossOrigin='anonymous';
  img.src=url;
  await img.decode();
  const c=document.createElement('canvas');
  c.width=c.height=16;
  const ctx=c.getContext('2d');
  ctx.drawImage(img,0,0,16,16);
  const pixels=ctx.getImageData(0,0,16,16).data;
  let best=8,color,gray=0,count=0;
  for(let i=0;i<pixels.length;i+=4){
    if(pixels[i+3]<128) continue;
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
    const sat=Math.max(r,g,b)-Math.min(r,g,b);
    gray+=(r+g+b)/3;
    count++;
    if(sat>best){color=[r,g,b];best=sat;}
  }
  // Monochrome artwork still has a usable shade. Ignore transparent padding.
  return color || (count ? Array(3).fill(gray/count) : null);
}
export async function artwork(settings,cover,reset=false){
  const source=settings.coverAccent && typeof cover==='string' ? cover : '';
  if(!reset && lastCover===source) return;
  lastCover=source;
  const stamp=++sequence;
  root.style.removeProperty('--art');
  root.removeAttribute('data-art');
  if(!source) return;
  const candidates=[source];
  if(/^https:\/\//i.test(source)){
    candidates.push('bliss://app/cover?url='+encodeURIComponent(source));
    const yt=source.match(/^https:\/\/[\w.-]+\.ytimg\.com\/vi(?:_webp)?\/([\w-]{11})\//i);
    if(yt && !source.includes('/hqdefault.jpg'))
      candidates.push('bliss://app/cover?url='+encodeURIComponent('https://i.ytimg.com/vi/'+yt[1]+'/hqdefault.jpg'));
  }
  for(const url of candidates){
    const color=await sampleCover(url).catch(()=>null);
    if(stamp!==sequence) return;
    if(!color) continue;
    const adjusted=color.map(v=>Math.round(settings.theme==='light'?v*.45:120+v*.53));
    root.style.setProperty('--art','rgb('+adjusted.join(' ')+')');
    root.setAttribute('data-art','');
    return;
  }
  lastCover=undefined;
}
export function backdrop(settings,id){
  const image=localStorage.getItem('bliss.wall.'+id);
  root.style.setProperty('--wall',/^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(image)?'url("'+image+'")':'none');
  root.style.setProperty('--wall-opacity',String(Math.min(.7,Math.max(0,Number(settings.wallOpacity??30)/100))));
}
export function controls(s,account,enabled){
  const toggle=(k,title,note='')=>`<div class="set-row"><div><b>${title}</b><small>${note}</small></div><button class="toggle ${s[k]?'on':''}" data-pref="${k}" aria-label="${title}" aria-pressed="${!!s[k]}"></button></div>`;
  return `<div class="set-group">
    ${toggle('coverAccent','Акцент по обложке','Если цвет недоступен, используется выбранный акцент')}
    <div class="set-row"><b>Свой фон</b><input hidden type="file" id="wall-file" accept="image/jpeg,image/png,image/webp"><button class="btn btn-ghost sm" id="pick-wall">Выбрать фото</button><button class="btn btn-ghost sm" id="clear-wall">Сбросить</button></div>
    <label class="set-row"><b>Видимость фона</b><input type="range" id="wall-alpha" min="0" max="70" value="${Number(s.wallOpacity??30)}"></label>
  </div>
  <div class="h2">Облачная библиотека</div>
  <div class="set-group"><div class="set-row"><div><b>${enabled?'Синхронизация включена':'Синхронизация выключена'}</b>
    <small>Плейлисты, лайки, история и настройки оформления и DJ. Проверка раз в минуту. Локальные файлы остаются на устройстве.</small></div>
    ${account==='guest'?'<small>Войдите через Discord</small>':'<button class="btn btn-white sm" data-cloud="upload">Отправить в облако</button><button class="btn btn-ghost sm" data-cloud="download">Загрузить из облака</button>'+(enabled?'<button class="btn btn-ghost sm" data-cloud="off">Отключить</button>':'')}
  </div></div>
  <div class="h2">Bliss DJ</div><div class="set-group">
    <div class="set-row"><div><b>Плавный переход</b><small>Для локальных и кэшированных треков в очереди</small></div>
    <div class="seg">${[0,-1,3,6,10].map(v=>`<button data-fade="${v}" class="${Number(s.djFade||0)===v?'active':''}">${v===-1?'Авто':v?v+' с':'Выкл.'}</button>`).join('')}</div></div>
    ${toggle('djLevel','ReplayGain','Выравнивать громкость по тегам трека')}
    ${toggle('djTempo','Подгон темпа','Во время перехода, до ±8% при наличии BPM')}
  </div>`;
}
export function bindExtras(view,{settings,account,save,sync,confirm,notify,refresh}){
  const el=q=>view.querySelector(q);
  const bind=(q,cb)=>view.querySelectorAll(q).forEach(b=>b.onclick=()=>cb(b));
  bind('[data-cloud]',b=>{
    const id=account(),mode=b.dataset.cloud;
    if(mode==='off') return sync(mode);
    confirm('Включить синхронизацию?',mode==='upload'?'Библиотека на этом устройстве заменит облачную копию текущего Discord-аккаунта.':'Облачная копия заменит сетевые треки, плейлисты и настройки на устройстве. Локальные файлы сохранятся.', 'Подтвердить',()=>{if(account()===id) sync(mode);});
  });
  el('#pick-wall').onclick=()=>el('#wall-file').click();
  el('#wall-file').onchange=async e=>{
    const file=e.target.files[0],id=account();
    if(!file) return;
    try{
      const pic=await createImageBitmap(file);
      const scale=Math.min(1,1600/Math.max(pic.width,pic.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,pic.width*scale);canvas.height=Math.max(1,pic.height*scale);
      canvas.getContext('2d').drawImage(pic,0,0,canvas.width,canvas.height);pic.close();
      if(account()!==id) return;
      localStorage.setItem('bliss.wall.'+id,canvas.toDataURL('image/jpeg',.82));
      backdrop(settings(),id);
    }catch{notify('Не удалось сохранить фон. Выберите изображение поменьше.');}
  };
  el('#clear-wall').onclick=()=>{localStorage.removeItem('bliss.wall.'+account());backdrop(settings(),account());};
  el('#wall-alpha').oninput=e=>{settings().wallOpacity=Number(e.target.value);backdrop(settings(),account());save();};
  bind('[data-pref]',b=>{
    const k=b.dataset.pref;
    settings()[k]=b.classList.toggle('on');
    b.setAttribute('aria-pressed',settings()[k]);
    refresh(k);save();
  });
  bind('[data-fade]',b=>{
    settings().djFade=Number(b.dataset.fade);
    view.querySelectorAll('[data-fade]').forEach(el=>el.classList.toggle('active',el===b));
    refresh('djFade');save();
  });
}
