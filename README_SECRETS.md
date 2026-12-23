# Настройка релизной сборки Bliss для Windows

В [GitHub Actions Secrets](https://github.com/daniilcrestt/blissplayer/settings/secrets/actions) добавьте секреты репозитория. Значения из локального файла автоматически в GitHub не отправляются.

| Название | Назначение |
| --- | --- |
| DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET | Discord OAuth |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET | Google OAuth и YouTube |
| SOUNDCLOUD_CLIENT_ID, SOUNDCLOUD_CLIENT_SECRET | SoundCloud OAuth |
| BLISS_LOCAL_AI_KEY | Проверка текстов через Groq |
| CLOUDFLARE_API_TOKEN | Деплой Workers в аккаунт проекта с правом редактирования Workers Scripts |
| BLISS_CRYPTOBOT_TOKEN | Crypto Pay. Можно пропустить, если BLISS_PAYMENT_URL указывает на уже настроенный платёжный сервер |

В [Actions Variables](https://github.com/daniilcrestt/blissplayer/settings/variables/actions) задайте CLOUDFLARE_ACCOUNT_ID для аккаунта, которому принадлежит blissplayer-app.workers.dev. Необязательные BLISS_PAYMENT_URL и BLISS_ACCESS_URL задают адреса платёжного сервера и сервера прав.

## Как работает релиз

1. После тестов workflow передаёт секреты только шагу развёртывания. Скрипт проверяет обязательные значения, создаёт временные JSON для Wrangler в RUNNER_TEMP и удаляет их в finally. Для OAuth и Groq используется bliss-services. При заданном BLISS_CRYPTOBOT_TOKEN также обновляется bliss-payments. Адрес сервиса задан в src/service-contract.js.
2. После проверки сервера скрипт создаёт игнорируемый Git файл src/services.json только с публичными OAuth Client ID и флагом доступности проверки текста. Публичные ID видны в приложении и ссылках авторизации. Релизный клиент отправляет коды авторизации и запросы на обновление сессии сервису Bliss. Сервис использует секреты приложений для обращения к провайдерам. Текст, отправленный на ИИ-проверку, передаётся через этот сервис в Groq. Заголовки и тела запросов логировать нельзя.
3. В Windows-сборке запросы YouTube используют OAuth пользователя. GOOGLE_API_KEY остаётся необязательной настройкой разработки. Ключ Crypto Pay остаётся на платёжном сервере.
4. До публикации scripts/check-package.cjs проверяет структуру публичной конфигурации, отсутствие файлов .env и старого реестра, а также характерных строк приватных ключей. Это дополнительная проверка, а не универсальный сканер секретов.

## Локальная разработка

npm start читает .env и переменные окружения. Локальный npm run dist не имеет доступа к GitHub Secrets. Без сформированного src/services.json вход через сервисы и облачная проверка текста в таком пакете отключены. Релизную сборку запускайте через GitHub Actions после настройки секретов.

При переходе замените приватные ключи, которые уже были в истории Git или распространялись в старых сборках. Удаление из текущих файлов не очищает опубликованные версии и старые коммиты. Замена OAuth-ключей может потребовать повторного входа.
