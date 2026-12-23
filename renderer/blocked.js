document.querySelector('#exit').onclick=()=>window.bliss.win('close');
async function update() {
  const {restriction}=await window.bliss.store.get();
  if (!restriction) return;
  document.querySelector('#until').textContent=restriction.banUntil===-1 ? 'Бессрочно' :
    'До '+new Date(restriction.banUntil).toLocaleString('ru-RU');
  document.querySelector('#reason').textContent=restriction.reason;
}
update();
window.bliss.access.onChange(update);
