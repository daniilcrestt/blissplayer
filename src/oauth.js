'use strict';
const http = require('http');
const { shell } = require('electron');

/* -------------------------------------------------- OAuth2 через loopback
   Редирект `http://localhost:<port>/callback` ловим локальным HTTP-сервером:
   вход выполняется в системном браузере. */

function authPage(title, note) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Bliss</title><style>
  html,body{height:100%;margin:0;background:#000;color:#fff;font:500 15px/1.5 system-ui,sans-serif;display:grid;place-items:center}
  .w{text-align:center;padding:24px}
  b{font:700 26px/1.1 system-ui;letter-spacing:-.02em}
  p{color:#9a9a9a;margin:10px 0 0;font-size:13.5px}
  i{display:block;width:54px;height:54px;margin:0 auto 18px;border:1.5px solid #fff;border-radius:50%;animation:sp 1.2s linear infinite;border-top-color:transparent}
  .done i{animation:none;border-top-color:#fff;transform:rotate(45deg);border-radius:6px;height:34px;width:34px;margin-bottom:22px}
  @keyframes sp{to{transform:rotate(360deg)}}
</style></head><body><div class="w"><i></i><b>bliss</b><p>${title}</p>${note ? `<p>${note}</p>` : ''}</div></body></html>`;
}

function loopbackAuth({ authorizeUrl, port, pathName = '/callback', timeoutMs = 180000, parent }) {
  return new Promise((resolve, reject) => {
    const auth=new URL(authorizeUrl);
    const state=auth.searchParams.get('state');
    if (!state || !['https://accounts.google.com','https://discord.com','https://soundcloud.com'].includes(auth.origin) ||
        auth.username || auth.password || auth.searchParams.get('redirect_uri')!==`http://localhost:${port}${pathName}`)
      return reject(Error('Некорректный адрес входа'));
    let settled = false;
    let server = null;
    let timer = null;

    const cleanup = () => {
      clearTimeout(timer);
      closeServer();
      parent?.removeListener('closed',cancel);
    };
    const closeServer = () => {
      if (!server) return;
      try { server.close(); } catch {} // listening-сокет закрывается сразу, порт свободен для повторного входа
      server = null;
    };
    const fail = err => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const cancel=()=>fail(Error('Авторизация отменена'));
    parent?.once('closed',cancel);
    server = http.createServer((req, res) => {
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Connection','close');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
      let u;
      try { u = new URL(req.url, `http://localhost:${port}`); } catch { res.writeHead(400); res.end(); return; }
      if (u.pathname !== pathName) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }
      if (settled || req.method!=='GET' || req.headers.host!==`localhost:${port}` ||
          !req.url.startsWith(pathName+'?') || u.searchParams.get('state')!==state ||
          ['code','state','error'].some(k=>u.searchParams.getAll(k).length>1) ||
          Boolean(u.searchParams.get('code'))===Boolean(u.searchParams.get('error'))) {
        res.writeHead(400); res.end(); return;
      }

      const send = html => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
      };

      const errCode = u.searchParams.get('error');
      if (errCode) {
        send(authPage('Авторизация отменена', 'Можешь закрыть это окно.'));
        fail(new Error(errCode === 'access_denied' ? 'Авторизация отменена' : 'Ошибка авторизации'));
        return;
      }
      const code = u.searchParams.get('code');
      if (!code) { send(authPage('Не пришёл код', 'Попробуй ещё раз.')); fail(new Error('Провайдер не вернул код авторизации')); return; }

      send(authPage('Готово', 'Можешь закрыть это окно — Bliss продолжит сам.'));
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ code, state: u.searchParams.get('state') });
    });

    server.on('error', e => fail(e));
    server.listen(port,'127.0.0.1', () => {
      if (!settled) shell.openExternal(auth.href).catch(fail);
    });

    timer = setTimeout(() => fail(new Error('Время авторизации истекло')), timeoutMs);
  });
}

/* Обмен кода на токен / обновление токена */
async function postForm(url, params) {
  const res = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params).toString()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error=Error(`Авторизация: HTTP ${res.status}`);
    if (data.error==='invalid_grant') error.code='invalid_grant';
    throw error;
  }
  if (typeof data.access_token!=='string' || !data.access_token) throw Error('Не получен токен');
  return data;
}

module.exports = { loopbackAuth, postForm };
