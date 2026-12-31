# Nuk 2.0.0 — Rebrand: инструкция для друга

Это исходный код Windows-версии Nuk 2.0.0. Здесь нет пользовательских данных, токенов, кэша или локальных секретов проекта.

## Запуск из исходников

Нужны Windows 10/11 x64 и Node.js LTS.

```powershell
npm ci
npm start
```

`npm start` запускает разработку с отдельным профилем `%APPDATA%\Nuk-Development`. Вход Discord/Google/YouTube включится только после добавления OAuth-ключей в локальный `.env` или использования серверной конфигурации.

## Windows-сборка

```powershell
npm ci
npm run dist
```

Готовый неподписанный установщик появится в `dist\Nuk-Setup-2.0.0.exe`, а запускаемый клиент — в `dist\win-unpacked\Nuk.exe`. Для цифровой подписи и серверных ключей релиза нужны отдельные настройки проекта.

## Проверка

```powershell
npm test
npm run test:security-ui
```

Полезные файлы: `PREVIEW-TEST.md`, `SECURITY-REVIEW.md` и `CHANGELOG.md`.
