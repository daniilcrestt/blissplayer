'use strict';
const {extend}=require('./premium');
const validId=id=>typeof id==='string' && /^\d{17,20}$/.test(id);
function blocked(row,now=Date.now()) {
  return row?.banUntil===-1 || row?.banUntil>now;
}
function change(rows,owner,actor,{target,action,minutes,reason},now=Date.now()) {
  if (!validId(actor) || !validId(target) || !validId(owner)) throw Error('Неверный Discord ID');
  if (typeof action!=='string') throw Error('Неверное действие');
  const root=actor===owner;
  if (!root && (!rows[actor]?.admin || blocked(rows[actor],now))) throw Error('Нет прав');
  const row={...rows[target]};
  if (action==='lookup') return row;
  if (actor===target || target===owner || (!root && row.admin)) throw Error('Защищённый аккаунт');
  switch(action) {
    case 'month': case 'year':
      row.premiumUntil=extend({active:true,accountId:target,hwid:'remote',expiresAt:row.premiumUntil||0},
        action,target,'remote','admin',now).expiresAt;
      break;
    case 'revoke': row.premiumUntil=0; row.revokedAt=now; break;
    case 'donor': case 'undonor': row.donor=action==='donor'; break;
    case 'admin': case 'unadmin':
      if (!root) throw Error('Только владелец');
      if (action==='admin' && blocked(row,now)) throw Error('Сначала снимите блокировку');
      row.admin=action==='admin';
      break;
    case 'ban': case 'tempban':
      if (action==='tempban' && (!Number.isInteger(minutes)||minutes<1||minutes>525600))
        throw Error('Укажите от 1 до 525600 минут');
      if (typeof reason!=='string'||!reason.trim()||reason.length>200) throw Error('Укажите причину');
      row.reason=reason.trim();
      row.banUntil=action==='ban' ? -1 : now+minutes*60000;
      break;
    case 'unban': row.banUntil=0; row.reason=''; break;
    default: throw Error('Неизвестное действие');
  }
  row.history=[{actor,action,at:now,minutes:action==='tempban'?minutes:null,
    reason:['ban','tempban'].includes(action)?row.reason:''},...(row.history||[])].slice(0,30);
  return row;
}
function effectivePremium(local,row,now=Date.now()) {
  if (blocked(row,now)) return {active:false};
  const paid=local.active && (!row?.revokedAt || local.since>row.revokedAt);
  if (row?.premiumUntil>now && (!paid || (local.expiresAt && local.expiresAt<row.premiumUntil)))
    return {active:true,expiresAt:row.premiumUntil,plan:'gift'};
  return {...local,active:!!paid};
}
module.exports={change,validId,blocked,effectivePremium};
