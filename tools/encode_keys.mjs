/* Кодирует ключи OAuth в закодированный модуль src/internal/registry.js
   Запуск (ключи берутся из окружения, наружу не печатаются):
     $env:DISCORD_CLIENT_ID='...'; $env:DISCORD_CLIENT_SECRET='...';
     node tools/encode_keys.mjs
   Незаданные в окружении ключи сохраняют значения, уже лежащие в registry.js,
   а не затираются пустой строкой. В релизе окружение заполняет CI из GitHub Secrets. */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'src', 'internal', 'registry.js');

const NAMES = [
  'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_API_KEY',
  'SOUNDCLOUD_CLIENT_ID', 'SOUNDCLOUD_CLIENT_SECRET'
];

// Ключ шифрования: ни в одном файле проекта целиком не хранится
const PARTS = ['bL1', 'ssM', 'uS3', 'rV9', 'kQ2'];
const XORKEY = Buffer.from(PARTS.join('') + 'x' + PARTS.slice().reverse().join(''), 'utf8');

function enc(plain) {
  if (!plain) return '';
  const src = Buffer.from(String(plain), 'utf8');
  const out = Buffer.alloc(src.length);
  for (let i = 0; i < src.length; i++) out[i] = src[i] ^ XORKEY[i % XORKEY.length] ^ ((i * 31) & 0xff);
  return out.toString('base64');
}

let existing = {};
try { existing = createRequire(import.meta.url)(OUT); } catch { /* первого запуска ещё нет */ }
const values = Object.fromEntries(NAMES.map(n => [n, (process.env[n] || '').trim() || (existing[n] || '').trim()]));
const filled = NAMES.filter(n => values[n]);
if (!filled.length) console.log('внимание: ни один ключ не задан — все слоты будут пустыми');

const body = NAMES.map(n => `  ${n}: _d('${enc(values[n])}')`).join(',\n');

const code = `/* Внутренний реестр идентификации приложения.
   Данные закодированы (XOR + base64) и читаются ТОЛЬКО в главном процессе:
   рендерер и собранная страница их не видят. Перекрыть значения можно
   непустыми строками в .env (корень проекта или %APPDATA%\\\\bliss). */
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
${body}
};
`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, code, 'utf8');
console.log('записан', OUT, '· закодировано значений:', filled.length);
