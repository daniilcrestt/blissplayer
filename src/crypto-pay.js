'use strict';

const {plans}=require('./premium');
function validate(order) {
  if (!order || typeof order.code !== "string" || !/^[0-9a-f]{32}$/.test(order.code) ||
      typeof order.amount !== 'number' || !Number.isSafeInteger(Math.round(order.amount*100)) ||
      order.amount <= 0 || Number(order.amount.toFixed(2)) !== order.amount)
    throw Error('Invalid order');
}
function invoiceLink(url) {
  const u = new URL(url);
  if (u.origin !== 'https://t.me' || u.username || u.password ||
      !/^\/cryptobot$/i.test(u.pathname) || !u.searchParams.get('start'))
    throw Error('Invalid payment link');
  return u.href;
}
function invoiceId(id) {
  if (!/^[1-9]\d{0,19}$/.test(String(id))) throw Error('Invalid invoice');
  return String(id);
}
async function post(url, body, headers={}) {
  const response = await fetch(url, {
    method:'POST', redirect:'manual', signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(body)
  });
  if (!response.ok) throw Error('Payment HTTP '+response.status);
  return response.json();
}

async function transact(order, {token, gateway}) {
  validate(order);
  const {code, amount, plan='donation'} = order;
  if (plan!=='donation' && (!Object.hasOwn(plans,plan) || plans[plan].price!==amount))
    throw Error('Invalid plan');
  if (order.subject!==undefined && !/^[a-f0-9]{64}$/.test(order.subject)) throw Error('Invalid subject');
  const payload=(plan==='donation' ? code : plan+':'+code)+(order.subject?':'+order.subject:'');
  const id = order.id == null ? null : invoiceId(order.id);
  if (gateway) {
    const data = await post(gateway,{code,amount,id,plan,subject:order.subject,previous:order.previous});
    if (id) return {paid:data.paid===true && data.id===id, id,...(order.subject?{receipt:data.receipt}:{})};
    if (order.subject && !data.signed) throw Error('Signed payments unavailable');
    return {url:invoiceLink(data.url),id:invoiceId(data.id)};
  }
  if (!token) throw Error('Missing configuration');
  const data = await post('https://pay.crypt.bot/api/'+(id?'getInvoices':'createInvoice'),
    id ? {invoice_ids:id} : {
      currency_type:'crypto',asset:'USDT',amount:amount.toFixed(2),
      description:plan==='donation' ? 'Bliss — поддержка проекта' : 'Bliss Premium — '+plans[plan].label,payload,allow_comments:false,expires_in:600
    },{'Crypto-Pay-API-Token':token});
  if (data.ok!==true || !data.result) throw Error('Crypto Pay request failed');
  if (!id) {
    const inv=data.result;
    return {url:invoiceLink(inv.bot_invoice_url || inv.pay_url),id:invoiceId(inv.invoice_id)};
  }
  const paid=data.result.items.find(inv=>String(inv.invoice_id)===id && inv.payload===payload &&
    inv.status==='paid' && inv.asset==='USDT' && Number(inv.amount)===amount);
  return {id,paid:!!paid,...(order.subject&&paid?{paidAt:Date.parse(paid.paid_at)}:{})};
}
module.exports={transact};
