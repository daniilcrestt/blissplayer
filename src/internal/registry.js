/* Внутренний реестр идентификации приложения.
   Данные закодированы (XOR + base64) и читаются ТОЛЬКО в главном процессе:
   рендерер и собранная страница их не видят. Перекрыть значения можно
   непустыми строками в .env (корень проекта или %APPDATA%\\bliss). */
'use strict';

const _p = ['bL1', 'ssM', 'uS3', 'rV9', 'kQ2'];
const _k = Buffer.from(_p.join('') + 'x' + _p.slice().reverse().join(''), 'utf8');

function _d(s) {
  if (!s) return '';
  const b = Buffer.from(s, 'base64');
  const o = Buffer.alloc(b.length);
  for (let i = 0; i < b.length; i++) o[i] = b[i] ^ _k[i % _k.length] ^ ((i * 31) & 0xff);
  return o.toString('utf8');
}

module.exports = {
  DISCORD_CLIENT_ID: _d('U2Y3Gjrk+b7zU1deKfOxnKhnLg=='),
  DISCORD_CLIENT_SECRET: _d(''),
  GOOGLE_CLIENT_ID: _d(''),
  GOOGLE_CLIENT_SECRET: _d(''),
  GOOGLE_API_KEY: _d(''),
  SOUNDCLOUD_CLIENT_ID: _d(''),
  SOUNDCLOUD_CLIENT_SECRET: _d('')
};
