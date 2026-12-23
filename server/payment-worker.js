/**
 * Bliss payment worker — Cloudflare Worker + KV.
 *
 * Роль: держит секретный ключ провайдера (Lemon Squeezy / Paddle-совместимый
 * флоу ниже написан под Lemon Squeezy API), создаёт чекауты, принимает
 * подписанные вебхуки оплаты и отдаёт приложению статус по коду активации.
 *
 * Секреты/env (wrangler secret put):
 *   LS_API_KEY          — API key Lemon Squeezy
 *   LS_STORE_ID         — ID магазина
 *   LS_PRODUCT_DONATE   — ID продукта-доната (pay-what-you-want)
 *   LS_PRODUCT_PREMIUM  — ID продукта Premium ($5, license key включён)
 *   LS_WEBHOOK_SECRET   — секрет вебхука
 * KV binding: ACTIVATIONS
 *
 * Маршруты:
 *   GET  /checkout?code=..&amount=..&premium=0|1  -> 302 на hosted checkout провайдера
 *   POST /webhook                                  -> проверка подписи X-Signature, отметка paid:<code>
 *   GET  /entitlement?code=..                      -> {paid, amount, premium}
 */
const LS_API = 'https://api.lemonsqueezy.com/v1';

async function hmacHex(secret, data) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function createCheckout(env, { code, amountCents, premium }) {
  const productId = premium ? env.LS_PRODUCT_PREMIUM : env.LS_PRODUCT_DONATE;
  const res = await fetch(`${LS_API}/checkouts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.LS_API_KEY}`,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      data: {
        type: 'checkouts',
        attributes: {
          custom_price: amountCents,
          product_options: { name: premium ? 'Bliss Premium' : 'Bliss Donation' },
          checkout_data: { custom: { activation_code: code, premium: premium ? '1' : '0' } },
          redirect_url: `blissapp://activated?code=${encodeURIComponent(code)}`
        },
        relationships: {
          store: { data: { type: 'stores', id: String(env.LS_STORE_ID) } },
          product: { data: { type: 'products', id: String(productId) } }
        }
      }
    })
  });
  const data = await res.json().catch(() => null);
  return data?.data?.attributes?.url || null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') return Response.json({ ok: true });

    if (url.pathname === '/checkout' && request.method === 'GET') {
      const code = url.searchParams.get('code') || '';
      const amount = Math.max(1, Number(url.searchParams.get('amount')) || 0);
      const premium = url.searchParams.get('premium') === '1';
      if (!/^[a-f0-9]{16,}$/i.test(code)) return Response.json({ error: 'bad code' }, { status: 400 });
      await env.ACTIVATIONS.put(`pending:${code}`, JSON.stringify({ amount, premium, at: Date.now() }), { expirationTtl: 86400 });
      const checkoutUrl = await createCheckout(env, { code, amountCents: Math.round(amount * 100), premium });
      if (!checkoutUrl) return Response.json({ error: 'checkout create failed' }, { status: 502 });
      return Response.redirect(checkoutUrl, 302);
    }

    if (url.pathname === '/webhook' && request.method === 'POST') {
      const raw = await request.text();
      const sig = request.headers.get('x-signature') || '';
      const expected = await hmacHex(env.LS_WEBHOOK_SECRET, raw);
      if (!timingSafeEqual(sig, expected)) return new Response('bad signature', { status: 401 });
      let payload;
      try { payload = JSON.parse(raw); } catch { return new Response('bad json', { status: 400 }); }
      if (payload?.meta?.event_name === 'order_created') {
        const custom = payload.meta.custom_data || {};
        const code = custom.activation_code || '';
        if (code) {
          const pending = JSON.parse((await env.ACTIVATIONS.get(`pending:${code}`)) || '{}');
          const totalCents = Number(payload.data?.attributes?.total) || 0;
          await env.ACTIVATIONS.put(`paid:${code}`, JSON.stringify({
            paid: true,
            amount: totalCents ? totalCents / 100 : pending.amount,
            premium: custom.premium === '1' || !!pending.premium,
            at: Date.now()
          }), { expirationTtl: 86400 * 30 });
        }
      }
      return new Response('ok');
    }

    if (url.pathname === '/entitlement' && request.method === 'GET') {
      const code = url.searchParams.get('code') || '';
      const paid = await env.ACTIVATIONS.get(`paid:${code}`);
      if (!paid) return Response.json({ paid: false });
      return Response.json({ paid: true, ...JSON.parse(paid) });
    }

    return new Response('not found', { status: 404 });
  }
};
