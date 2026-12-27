'use strict';
const pin=document.querySelector('#pin');
const go=document.querySelector('#go');
document.querySelector('#exit').onclick=()=>window.bliss.close();
pin.onkeydown=e=>{if(e.key==='Enter') go.click();};
go.onclick=async()=>{
  go.disabled=true;
  const value=pin.value;
  pin.value='';
  try { await window.bliss.unlock(value); }
  catch(e) {
    document.querySelector('p').textContent=e.message.includes('попыток')?'Слишком много попыток. Попробуйте позже.':'Не удалось разблокировать профиль';
    go.disabled=false;
    pin.focus();
  }
};
