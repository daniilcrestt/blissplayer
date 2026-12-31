const key = 'bliss.lastVersion';
export const releaseTitles = {
  '2.0.0': 'Nuk 2.0.0 — Rebrand',
  '1.6.0': 'Nuk 1.6.0 — Essence',
  '1.5.5': 'Nuk 1.5.5 — Instant',
  '1.5.4': 'Nuk 1.5.4 — Behind the Silence'
};
export const releaseNotes = {
  '2.0.0': `🪪 New identity
• The player is now Nuk across the desktop interface, installer and Windows executable.
• Existing profiles, service contracts and update storage remain compatible.

🪟 Windows
• The installer and installed application are named Nuk.
• The existing crystal icon remains the application logo.

Windows x64 · Branding · Compatibility`,
  '1.6.0': `🎧 Home
• Start Wave with a live Silk animation that follows the music.
• Play recent tracks, favorite artists and daily mixes from your library in one click.

🎛️ Controls
• Open Now Playing for an artwork backdrop, larger synced lyrics and a queue with Play Next and Clear.
• Find updates directly below accounts in eight reorganized settings sections. Admin editing tools start collapsed.

🔎 Search and Playback
• Search local files by artist and title in any order. Wave reuses pending recommendations.
• Removed Nuk DJ, its second audio player and transition settings.

Windows x64 · Home · Playback · Search`,
  '1.5.5': `⚡ Instant Playback
• SoundCloud tracks now start in about a second instead of five.
• The next track is prepared in the background for seamless transitions.
• If a source fails, Nuk automatically switches to the same song on the other service.

🔗 Paste & Play
• Copy a YouTube or SoundCloud link anywhere — Nuk offers to play it or add it to the queue.
• Pasting a link inside Nuk works too.

✦ Playback Fixes
• Fixed YouTube tracks stalling or reloading when switching between songs.
• Fixed SoundCloud HLS streams on the media-streaming host.
• Removed the EQ device dropdown; your saved sound profile stays in use.

Windows x64 · Streaming · Playback · Stability`,
  '1.5.4': `🔐 Security & Privacy
• Nuk encrypts your local profile and library with AES-256-GCM.
• Repeated incorrect PINs trigger progressively longer lockouts.
• PIN-protected profiles lock after 15 minutes of inactivity when playback is silent.

☁️ Accounts & Authentication
• Sign in through your system browser. Google sign-in now uses PKCE.
• Switching profiles keeps linked accounts separate.
• With the updated access service, connected Nuk devices sign out at their next session check.

✦ Nuk Premium
• New Premium purchases support digitally signed receipts for offline verification.
• The payment service checks the invoice amount, currency and order before issuing a receipt.
• Administrative actions require fresh account and permission checks.

⚙️ Under the Hood
• The player interface and YouTube run in separate sandboxes.
• Nuk limits local media access to approved files and checks Windows updates before installation.
• Updated dependencies and added automated security checks.

Windows x64 · Security · Privacy · Stability`,
  '1.5.3': [
    'Исправления в Nuk 1.5.3',
    '',
    '• Восстановили воспроизведение YouTube и устранили ошибку «utf-8 is not a valid URL».',
    '• В общем поиске треки YouTube и SoundCloud теперь чередуются. Первые результаты появляются сразу после ответа одного из сервисов.',
    '• Один профиль эквалайзера теперь действует для всех источников. Профили наушников и колонок сохранены.',
    '• В панели текста остались перевод, жалоба и поиск. Редактирование таймингов и ИИ-проверка доступны администраторам.',
    '• Исправили акцент по обложке, в том числе для чёрно-белых изображений.'
  ].join('\n')
};
const valid = v => /^\d+\.\d+\.\d+$/.test(v);
export function shouldShow(previous, current, installed) {
  if (!valid(current)) return false;
  if (!previous) return installed;
  if (!valid(previous)) return false;
  const parts = previous.split('.');
  for (const [i, part] of current.split('.').entries()) {
    const delta = Number(part) - Number(parts[i]);
    if (delta) return delta > 0;
  }
  return false;
}

export function rememberRelease({version, releaseNotes}) {
  if (!valid(version) || typeof releaseNotes !== 'string') return;
  const notes = releaseNotes.replace(/<br\s*\/?>|<\/li>|<\/p>/gi,'\n')
    .replace(/<[^>]*>/g,'').replace(/^.*Full Changelog.*$/gim,'').trim();
  try {
    if (notes) localStorage.setItem('bliss.notes.' + version, notes.slice(0,2000));
  } catch { /* Storage can be disabled. */ }
}

export function showRelease(version, installed) {
  try {
    const previous = localStorage.getItem(key);
    if (!valid(version) || previous === version) return;
    if (!shouldShow(previous, version, installed)) {
      if (!previous) localStorage.setItem(key, version);
      return;
    }
    const dialog = document.createElement('dialog');
    dialog.className = 'release-news';
    dialog.innerHTML = '<small>UPDATE INSTALLED</small><h2></h2><p></p><button autofocus>Got it</button>';
    dialog.querySelector('h2').textContent = releaseTitles[version] ?? 'What’s new in Nuk ' + version;
    dialog.querySelector('p').textContent = releaseNotes[version] ?? (version === '1.5.2'
      ? 'Поиск показывает первые результаты по мере загрузки. Онлайн-треки запускаются без предварительного сохранения на диск. В эквалайзере теперь 15 полос. Обновлены «Каскад», профили и смарт-подборки. В «Пульсе» скрывается фон отсутствующего текста.'
      : version === '1.4.1'
      ? 'В Nuk добавлено 9 акцентных цветов с применением по всему интерфейсу. Исправлен тёмный выпадающий список эквалайзера и обновление смарт-подборки после добавления трека. Администраторы получают Premium автоматически. Добавлен первый совместимый Rust-сервис для локального health/status контроля.'
      : version === '1.3.5'
      ? 'В модерации жалоб добавлена кнопка «Исправить». Она открывает редактор таймингов для текущего трека. ИИ теперь отбрасывает некорректные времена и сохраняет валидные исправления. Если ИИ недоступен, локальная проверка исправляет дублирующиеся и убывающие тайминги.'
      : version === '1.3.4'
      ? 'Редактор таймингов стал удобнее. Нажмите на строку, чтобы сразу перейти к её началу в плеере. После сохранения редактор остаётся открытым, а позиция прокрутки сохраняется для каждого трека.\n\nТакже включены исправления 1.3.3: текст больше не опережает вокал на 150 мс.'
      : version === '1.3.3'
      ? 'Точная синхронизация текста с первым словом строки. Убрано опережение на 150 мс, поэтому следующая строка больше не появляется заранее.\n\nТакже включены изменения 1.3.2: ИИ предлагает новые тайминги строк и показывает отдельный список изменений с прежним и новым временем.\n\nИз 1.3.1: облачная библиотека, Nuk DJ, перевод песен и персональные темы.'
      : version === '1.3.2'
      ? 'ИИ теперь предлагает новые тайминги строк. После применения откроется список изменений с прежним и новым временем. Проверьте отмеченные строки в редакторе перед закреплением для всех.'
      : version === '1.3.1'
      ? 'Облачная библиотека\nВойдите через Discord и выберите в настройках, какую библиотеку сохранить. Плейлисты, лайки, история и часть настроек будут синхронизироваться раз в минуту.\n\nBliss DJ\nВыберите переход на 3, 6 или 10 секунд между локальными и кэшированными треками. Включите ReplayGain и подгон темпа для треков с нужными тегами.\n\nПеревод песен\nНажмите «Перевести» в панели текста. Русский перевод появится под оригиналом и будет подсвечиваться вместе с ним.\n\nПерсональные темы\nВыберите свой фон, настройте его видимость и включите автоматический акцент по обложке.'
      : version === '1.2.21'
      ? '• В настройках оформления можно выбрать один из шести акцентов для обеих тем.\n• Кнопка подтверждения текста обновляется при смене прав администратора.'
      : version === '1.2.17'
      ? '• В светлой теме «Пульса» спетые слова теперь выделяются чёрным.\n• Установщик Windows освобождает папку плеера перед обновлением и защищает от одновременного запуска двух обновлений.'
      : version === '1.2.12'
      ? '• Светлая и тёмная темы в настройках оформления.\n• В «Пульсе» теперь пять визуалов. «Рельеф» заменил «Тор», добавлен «Каскад».\n• После обновления Nuk показывает список изменений.'
      : localStorage.getItem('bliss.notes.' + version) || (!previous
        ? 'После обновления Nuk теперь показывает установленную версию и список изменений. Это окно появится один раз для каждой новой версии.'
        : 'Версия обновлена с ' + previous + ' до ' + version + '. Подробное описание изменений в обновлении отсутствует.'));
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    localStorage.setItem(key, version);
    localStorage.removeItem('bliss.notes.' + version);
  } catch (error) { console.warn('Release notice unavailable', error.name); }
}
