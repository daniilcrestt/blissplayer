const actions={
  month:'Добавить месяц Premium', year:'Добавить год Premium', revoke:'Отозвать Premium',
  donor:'Выдать значок донатера', undonor:'Снять значок донатера',
  tempban:'Заблокировать на время', ban:'Заблокировать бессрочно', unban:'Снять блокировку',
  admin:'Назначить администратором', unadmin:'Снять права администратора'
};
const date=value=>new Date(value).toLocaleString('ru-RU');
export function openAccessPanel(m,api,owner,configured,close) {
  m.innerHTML=`<div class="modal-box access-box">
    <div class="picker-head"><h3>Права и блокировки</h3><button class="btn btn-ghost sm" id="ac-close">Закрыть</button></div>
    <form><label>Discord ID</label><div class="ac-line"><input id="ac-id" inputmode="numeric" maxlength="20" placeholder="17–20 цифр" aria-label="Discord ID" required>
    <button class="btn btn-white sm">Найти</button></div></form>
    <p id="ac-info" role="status"></p>
    <section hidden>
      <p id="ac-status"></p>
      <select id="ac-action" aria-label="Действие"><option value="">Выбери действие</option></select>
      <div hidden id="ac-duration" class="ac-line"><input aria-label="Длительность" type="number" min="1" max="525600" value="1"><select aria-label="Единица времени"><option value="60">часов</option><option value="1440">дней</option><option value="1">минут</option></select></div>
      <input id="ac-reason" hidden maxlength="200" placeholder="Причина блокировки" aria-label="Причина блокировки">
      <button id="ac-apply" class="btn btn-white" disabled>Применить</button>
      <details><summary>Журнал изменений</summary><div id="ac-log"></div></details>
    </section></div>`;
  m.hidden=false;
  const q=s=>m.querySelector(s);
  const id=q('#ac-id'),form=q('form'),info=q('#ac-info'),section=q('section');
  const select=q('#ac-action'),duration=q('#ac-duration'),reason=q('#ac-reason'),apply=q('#ac-apply');
  const status=q('#ac-status'),log=q('#ac-log');
  q('#ac-close').onclick=close;
  if (!configured) {
    info.textContent='Сервер управления не подключён к этой сборке. Настройте адрес сервера прав и обновите плеер.';
    form.hidden=true;
    return;
  }
  for(const [key,text] of Object.entries(actions)) {
    if(owner || !['admin','unadmin'].includes(key)) select.add(new Option(text,key));
  }
  let selected='',confirmation='';
  const reset=()=>{
    confirmation='';
    apply.textContent='Применить';
    apply.disabled=!select.value;
    duration.hidden=select.value!=='tempban';
    reason.hidden=!['ban','tempban'].includes(select.value);
  };
  section.oninput=reset;
  select.onchange=reset;
  id.oninput=()=>{selected='';section.hidden=true;info.textContent='';reset();};
  function show(result) {
    const row=result.row,now=Date.now();
    selected=result.id;
    const ban=row.banUntil===-1?'Бессрочный бан':row.banUntil>now?'Бан до '+date(row.banUntil):'Блокировок нет';
    status.textContent=[result.owner?'Владелец':row.admin?'Администратор · нужен YouTube':'Пользователь',
      row.premiumUntil>now?'Подарочный Premium до '+date(row.premiumUntil):'Нет активного подарочного Premium',
      row.donor===undefined?'Значок по донатам':row.donor?'Значок выдан':'Значок снят',
      ban+(row.reason && (row.banUntil===-1 || row.banUntil>now)?' · '+row.reason:'')].join('\n');
    log.replaceChildren();
    for(const h of row.history||[]) {
      const p=document.createElement('p');
      p.textContent=[date(h.at),h.actor,actions[h.action],h.minutes?h.minutes+' мин':'',h.reason].filter(Boolean).join(' · ');
      log.append(p);
    }
    if(!log.children.length) log.textContent='Изменений пока нет';
    section.hidden=false;
    select.value=''; reason.value=''; reset();
  }
  async function run(input) {
    id.disabled=true;form.querySelector('button').disabled=true;section.inert=true;
    info.textContent='Проверяем права…';
    try {
      const result=await api.manage(input);
      if(!form.isConnected) return;
      show(result);
      info.textContent=(input.action==='lookup'?'Запись по ID ':'Изменения сохранены для ')+selected;
    } catch(e) {
      info.textContent=String(e.message).split('Error: ').pop();
      reset();
    } finally {id.disabled=false;form.querySelector('button').disabled=false;section.inert=false;}
  }
  form.onsubmit=e=>{
    e.preventDefault();
    if(!/^\d{17,20}$/.test(id.value)) {info.textContent='Проверь Discord ID';return;}
    section.hidden=true;
    run({target:id.value,action:'lookup'});
  };
  apply.onclick=()=>{
    const action=select.value;
    if(!action || selected!==id.value) return;
    const input={target:selected,action};
    if(!reason.hidden) {
      input.reason=reason.value.trim();
      if(!input.reason) {info.textContent='Укажи причину блокировки';return;}
    }
    if(!duration.hidden) {
      input.minutes=Number(duration.querySelector('input').value)*Number(duration.querySelector('select').value);
      if(!Number.isInteger(input.minutes)||input.minutes<1||input.minutes>525600) {
        info.textContent='Срок от одной минуты до 365 дней';return;
      }
    }
    if(confirmation!==JSON.stringify(input)) {
      confirmation=JSON.stringify(input);
      info.textContent=actions[action]+' · '+selected+(input.minutes?' · '+input.minutes+' мин':'');
      apply.textContent='Подтвердить';return;
    }
    confirmation='';
    run(input);
  };
  id.focus();
}
