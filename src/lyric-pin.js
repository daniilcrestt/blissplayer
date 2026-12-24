'use strict';
const validTrack=id=>typeof id==='string' && /^(yt:[\w-]{11}|sc:\d{1,20})$/.test(id);
function validate(id,lines) {
  if(!validTrack(id) || !Array.isArray(lines) || !lines.length || lines.length>1000)
    throw Error('Нужен синхронизированный текст YouTube или SoundCloud');
  let previous=0;
  const synced=lines.map(({t,text})=>{
    if(!Number.isFinite(t) || t<previous || t>86400 || typeof text!=='string' || text.length>1000)
      throw Error('Проверьте порядок и время строк');
    previous=t;
    return {t,text};
  });
  if(!synced.some(l=>l.text.trim()) || new TextEncoder().encode(JSON.stringify(synced)).length>90000)
    throw Error('Текст пустой или слишком большой');
  return synced;
}
module.exports={validTrack,validate};
