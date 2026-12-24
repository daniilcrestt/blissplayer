'use strict';
const { net } = require('electron');

const GENIUS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Псевдо-артисты переводов, романизаций и разборов на Genius
const GENIUS_META_ARTIST_RE = /genius\s*(english|romaniz|traduc|türk|deutsch|français|france|brasil|italia|polsk|español|hebrew|arab|japan|korea|china|русск|ukrain|persian|azerbaijan|vietnam|thai|portugu|nederland)|tłumaczenia\s*genius|(?<![\p{L}\p{N}])(translations?|romanizations?|romanisations?|перевод|tracklist|annotated)(?![\p{L}\p{N}])|риса\s+за\s+творчество|(?<![\p{L}\p{N}])rzt(?![\p{L}\p{N}])/iu;

// Модификаторы скорости/тональности
const SLOWED_RE = /(?<![\p{L}\p{N}])(slowed|замедлен[\p{L}]*|daycore)(?![\p{L}\p{N}])/iu;
const SPED_RE = /(?<![\p{L}\p{N}])(sped\s*up|speed\s*up|nightcore|ускорен[\p{L}]*)(?![\p{L}\p{N}])/iu;

// Теги мусора в скобках и хвостах названий (с честными Unicode-границами для кириллицы)
const BRACKET_JUNK_RE = /(?<![\p{L}\p{N}])(official|офиц[\p{L}]*|lyrics?|текст|audio|аудио|video|видео|клип|music\s*video|mood\s*video|visuali[sz]er|hd|hq|4k|премьера|prod\.?|produced\s+by|slowed|reverb|sped\s*up|speed\s*up|nightcore|daycore|bass\s*boost[\p{L}]*|8d|tiktok|tik\s*tok|edit|radio\s*edit|extended|original\s*mix|club\s*mix|vip|deluxe|bonus|remaster[\p{L}]*|live|snippet|loop|w\/o|without|без|full|version|версия|минус[\p{L}]*|караоке|karaoke|instrumental|инструментал)(?![\p{L}\p{N}])/iu;

// Бесполезные имена загрузчиков (репостеры / заглушки)
const GENERIC_UPLOADER_RE = /^(soundcloud|youtube|неизвестный\s+артист|unknown(\s+artist)?|various(\s+artists)?|topic|music|audio)$/iu;

/* ----------------------------------------------------- нормализация строк */
function decodeHtmlEntities(str) {
  if (!str) return '';
  const named = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…'
  };
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return named[code] ?? m;
  });
}

// Схлопываем стилизованные р а з р я д к и вроде «M D M A» → «MDMA»
function collapseSpacedLetters(s) {
  return String(s || '').replace(
    /(?<![\p{L}\p{N}])([\p{L}])(?:\s+([\p{L}])){2,7}(?![\p{L}\p{N}])/gu,
    m => m.replace(/\s+/g, '')
  );
}

// Приводим кириллицу/латиницу к единому нижнему регистру без пунктуации (ё → е)
function normText(s) {
  return collapseSpacedLetters(String(s || ''))
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/['’`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Простая фонетическая транслитерация RU → LAT, чтобы сравнивать «Элджей» и «Eldzhey», «Федук» и «Feduk»
const RU_TO_LAT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
  ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
};
function toLatinPhonetic(s) {
  const n = normText(s);
  let out = '';
  for (const ch of n) out += RU_TO_LAT[ch] !== undefined ? RU_TO_LAT[ch] : ch;
  return out.replace(/y+/g, 'y').replace(/([aeiou])\1+/g, '$1');
}

/* ------------------------------------------- нечёткое сходство (опечатки) */
function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (a.length > b.length) [a, b] = [b, a];
  const prev = new Uint16Array(a.length + 1);
  const curr = new Uint16Array(a.length + 1);
  for (let i = 0; i <= a.length; i++) prev[i] = i;
  for (let j = 1; j <= b.length; j++) {
    curr[0] = j;
    const bj = b.charCodeAt(j - 1);
    for (let i = 1; i <= a.length; i++) {
      const cost = a.charCodeAt(i - 1) === bj ? 0 : 1;
      curr[i] = Math.min(prev[i] + 1, curr[i - 1] + 1, prev[i - 1] + cost);
    }
    prev.set(curr);
  }
  return prev[a.length];
}

function diceBigrams(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const map = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  let inter = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const c = map.get(bg) || 0;
    if (c > 0) { map.set(bg, c - 1); inter++; }
  }
  return (2 * inter) / (a.length - 1 + b.length - 1);
}

// Сходство двух строк [0..1] с учётом опечаток (bulagari ≈ bulgari) и транслита (элджей ≈ eldzhey)
function fuzzySim(rawA, rawB) {
  const a = normText(rawA), b = normText(rawB);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const scorePair = (x, y) => {
    if (!x || !y) return 0;
    if (x === y) return 1;
    const maxLen = Math.max(x.length, y.length);
    const lev = 1 - levenshtein(x, y) / maxLen;
    const dice = diceBigrams(x, y);
    // Пословное нечёткое совпадение
    const wa = x.split(' '), wb = y.split(' ');
    let tokSum = 0;
    for (const w1 of wa) {
      let best = 0;
      for (const w2 of wb) {
        const ml = Math.max(w1.length, w2.length);
        const s = 1 - levenshtein(w1, w2) / ml;
        if (s > best) best = s;
      }
      tokSum += best;
    }
    const tokRecall = tokSum / wa.length;
    let tokSumB = 0;
    for (const w2 of wb) {
      let best = 0;
      for (const w1 of wa) {
        const ml = Math.max(w1.length, w2.length);
        const s = 1 - levenshtein(w1, w2) / ml;
        if (s > best) best = s;
      }
      tokSumB += best;
    }
    const tokF1 = (2 * tokRecall * (tokSumB / wb.length)) / Math.max(1e-6, tokRecall + tokSumB / wb.length);
    return Math.max(lev, dice * 0.5 + tokF1 * 0.5, tokF1 * 0.92);
  };
  return Math.max(scorePair(a, b), scorePair(toLatinPhonetic(a), toLatinPhonetic(b)) * 0.95);
}

// Варианты названия из строки Genius (например «Розовое вино (Rosé Wine)» → ['Розовое вино (Rosé Wine)', 'Розовое вино', 'Rosé Wine'])
function expandTitleVariants(title) {
  const raw = String(title || '').replace(/\*+$/g, '').trim();
  if (!raw) return [];
  const out = new Set([raw]);
  const withoutParens = raw.replace(/\s*[\(\[\{][^\)\]\}]*[\)\]\}]\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (withoutParens) out.add(withoutParens);
  for (const m of raw.matchAll(/[\(\[\{]([^\)\]\}]*)[\)\]\}]/g)) {
    const inside = m[1].trim();
    if (inside && !BRACKET_JUNK_RE.test(inside) && !/^(feat|ft)\b/i.test(inside)) out.add(inside);
  }
  return [...out];
}

// Удаление даже вложенных круглых скобок без висячих «)»
function stripBalancedParens(str) {
  let s = String(str || '');
  let prev;
  do {
    prev = s;
    s = s.replace(/\s*\([^()]*\)/g, ' ');
  } while (s !== prev);
  return s.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
}

function splitArtistList(str) {
  const raw = String(str || '').trim();
  if (!raw) return [];
  const items = [];
  for (const m of raw.matchAll(/\(([^()]+)\)/g)) {
    const sub = m[1].replace(/^(feat\.?|ft\.?)\s+/i, '').trim();
    if (sub && !BRACKET_JUNK_RE.test(sub)) {
      for (const p of sub.split(/\s*(?:,|&|\+|\/|\bx\b|\band\b|\bи\b|\bfeat\.?\b|\bft\.?\b)\s*/i)) {
        if (p.trim()) items.push(p.trim());
      }
    }
  }
  const noParens = stripBalancedParens(raw);
  for (const p of noParens.split(/\s*(?:,|&|\+|\/|\bx\b|\band\b|\bи\b|\bfeat\.?\b|\bft\.?\b|\bvs\.?\b)\s*/i)) {
    const clean = p.trim();
    if (clean) items.push(clean);
  }
  return [...new Set(items)];
}

/* --------------------- разбор грязного трека на настоящее имя и артистов */
function parseTrackIdentity(track) {
  const rawTitle = collapseSpacedLetters(String(track.title || '').trim());
  const rawArtist = collapseSpacedLetters(String(track.artist || '').trim());

  const isSlowed = SLOWED_RE.test(rawTitle);
  const isSpedUp = SPED_RE.test(rawTitle);
  const wantsRemix = /(?<![\p{L}\p{N}])(remix|ре-?микс)(?![\p{L}\p{N}])/iu.test(rawTitle);
  const wantsCover = /(?<![\p{L}\p{N}])(cover|кавер)(?![\p{L}\p{N}])/iu.test(rawTitle);
  const wantsLive = /(?<![\p{L}\p{N}])(live|концерт[\p{L}]*)(?![\p{L}\p{N}])/iu.test(rawTitle);

  const featArtists = [];
  const excludedArtists = [];
  // Вытаскиваем feat. и (w/o ...) из скобок до их очистки
  let working = rawTitle.replace(/\.(mp3|m4a|flac|wav|ogg|opus|webm|aac)$/i, '');
  working = working.replace(/#[\p{L}\p{N}_]+/gu, ' ');

  working = working.replace(/[\(\[\{]([^\)\]\}]*)[\)\]\}]/g, (full, inner) => {
    const woMatch = inner.match(/^(?:w\/o|without|без)\s+(.+)$/iu);
    if (woMatch) {
      excludedArtists.push(...splitArtistList(woMatch[1]));
      return ' ';
    }
    const featMatch = inner.match(/^(?:feat\.?|ft\.?|featuring|with|при\s+уч\.?)\s+(.+)$/iu);
    if (featMatch) {
      featArtists.push(...splitArtistList(featMatch[1]));
      return ' ';
    }
    if (BRACKET_JUNK_RE.test(inner)) return ' ';
    return full;
  });

  // Хвосты вроде «- Slowed + Reverb» или «| Official Video»
  working = working
    .replace(/\s*[\|\/\/]\s*.*$/g, m => (BRACKET_JUNK_RE.test(m) ? ' ' : m))
    .replace(/\b(?:prod\.?\s*(?:by)?|produced\s+by)\s+[^-–—\(\[\]]+$/iu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let titleCandidate = working;
  let embeddedArtists = [];

  // Проверяем «Артист - Название» внутри заголовка
  const dashParts = working.split(/\s+[-–—]\s+/);
  if (dashParts.length >= 2) {
    const left = dashParts[0].trim();
    let right = dashParts.slice(1).join(' - ').trim();
    // Если правая часть сама была модификатором («Песня - Slowed + Reverb»), не путаем песню с артистом
    if (BRACKET_JUNK_RE.test(right) && !normText(right.replace(BRACKET_JUNK_RE, ''))) {
      titleCandidate = left;
    } else if (left.length >= 2 && right.length >= 1) {
      embeddedArtists = splitArtistList(left);
      titleCandidate = right;
    }
  }

  // Убираем inline «feat. X» из названия песни, сохраняя X в список артистов
  titleCandidate = titleCandidate.replace(/\s+(?:feat\.?|ft\.?|featuring|при\s+уч\.?)\s+(.+)$/iu, (_, who) => {
    featArtists.push(...splitArtistList(who));
    return '';
  }).trim();

  // Финальная зачистка оставшихся модификаторов из названия песни
  titleCandidate = titleCandidate
    .replace(/[\(\[\{][^\)\]\}]*[\)\]\}]/g, m => (BRACKET_JUNK_RE.test(m) ? ' ' : m))
    .replace(/\b(slowed|reverb|bass\s*boost\w*|sped\s*up|speed\s*up|nightcore|official\s*(?:audio|video|music\s*video)?|lyrics?\s*video|hd|hq|4k)\b/giu, ' ')
    .replace(/\s*\+\s*(reverb|slowed)\b/giu, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[-–—\s+]+|[-–—\s+]+$/g, '')
    .trim();

  if (!titleCandidate) titleCandidate = working || rawTitle;

  const cleanUploader = rawArtist.replace(/^@+/, '').replace(/\s*-\s*Topic$/i, '').trim();
  const uploaderUsable = cleanUploader && !GENERIC_UPLOADER_RE.test(cleanUploader) && !rawArtist.startsWith('@');

  // Если в заголовке уже был явный «Артист - Название», именно он настоящий исполнитель, а uploader — репостер (например «BM»)
  const primaryArtists = embeddedArtists.length
    ? [...embeddedArtists, ...featArtists]
    : uploaderUsable
    ? [...splitArtistList(cleanUploader), ...featArtists]
    : [...featArtists];

  // Если в названии склеено два трека через « + » (мэшап/сплит: «M D M A + MUFLAER»), добавим первую половину как запасной вариант
  const splitPlus = titleCandidate.includes(' + ')
    ? titleCandidate.split(/\s+\+\s+/).map(s => s.trim()).filter(Boolean)
    : [];

  return {
    rawTitle,
    rawArtist,
    title: titleCandidate,
    altTitles: splitPlus,
    artists: [...new Set(primaryArtists)],
    excludedArtists: [...new Set(excludedArtists)],
    fallbackUploader: !embeddedArtists.length && cleanUploader && !GENERIC_UPLOADER_RE.test(cleanUploader) ? cleanUploader : '',
    isSlowed,
    isSpedUp,
    wantsRemix,
    wantsCover,
    wantsLive,
    duration: Number(track.duration) || 0
  };
}

/* ----------------------------------------------------- поиск через Genius */
async function geniusSearchSongs(query) {
  if (!query || !query.trim()) return [];
  const url = 'https://genius.com/api/search/song?per_page=15&q=' + encodeURIComponent(query.trim());
  const r = await net.fetch(url, {
    headers: {
      'User-Agent': GENIUS_UA,
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
      'Referer': 'https://genius.com/'
    }
  });
  if (!r.ok) return [];
  const j = await r.json();
  const sections = j.response?.sections || [{ hits: j.response?.hits || [] }];
  return sections
    .flatMap(s => s.hits || [])
    .map(h => h.result || h)
    .filter(it => it && it.url && /-lyrics$/i.test(it.url));
}

function scoreGeniusHit(hit, ident, targetTitle) {
  const gTitle = String(hit.title || '').replace(/\*+$/g, '').trim();
  const gFull = String(hit.full_title || '');
  const gArtistsStr = String(hit.artist_names || hit.primary_artist?.name || '');
  const gPrimary = String(hit.primary_artist?.name || '');

  // Отсекаем страницы переводов, романизаций и треклистов Genius
  if (GENIUS_META_ARTIST_RE.test(gPrimary) || GENIUS_META_ARTIST_RE.test(gArtistsStr)) return -100;
  if (/\b(english|russian|polish|turkish|spanish|german|french|hebrew|portuguese|italian)\s+translation\b|romanisation|romanization|tłumaczenie|çeviri|traducción|übersetzung/iu.test(gTitle + ' ' + hit.url)) {
    return -100;
  }

  // Считаем нечёткое сходство названия песни (с учётом альтернатив в скобках на Genius)
  const gTitleVariants = expandTitleVariants(gTitle);
  let titleSim = 0;
  for (const gv of gTitleVariants) {
    const s = fuzzySim(targetTitle, gv);
    if (s > titleSim) titleSim = s;
  }

  // Сходство артистов: разделяем основных исполнителей (до Ft.) и гостевых (внутри Ft.)
  // Чтобы чужой трек «СД (Ft. BOOKER & ЛСП) — Монетка» не выдавался за сольный «ЛСП — Монетка»
  const leadPart = gArtistsStr.split(/\(\s*(?:ft\.?|feat\.?|featuring)\b/i)[0] || gPrimary;
  const gLeadArtists = splitArtistList(leadPart);
  const gAllArtists = splitArtistList(gArtistsStr);

  let artistSim = 0;
  let leadSim = 0;
  if (ident.artists.length) {
    let allSum = 0;
    for (const expA of ident.artists) {
      let bestAll = 0;
      for (const ga of gAllArtists) {
        const s = fuzzySim(expA, ga);
        if (s > bestAll) bestAll = s;
      }
      allSum += bestAll;
      for (const la of gLeadArtists) {
        const ls = fuzzySim(expA, la);
        if (ls > leadSim) leadSim = ls;
      }
    }
    const allAvg = allSum / ident.artists.length;
    // Если хотя бы один основной артист песни совпал с ожидаемым — отлично;
    // если совпадение нашлось ТОЛЬКО среди гостей Ft., режем оценку вдвое
    artistSim = leadSim >= 0.7 ? Math.max(leadSim, allAvg) : (leadSim * 0.65 + allAvg * 0.3);
  } else if (ident.fallbackUploader) {
    for (const ga of gLeadArtists) {
      const s = fuzzySim(ident.fallbackUploader, ga);
      if (s > artistSim) artistSim = s;
    }
  }

  let score = titleSim * 65 + (ident.artists.length ? artistSim * 35 : 18);

  // Штрафы за чужие ремиксы / пародии / каверы / лайвы, если пользователь их не просил
  const metaBlob = `${gTitle} ${gFull}`;
  if (!ident.wantsRemix && /(?<![\p{L}\p{N}])(remix|ре-?микс|bootleg|flip|mashup|мэшап)(?![\p{L}\p{N}])/iu.test(metaBlob)) score -= 38;
  if (!ident.wantsCover && /(?<![\p{L}\p{N}])(parody|пародия|cover|кавер|tribute|караоке|karaoke)(?![\p{L}\p{N}])/iu.test(metaBlob)) score -= 50;
  if (!ident.wantsLive && /\b(live\s+at|live\s+from|\(live\))\b/iu.test(metaBlob)) score -= 18;

  // Если у трека известен артист, а среди основных авторов на Genius его нет — жёсткий штраф
  if (ident.artists.length && (artistSim < 0.45 || leadSim < 0.52)) score -= 38;
  if (hit.lyrics_state && hit.lyrics_state !== 'complete') score -= 15;

  return score;
}

/* ------------------ парсер чистого текста со страницы песни на Genius */
function extractBalancedDivsByAttr(html, attrSnippet) {
  const blocks = [];
  let searchFrom = 0;
  while (searchFrom < html.length) {
    const attrIdx = html.indexOf(attrSnippet, searchFrom);
    if (attrIdx === -1) break;
    const openStart = html.lastIndexOf('<div', attrIdx);
    const openEnd = html.indexOf('>', attrIdx);
    if (openStart === -1 || openEnd === -1) break;

    let depth = 1;
    let pos = openEnd + 1;
    const tagRe = /<\/?div\b[^>]*>/gi;
    tagRe.lastIndex = pos;
    let endIdx = -1;
    let m;
    while ((m = tagRe.exec(html)) !== null) {
      if (m[0][1] === '/') {
        depth--;
        if (depth === 0) {
          endIdx = m.index;
          searchFrom = tagRe.lastIndex;
          break;
        }
      } else if (!m[0].endsWith('/>')) {
        depth++;
      }
    }
    if (endIdx !== -1) {
      blocks.push(html.slice(openEnd + 1, endIdx));
    } else {
      break;
    }
  }
  return blocks;
}

// Вырезаем любые вложенные блоки с data-exclude-from-selection="true" (шапка Contributors/Translations/описание)
function stripExcludedSubtrees(fragment) {
  let out = fragment;
  for (;;) {
    const attrIdx = out.indexOf('data-exclude-from-selection="true"');
    if (attrIdx === -1) break;
    const openStart = out.lastIndexOf('<', attrIdx);
    const openEnd = out.indexOf('>', attrIdx);
    if (openStart === -1 || openEnd === -1) break;
    const tagMatch = out.slice(openStart + 1, openEnd).match(/^([a-zA-Z0-9]+)/);
    if (!tagMatch) break;
    const tagName = tagMatch[1].toLowerCase();
    const re = new RegExp(`<\\/?${tagName}\\b[^>]*>`, 'gi');
    re.lastIndex = openEnd + 1;
    let depth = 1, endAfter = -1, m;
    while ((m = re.exec(out)) !== null) {
      if (m[0][1] === '/') {
        depth--;
        if (depth === 0) { endAfter = re.lastIndex; break; }
      } else if (!m[0].endsWith('/>')) {
        depth++;
      }
    }
    if (endAfter !== -1) {
      out = out.slice(0, openStart) + out.slice(endAfter);
    } else {
      out = out.slice(0, openStart);
      break;
    }
  }
  return out;
}

async function fetchGeniusSongLyrics(url) {
  const r = await net.fetch(url, {
    headers: {
      'User-Agent': GENIUS_UA,
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7'
    }
  });
  if (!r.ok) return '';
  const html = await r.text();
  const containers = extractBalancedDivsByAttr(html, 'data-lyrics-container="true"');
  if (!containers.length) return '';

  const parts = containers.map(raw => {
    const cleaned = stripExcludedSubtrees(raw)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    return decodeHtmlEntities(cleaned)
      .split(/\r?\n/)
      .map(l => l.replace(/\s+/g, ' ').trim())
      .join('\n')
      .trim();
  }).filter(Boolean);

  return parts.join('\n\n')
    .replace(/^\s*\[(?:текст\s+песни|lyrics)[^\]]*\]\s*/iu, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function resolveViaGenius(ident) {
  const queries = [];
  const artistPrefix = ident.artists.slice(0, 2).join(' ');
  const titlesToTry = [ident.title, ...ident.altTitles].filter(Boolean);

  for (const t of titlesToTry) {
    if (artistPrefix) queries.push(`${artistPrefix} ${t}`);
    else if (ident.fallbackUploader) queries.push(`${ident.fallbackUploader} ${t}`);
    queries.push(t);
  }

  const seenQueries = new Set();
  let bestHit = null;
  let bestScore = -Infinity;

  for (const q of queries) {
    const qNorm = normText(q);
    if (!qNorm || seenQueries.has(qNorm)) continue;
    seenQueries.add(qNorm);

    let hits = [];
    try { hits = await geniusSearchSongs(q); } catch { continue; }
    for (const h of hits) {
      for (const t of titlesToTry) {
        const sc = scoreGeniusHit(h, ident, t);
        if (sc > bestScore) {
          bestScore = sc;
          bestHit = h;
        }
      }
    }
    // Если уже нашли уверенное совпадение — не тратим лишние запросы
    if (bestHit && bestScore >= 74) break;
  }

  const minAccept = ident.artists.length ? 52 : 48;
  if (!bestHit || bestScore < minAccept) return null;

  if (bestHit.instrumental) {
    return {
      canonicalTitle: String(bestHit.title || '').replace(/\*+$/g, '').trim(),
      canonicalArtist: String(bestHit.artist_names || bestHit.primary_artist?.name || '').trim(),
      primaryArtist: String(bestHit.primary_artist?.name || '').trim(),
      geniusUrl: bestHit.url,
      instrumental: true,
      plain: ''
    };
  }

  const plain = await fetchGeniusSongLyrics(bestHit.url).catch(() => '');
  const rawCanTitle = String(bestHit.title || '').replace(/\*+$/g, '').trim();
  const strippedCanTitle = stripBalancedParens(rawCanTitle) || rawCanTitle;
  const rawCanArtist = String(bestHit.artist_names || bestHit.primary_artist?.name || '').trim();
  const strippedCanArtist = stripBalancedParens(rawCanArtist) || rawCanArtist;

  return {
    canonicalTitle: strippedCanTitle,
    rawCanonicalTitle: rawCanTitle,
    canonicalArtist: strippedCanArtist,
    primaryArtist: stripBalancedParens(String(bestHit.primary_artist?.name || '')),
    geniusUrl: bestHit.url,
    instrumental: false,
    plain
  };
}

/* ---------------- синхронный LRC из LRCLIB со сверкой текста с Genius */
function parseLrc(lrc) {
  const lines = [];
  for (const raw of String(lrc || '').split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const t of tags) lines.push({ t: +t[1] * 60 + +t[2], text });
  }
  return lines.sort((a, b) => a.t - b.t);
}

// Доля общих значимых слов между текстом LRC и эталонным текстом Genius
// Мгновенно отсекает любые пародии («супер-бариста / кофейка» против «Розовое вино»)
function textWordOverlap(lrcText, referencePlain) {
  const wordsOf = s => normText(String(s || '').replace(/\[[^\]]*\]/g, ' '))
    .split(' ')
    .filter(w => w.length >= 3);
  const a = wordsOf(lrcText);
  const b = new Set(wordsOf(referencePlain));
  if (a.length < 6 || b.size < 6) return 0;
  let hits = 0;
  for (const w of a) if (b.has(w)) hits++;
  return hits / a.length;
}

async function findVerifiedSyncedLrc(ident, geniusRes) {
  const canTitle = geniusRes ? geniusRes.canonicalTitle : ident.title;
  const canArtist = geniusRes ? geniusRes.canonicalArtist : ident.artists.join(', ');
  const primArtist = geniusRes ? geniusRes.primaryArtist : (ident.artists[0] || '');

  const queries = [];
  if (canTitle && canArtist) queries.push({ track_name: canTitle, artist_name: canArtist });
  if (canTitle && primArtist && primArtist !== canArtist) queries.push({ track_name: canTitle, artist_name: primArtist });
  if (canTitle && primArtist) queries.push({ q: `${primArtist} ${canTitle}` });
  if (canTitle) queries.push({ q: canTitle });

  const seen = new Set();
  const urls = [];
  for (const q of queries) {
    let url = 'https://lrclib.net/api/search?';
    if (q.q) url += `q=${encodeURIComponent(q.q)}`;
    else url += `track_name=${encodeURIComponent(q.track_name)}&artist_name=${encodeURIComponent(q.artist_name)}`;
    if (!seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  }

  const batches = await Promise.all(
    urls.slice(0, 3).map(url =>
      net.fetch(url, { headers: { 'User-Agent': 'Bliss/1.0' }, signal: AbortSignal.timeout(4500) })
        .then(r => (r.ok ? r.json() : []))
        .catch(() => [])
    )
  );
  const candidates = batches.flat().filter(Boolean);

  let best = null;
  let bestRank = -Infinity;

  for (const item of candidates) {
    if (!item || !item.syncedLyrics) continue;
    // В LRCLIB иногда перепутаны поля trackName и artistName местами — проверяем оба направления
    const directSim = fuzzySim(canTitle, item.trackName) * 0.65 + (primArtist ? Math.max(fuzzySim(primArtist, item.artistName), fuzzySim(canArtist, item.artistName)) * 0.35 : 0.25);
    const swappedSim = primArtist
      ? fuzzySim(canTitle, item.artistName) * 0.6 + Math.max(fuzzySim(primArtist, item.trackName), fuzzySim(canArtist, item.trackName)) * 0.3
      : 0;
    const metaSim = Math.max(directSim, swappedSim);

    // Если есть эталонный текст Genius — требуем реального совпадения слов песни!
    let overlap = 0;
    const rawLrcBody = String(item.plainLyrics || item.syncedLyrics || '');
    if (geniusRes && geniusRes.plain) {
      overlap = textWordOverlap(rawLrcBody, geniusRes.plain);
      if (overlap < 0.45) continue; // пародия / одноимённый чужой трек — отбрасываем!
    } else {
      if (metaSim < 0.68) continue;
      if (!ident.wantsCover && /(?<![\p{L}\p{N}])(parody|пародия|cover|кавер)(?![\p{L}\p{N}])/iu.test(`${item.trackName} ${item.artistName} ${item.albumName || ''}`)) continue;
    }

    // Штрафуем ошибочно помеченные ремиксы/микстейпы в LRCLIB, если пользователь включал оригинал
    let extraPenalty = 0;
    if (!ident.wantsRemix && /(?<![\p{L}\p{N}])(remix|ре-?микс|mixtape)(?![\p{L}\p{N}])/iu.test(`${item.trackName} ${item.albumName || ''} ${rawLrcBody.slice(0, 180)}`)) {
      extraPenalty += 24;
    }

    // Проверяем совместимость длительности для таймкодов
    const trackDur = ident.duration;
    const lrcDur = Number(item.duration) || 0;
    let timeScale = 1;
    let durPenalty = 0;

    if (trackDur > 0 && lrcDur > 0) {
      const diff = Math.abs(trackDur - lrcDur);
      const ratio = trackDur / lrcDur;
      if (diff <= 18) {
        durPenalty = diff * 0.4;
      } else if (
        ((ident.isSlowed && ratio > 1.05 && ratio <= 1.4) ||
         (ident.isSpedUp && ratio >= 0.68 && ratio < 0.96) ||
         (overlap >= 0.55 && ratio >= 0.74 && ratio <= 1.36))
      ) {
        // Равномерно масштабируем таймкоды под slowed / sped up версию
        timeScale = ratio;
        durPenalty = 6;
      } else {
        continue;
      }
    }

    const rank = overlap * 60 + metaSim * 40 - durPenalty - extraPenalty;
    if (rank > bestRank) {
      bestRank = rank;
      best = { item, timeScale };
    }
  }

  if (!best) return null;
  const parsed = parseLrc(best.item.syncedLyrics);
  if (!parsed.length) return null;
  if (Math.abs(best.timeScale - 1) > 0.01) {
    for (const line of parsed) line.t = +(line.t * best.timeScale).toFixed(2);
  }
  return {
    synced: parsed,
    plain: best.item.plainLyrics || ''
  };
}

/* ------- умная авто-синхронизация текста Genius, когда LRC нигде нет */
function filterExcludedSections(plain, excludedArtists = []) {
  if (!plain || !excludedArtists.length) return plain;
  const rawLines = String(plain).split(/\r?\n/);
  const filtered = [];
  let skipSection = false;
  let totalSung = 0, keptSung = 0;

  for (const raw of rawLines) {
    const line = raw.trim();
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      const parts = secMatch[1].split(':');
      if (parts.length >= 2) {
        const whoList = splitArtistList(parts.slice(1).join(':'));
        skipSection = whoList.length > 0 && whoList.every(w =>
          excludedArtists.some(ex => fuzzySim(w, ex) >= 0.72)
        );
      } else {
        skipSection = false;
      }
      if (!skipSection) filtered.push(raw);
      continue;
    }
    if (line) totalSung++;
    if (!skipSection) {
      if (line) keptSung++;
      filtered.push(raw);
    }
  }
  return totalSung > 0 && keptSung / totalSung >= 0.35 ? filtered.join('\n') : plain;
}

function buildAutoSyncedFromPlain(plain, durationSec = 0, excludedArtists = []) {
  const effectivePlain = filterExcludedSections(plain, excludedArtists);
  const rawLines = String(effectivePlain || '').split(/\r?\n/);
  if (!rawLines.length) return null;

  let startsWithIntro = false;
  let seenAnyContent = false;
  const tokens = []; // { type: 'line' | 'blank', text, weight }
  let pendingGap = 0;

  for (const raw of rawLines) {
    const line = raw.trim();
    if (!line) {
      if (tokens.length && tokens[tokens.length - 1].type !== 'blank') {
        tokens.push({ type: 'blank', text: '', weight: 0 });
      }
      pendingGap = Math.max(pendingGap, 0.7);
      continue;
    }
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      const tag = secMatch[1];
      if (!seenAnyContent && /^(интро|intro)(?=$|[^\p{L}\p{N}])/iu.test(tag)) startsWithIntro = true;
      seenAnyContent = true;
      if (tokens.length && tokens[tokens.length - 1].type !== 'blank') {
        tokens.push({ type: 'blank', text: '', weight: 0 });
      }
      const isBreak = /(проигрыш|инструментал|instrumental|solo|соло|интерлюдия|interlude|break|drop|дроп)/iu.test(tag);
      pendingGap += isBreak ? 4.8 : (tokens.length ? 1.35 : 0);
      continue;
    }
    seenAnyContent = true;
    const vowels = (line.match(/[аеёиоуыэюяaeiouy]/giu) || []).length;
    const syllables = Math.max(2, vowels || Math.ceil(line.length / 3));
    const pauses = (line.match(/[,;—–?!…]/g) || []).length;
    const isAdlib = /^\([^)]+\)$/.test(line);
    const weight = (0.85 + Math.pow(syllables, 0.85) * 0.34 + pauses * 0.16) * (isAdlib ? 0.72 : 1);
    tokens.push({ type: 'line', text: line, gapBefore: pendingGap, weight });
    pendingGap = 0;
  }

  // Убираем хвостовой пустой элемент
  while (tokens.length && tokens[tokens.length - 1].type === 'blank') tokens.pop();
  const sungCount = tokens.filter(x => x.type === 'line').length;
  if (!sungCount) return null;

  let totalWeight = 0;
  for (const tk of tokens) {
    if (tk.type === 'line') totalWeight += (tk.gapBefore || 0) + tk.weight;
  }
  if (totalWeight <= 0) totalWeight = sungCount;

  const dur = durationSec > 10 ? durationSec : 165;
  const introFrac = startsWithIntro ? 0.032 : 0.062;
  const outroFrac = 0.058;
  const introSec = Math.min(startsWithIntro ? 4.5 : 9.5, Math.max(1.5, dur * introFrac));
  const outroSec = Math.min(9.5, Math.max(2.5, dur * outroFrac));
  const span = Math.max(8, dur - introSec - outroSec);

  let acc = 0;
  const synced = [];
  for (const tk of tokens) {
    if (tk.type === 'blank') {
      const prevT = synced.length ? synced[synced.length - 1].t : introSec;
      const prevU = synced.length ? synced[synced.length - 1].u : 0;
      synced.push({ t: +(prevT + 0.05).toFixed(2), u: prevU, text: '' });
      continue;
    }
    acc += tk.gapBefore || 0;
    const u = Math.max(0, Math.min(0.995, acc / totalWeight));
    const t = +(introSec + u * span).toFixed(2);
    synced.push({ t, u: +u.toFixed(5), text: tk.text });
    acc += tk.weight;
  }

  return {
    synced,
    startsWithIntro,
    syncedForDur: durationSec > 10 ? durationSec : 0
  };
}

/* --------------------------------------------------- главная точка входа */
async function resolveLyrics(track) {
  if (!track) return null;
  const ident = parseTrackIdentity(track);

  // 1. Ищем настоящее название, автора и проверенный текст через Genius
  const geniusRes = await resolveViaGenius(ident).catch(() => null);
  if (geniusRes && geniusRes.instrumental) {
    return {
      synced: [],
      plain: '',
      instrumental: true,
      source: 'Genius',
      canonicalTitle: geniusRes.canonicalTitle,
      canonicalArtist: geniusRes.canonicalArtist,
      url: geniusRes.geniusUrl
    };
  }

  // 2. Пробуем подобрать точные таймкоды LRC, строго сверяя слова песни с эталоном Genius
  const lrcRes = await findVerifiedSyncedLrc(ident, geniusRes).catch(() => null);

  if (lrcRes && lrcRes.synced.length) {
    return {
      synced: lrcRes.synced,
      plain: (geniusRes && geniusRes.plain) || lrcRes.plain || '',
      instrumental: false,
      autoSynced: false,
      source: geniusRes ? 'Genius' : 'LRCLIB',
      canonicalTitle: geniusRes ? geniusRes.canonicalTitle : ident.title,
      canonicalArtist: geniusRes ? geniusRes.canonicalArtist : ident.artists.join(', '),
      url: geniusRes ? geniusRes.geniusUrl : ''
    };
  }

  // 3. Если готового LRC в базах нет — автоматически синхронизируем настоящий текст Genius по слогам и структуре трека
  if (geniusRes && geniusRes.plain) {
    const auto = buildAutoSyncedFromPlain(geniusRes.plain, ident.duration, ident.excludedArtists);
    return {
      synced: auto ? auto.synced : [],
      plain: geniusRes.plain,
      instrumental: false,
      autoSynced: !!auto,
      startsWithIntro: auto ? auto.startsWithIntro : false,
      syncedForDur: auto ? auto.syncedForDur : 0,
      source: 'Genius',
      canonicalTitle: geniusRes.canonicalTitle,
      canonicalArtist: geniusRes.canonicalArtist,
      url: geniusRes.geniusUrl
    };
  }

  return null;
}

/* ----------------------- ручной поиск трека на Genius (в т.ч. по строчке) */
async function searchGeniusCandidates(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const urls = [
    'https://genius.com/api/search/song?per_page=12&q=' + encodeURIComponent(q),
    'https://genius.com/api/search/lyric?per_page=8&q=' + encodeURIComponent(q)
  ];
  const responses = await Promise.all(
    urls.map(u =>
      net.fetch(u, {
        headers: {
          'User-Agent': GENIUS_UA,
          'Accept': 'application/json, text/plain, */*',
          'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
          'Referer': 'https://genius.com/'
        },
        signal: AbortSignal.timeout(6000)
      }).then(r => (r.ok ? r.json() : null)).catch(() => null)
    )
  );

  const seenIds = new Set();
  const out = [];
  for (const j of responses) {
    if (!j || !j.response) continue;
    const sections = j.response.sections || [{ hits: j.response.hits || [] }];
    for (const sec of sections) {
      for (const h of sec.hits || []) {
        const it = h.result || h;
        if (!it || !it.id || !it.url || !/-lyrics$/i.test(it.url)) continue;
        if (seenIds.has(it.id)) continue;
        const gPrimary = String(it.primary_artist?.name || '');
        const gArtists = String(it.artist_names || gPrimary);
        if (GENIUS_META_ARTIST_RE.test(gPrimary) || GENIUS_META_ARTIST_RE.test(gArtists)) continue;
        seenIds.add(it.id);
        out.push({
          id: it.id,
          title: String(it.title || '').replace(/\*+$/g, '').trim(),
          artist: stripBalancedParens(gArtists) || gArtists,
          primaryArtist: stripBalancedParens(gPrimary) || gPrimary,
          cover: it.song_art_image_thumbnail_url || it.header_image_thumbnail_url || '',
          url: it.url,
          instrumental: !!it.instrumental
        });
      }
    }
  }
  return out.slice(0, 14);
}

async function resolveLyricsByGenius(choice, track = {}) {
  if (!choice || !choice.url) return null;
  const canTitle = String(choice.title || '').replace(/\s*\([^)]*\)\s*$/, '').trim() || String(choice.title || '');
  const canArtist = String(choice.artist || '').trim();
  const primArtist = String(choice.primaryArtist || canArtist.split(/,|&/)[0] || '').trim();

  if (choice.instrumental) {
    return {
      synced: [],
      plain: '',
      instrumental: true,
      source: 'Genius',
      canonicalTitle: canTitle,
      canonicalArtist: canArtist,
      url: choice.url
    };
  }

  const plain = await fetchGeniusSongLyrics(choice.url).catch(() => '');
  const ident = parseTrackIdentity(track || {});
  const geniusRes = {
    canonicalTitle: canTitle,
    canonicalArtist: canArtist,
    primaryArtist: primArtist,
    geniusUrl: choice.url,
    plain
  };
  const lrcRes = await findVerifiedSyncedLrc(ident, geniusRes).catch(() => null);
  if (lrcRes && lrcRes.synced.length) {
    return {
      synced: lrcRes.synced,
      plain: plain || lrcRes.plain || '',
      instrumental: false,
      autoSynced: false,
      source: 'Genius',
      canonicalTitle: canTitle,
      canonicalArtist: canArtist,
      url: choice.url
    };
  }
  if (plain) {
    const auto = buildAutoSyncedFromPlain(plain, ident.duration, ident.excludedArtists);
    return {
      synced: auto ? auto.synced : [],
      plain,
      instrumental: false,
      autoSynced: !!auto,
      startsWithIntro: auto ? auto.startsWithIntro : false,
      syncedForDur: auto ? auto.syncedForDur : 0,
      source: 'Genius',
      canonicalTitle: canTitle,
      canonicalArtist: canArtist,
      url: choice.url
    };
  }
  return null;
}

module.exports = { resolveLyrics, parseTrackIdentity, searchGeniusCandidates, resolveLyricsByGenius, parseLrc, buildAutoSyncedFromPlain };
