const key = 'bliss.lastVersion';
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
    dialog.innerHTML = '<small>ОБНОВЛЕНИЕ УСТАНОВЛЕНО</small><h2></h2><p></p><button autofocus>Понятно</button>';
    dialog.querySelector('h2').textContent = 'Что нового в Bliss ' + version;
    dialog.querySelector('p').textContent = version === '1.5.2'
      ? 'Поиск показывает первые результаты по мере загрузки. Онлайн-треки запускаются без предварительного сохранения на диск. В эквалайзере теперь 15 полос. Обновлены «Каскад», профили и смарт-подборки. В «Пульсе» скрывается фон отсутствующего текста.'
      : version === '1.4.1'
      ? 'В Bliss добавлено 9 акцентных цветов с применением по всему интерфейсу. Исправлен тёмный выпадающий список эквалайзера и обновление смарт-подборки после добавления трека. Администраторы получают Premium автоматически. Добавлен первый совместимый Rust-сервис для локального health/status контроля.'
      : version === '1.3.5'
      ? 'В модерации жалоб добавлена кнопка «Исправить». Она открывает редактор таймингов для текущего трека. ИИ теперь отбрасывает некорректные времена и сохраняет валидные исправления. Если ИИ недоступен, локальная проверка исправляет дублирующиеся и убывающие тайминги.'
      : version === '1.3.4'
      ? 'Редактор таймингов стал удобнее. Нажмите на строку, чтобы сразу перейти к её началу в плеере. После сохранения редактор остаётся открытым, а позиция прокрутки сохраняется для каждого трека.\n\nТакже включены исправления 1.3.3: текст больше не опережает вокал на 150 мс.'
      : version === '1.3.3'
      ? 'Точная синхронизация текста с первым словом строки. Убрано опережение на 150 мс, поэтому следующая строка больше не появляется заранее.\n\nТакже включены изменения 1.3.2: ИИ предлагает новые тайминги строк и показывает отдельный список изменений с прежним и новым временем.\n\nИз 1.3.1: облачная библиотека, Bliss DJ, перевод песен и персональные темы.'
      : version === '1.3.2'
      ? 'ИИ теперь предлагает новые тайминги строк. После применения откроется список изменений с прежним и новым временем. Проверьте отмеченные строки в редакторе перед закреплением для всех.'
      : version === '1.3.1'
      ? 'Облачная библиотека\nВойдите через Discord и выберите в настройках, какую библиотеку сохранить. Плейлисты, лайки, история и часть настроек будут синхронизироваться раз в минуту.\n\nBliss DJ\nВыберите переход на 3, 6 или 10 секунд между локальными и кэшированными треками. Включите ReplayGain и подгон темпа для треков с нужными тегами.\n\nПеревод песен\nНажмите «Перевести» в панели текста. Русский перевод появится под оригиналом и будет подсвечиваться вместе с ним.\n\nПерсональные темы\nВыберите свой фон, настройте его видимость и включите автоматический акцент по обложке.'
      : version === '1.2.21'
      ? '• В настройках оформления можно выбрать один из шести акцентов для обеих тем.\n• Кнопка подтверждения текста обновляется при смене прав администратора.'
      : version === '1.2.17'
      ? '• В светлой теме «Пульса» спетые слова теперь выделяются чёрным.\n• Установщик Windows освобождает папку плеера перед обновлением и защищает от одновременного запуска двух обновлений.'
      : version === '1.2.12'
      ? '• Светлая и тёмная темы в настройках оформления.\n• В «Пульсе» теперь пять визуалов. «Рельеф» заменил «Тор», добавлен «Каскад».\n• После обновления Bliss показывает список изменений.'
      : localStorage.getItem('bliss.notes.' + version) || (!previous
        ? 'После обновления Bliss теперь показывает установленную версию и список изменений. Это окно появится один раз для каждой новой версии.'
        : 'Версия обновлена с ' + previous + ' до ' + version + '. Подробное описание изменений в обновлении отсутствует.');
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    localStorage.setItem(key, version);
    localStorage.removeItem('bliss.notes.' + version);
  } catch (error) { console.warn('Release notice unavailable', error.name); }
}
