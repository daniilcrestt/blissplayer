# Bliss для Android (отдельная версия)

Мобильная версия плеера — отдельный проект на Capacitor. Десктопный Electron не портируется:
здесь свои лёгкие веб-интерфейс и плеер, визуал повторяет десктопный «Пульс»
(сфера из точек, строки текста над доком, режимы Сфера/Шёлк/Галактика/Тор).

## Что умеет (v1)

- Экран «Пульс»: canvas-анимация (4 режима), строки текста prev/now/next над доком.
- Поиск по YouTube (Innertube) и воспроизведение через официальный YouTube IFrame API.
- Синхронизированные тексты с LRCLIB.
- Очередь из результатов поиска: prev/next, shuffle, repeat, перемотка по прогрессу, лайк (localStorage).
- Если поиск/сеть недоступны — показываются демо-треки.

## Чего пока нет (фаза 2)

- Фоновая музыка при выключенном экране — нужен Kotlin-плагин Media3/ExoPlayer.
- Оффлайн-загрузки и локальные файлы телефона (SAF) — отдельный нативный плагин.
- Комнаты, аккаунты Discord/Google, модерация.

## Сборка APK

Нужно: Node LTS, JDK 17 (в Android Studio свой JBR подойдёт) и Android SDK
(версия — в `android/variables.gradle`), проще всего поставить Android Studio.

```bash
cd bliss-android
npm install
npx cap sync
```

Дальше любой вариант:

1. **Android Studio:** `npx cap open android` → кнопка Run на эмуляторе/устройстве,
   или Build → Build APK.
2. **Командная строка:**

```powershell
cd android
.\gradlew.bat assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

После изменения файлов в `www/` запускать `npm run sync` (копирует веб в нативный проект).

### Релизная подпись

```powershell
keytool -genkeypair -keystore bliss-release.keystore -alias bliss -keyalg RSA -keysize 2048 -validity 10000
```

Ключ хранить вне репозитория (в `.gitignore` уже есть `*.keystore`), прописать
`signingConfigs` в `android/app/build.gradle`, затем:

```powershell
.\gradlew.bat assembleRelease   # APK для сайта/GitHub
.\gradlew.bat bundleRelease     # AAB для Google Play
```

## Структура

- `www/index.html`, `www/styles.css`, `www/app.js` — всё приложение (без сборки, чистый JS).
- `capacitor.config.json` — appId `app.bliss.player`, webDir `www`.
- `android/` — сгенерированный нативный проект (не редактировать вручную то, что генерирует Capacitor).
