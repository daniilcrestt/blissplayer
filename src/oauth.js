'use strict';
const http = require('http');
const { BrowserWindow } = require('electron');

/* -------------------------------------------------- OAuth2 через loopback
   Редирект `http://localhost:<port>/callback` ловим локальным HTTP-сервером:
   не нужен свой сервер-посредник, а окно авторизации открывается прямо
   внутри Bliss (не выкидывая пользователя в браузер). */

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

/* Окно авторизации: обычный BrowserWindow, который сам ходит на
   discord.com / accounts.google.com / soundcloud.com */
function openAuthWindow(url, parent) {
  const w = new BrowserWindow({
    width: 540, height: 740,
    show: true,
    parent: parent || undefined,
    modal: false,
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    title: 'Вход — Bliss',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  w.setMenu(null);
  w.loadURL(url).catch(() => {});
  return w;
}

function loopbackAuth({ authorizeUrl, port, pathName = '/callback', timeoutMs = 180000, parent }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let server = null;
    let authWin = null;
    let timer = null;

    const cleanup = () => {
      clearTimeout(timer);
      closeServer();
      try { if (authWin && !authWin.isDestroyed()) authWin.destroy(); } catch {}
      authWin = null;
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

    server = http.createServer((req, res) => {
      let u;
      try { u = new URL(req.url, `http://localhost:${port}`); } catch { res.writeHead(400); res.end(); return; }
      if (u.pathname !== pathName) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }

      const send = html => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
      };

      const errCode = u.searchParams.get('error');
      if (errCode) {
        send(authPage('Авторизация отменена', 'Можешь закрыть это окно.'));
        fail(new Error(errCode === 'access_denied' ? 'Авторизация отменена' : u.searchParams.get('error_description') || errCode));
        return;
      }
      const code = u.searchParams.get('code');
      if (!code) { send(authPage('Не пришёл код', 'Попробуй ещё раз.')); fail(new Error('Провайдер не вернул код авторизации')); return; }

      send(authPage('Готово', 'Можешь закрыть это окно — Bliss продолжит сам.'));
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      closeServer(); // порт отдаём сразу, чтобы повторный вход не упёрся в EADDRINUSE
      resolve({ code, state: u.searchParams.get('state') });
      setTimeout(() => { try { if (authWin && !authWin.isDestroyed()) authWin.destroy(); } catch {} authWin = null; }, 600);
    });

    server.on('error', e => fail(e));
    // Без хоста — слушаем и 127.0.0.1, и ::1 (localhost резолвится по-разному)
    server.listen(port, () => {
      authWin = openAuthWindow(authorizeUrl, parent);
      authWin.on('closed', () => fail(new Error('Авторизация отменена')));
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
    throw new Error(data.error_description || data.error || data.message || `HTTP ${res.status} от ${new URL(url).host}`);
  }
  return data;
}

module.exports = { loopbackAuth, postForm };
