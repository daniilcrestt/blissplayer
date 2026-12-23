'use strict';

const plans = Object.freeze({
  month: {price:1.99, months:1, label:'1 месяц'},
  year: {price:19.99, months:12, label:'1 год'}
});

function active(p, account, hwid, now=Date.now()) {
  return !!(p?.active && p.accountId===account && p.hwid===hwid &&
    (p.expiresAt === undefined || p.expiresAt > now));
}

function extend(previous, plan, account, hwid, via, now=Date.now()) {
  if (!Object.hasOwn(plans,plan)) throw Error('Unknown Premium plan');
  const renewing=active(previous,account,hwid,now);
  if (renewing && previous.expiresAt === undefined) return previous;
  const date=new Date(renewing ? previous.expiresAt : now);
  const day=date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth()+plans[plan].months,1);
  const last=new Date(date);
  last.setUTCMonth(last.getUTCMonth()+1,0);
  date.setUTCDate(Math.min(day,last.getUTCDate()));
  return {active:true, plan, accountId:account, hwid, via,
    since:renewing ? previous.since : now, expiresAt:date.getTime()};
}

module.exports={plans,active,extend};
