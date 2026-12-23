'use strict';
const SYSTEM = 'Ты проверяешь синхронизированные тексты песен. Отвечай только JSON: {"score":0-100,"verdict":"ok|warn|fail","confidence":0.0-1.0,"issues":["..."],"suggestions":["Проблема: description","Решение: suggested fix"]}. Ищи реальные проблемы: пропущенные или дублирующиеся строки; странные паузы или наложения таймингов (две строки на одной секунде, слишком большой разрыв там, где должен быть вокал); лишние строки, мусор и метаданные с Genius, не относящиеся к тексту песни; тайминги вне длительности трека и немонотонность. Issues и suggestions пиши по-русски, конкретно, со ссылкой на номер строки и секунду. Если проблем нет — score 95–100, verdict ok, issues [], suggestions []. Никакого текста вне JSON.';
const MODELS = ['openai/gpt-oss-20b','qwen/qwen3.8-27b','openai/gpt-oss-120b'];
const SERVICES_URL = 'https://bliss-services.blissplayer-app.workers.dev';
const REDIRECT = {
  discord: 'http://localhost:4820/callback',
  google: 'http://localhost:4821/callback',
  soundcloud: 'http://localhost:4822/callback'
};
const AUTH_PORT = { discord: 4820, google: 4821, soundcloud: 4822 };
const TOKEN_URL = {
  discord: 'https://discord.com/api/oauth2/token',
  google: 'https://oauth2.googleapis.com/token',
  soundcloud: 'https://api-auth.soundcloud.com/oauth2/token'
};

module.exports = {SYSTEM,MODELS,SERVICES_URL,REDIRECT,AUTH_PORT,TOKEN_URL};
