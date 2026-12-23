// Проверка ключей на своём ПК перед вставкой в приложение.
// Использование (PowerShell, в папке проекта):
//   $env:BLISS_CRYPTOBOT_TOKEN="токен_из_@CryptoBot"
//   $env:BLISS_LOCAL_AI_KEY="ключ_groq_gsk_..."
//   node scripts/test-apis.mjs
// Ключи никуда не записываются и не отправляются, кроме самих API выше.

const cryptoToken = process.env.BLISS_CRYPTOBOT_TOKEN || '';
const aiKey = process.env.BLISS_LOCAL_AI_KEY || '';

async function testCryptoBot() {
  if (!cryptoToken) {
    console.log('[CryptoBot] BLISS_CRYPTOBOT_TOKEN не задан — задай env перед запуском (см. .env.example)');
    return;
  }
  try {
    const res = await fetch('https://pay.crypt.bot/api/getMe', {
      headers: { 'Crypto-Pay-API-Token': cryptoToken }
    });
    const data = await res.json().catch(() => null);
    if (data?.ok) {
      const r = data.result || {};
      console.log(`[CryptoBot] OK: app_id=${r.app_id} app_name=${r.app_name} commission=${r.commission_rate}%`);
    } else {
      console.log('[CryptoBot] ОШИБКА: ' + JSON.stringify(data).slice(0, 300));
    }
  } catch (e) {
    console.log('[CryptoBot] СЕТЬ/ОШИБКА: ' + e.message);
  }
}

async function testAi() {
  if (!aiKey.startsWith('gsk_')) {
    console.log('[AI] BLISS_LOCAL_AI_KEY не задан или не gsk_-ключ Groq — задай env перед запуском');
    return;
  }
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: 'Bearer ' + aiKey }
    });
    const text = await res.text();
    if (res.ok) {
      try {
        const j = JSON.parse(text);
        console.log('[AI] OK, модели: ' + (j.data || []).map(m => m.id).join(', '));
      } catch {
        console.log('[AI] OK, ответ: ' + text.slice(0, 200));
      }
    } else {
      console.log(`[AI] HTTP ${res.status}: ` + text.slice(0, 300));
    }
  } catch (e) {
    console.log('[AI] Сервер недоступен (api.groq.com): ' + e.message);
  }
}

await testCryptoBot();
await testAi();
