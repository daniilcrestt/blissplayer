const normalize = value => value.trim().toLowerCase().replaceAll('ё', 'е');
const labels = new WeakMap();

export function matchingTracks(tracks, query) {
  const words = normalize(query).split(/\s+/);
  return tracks.filter(track => {
    let label = labels.get(track);
    if (!label || label.title !== track.title || label.artist !== track.artist) {
      label = { title: track.title, artist: track.artist, text: normalize(`${track.artist || ''} ${track.title || ''}`) };
      labels.set(track, label);
    }
    return words.every(word => label.text.includes(word));
  });
}

// Favourites weigh more than a recent play. A track in both lists plays only once.
export function personalShelves({likes, history, localFiles}, cached, day = Math.floor(Date.now()/86400000)) {
  const artists = new Map(), seen = new Set(), pool = [];
  function collect(rows, weight) {
    for (const t of rows) {
      if (!t?.id) continue;
      const name = String(t.artist || '').trim(), key = normalize(name);
      if (key && key !== 'неизвестный артист') {
        if (!artists.has(key)) artists.set(key, { name, cover: '', score: 0, tracks: [] });
        const artist = artists.get(key);
        artist.score += weight;
        artist.cover ||= t.cover;
        if (!seen.has(t.id)) artist.tracks.push(t);
      }
      if (seen.has(t.id)) continue;
      pool.push(t);
      seen.add(t.id);
    }
  }
  collect(likes, 3);
  collect(history, 1);
  const favourites = [...artists.values()].filter(a=>a.tracks.length).sort((a,b)=>b.score-a.score).slice(0,6);
  const picks = [];
  if (pool.length >= 3) {
    const from = day % pool.length;
    const daily = Array.from({length:Math.min(30,pool.length)}, (_,i)=>pool[(from+i)%pool.length]);
    picks.push({ title: 'Микс дня', icon: 'sparkle', tracks: daily });
  }
  const recent = new Set(history.slice(0,12).map(t=>t.id));
  const rediscover = likes.filter(t=>!recent.has(t.id)).slice(0,30);
  if (recent.size && rediscover.length) picks.push({title:'Давно не звучали',icon:'heart',tracks:rediscover});
  const offline = pool.filter(t=>t.source==='local'||cached.has(t.id)).slice(0,30);
  for (const t of localFiles) {
    if (offline.length >= 30) break;
    if (!seen.has(t.id)) offline.push(t);
  }
  if (offline.length && (picks.length || pool.length)) picks.push({title:'Без интернета',icon:'download',tracks:offline});
  return { favourites, picks };
}
