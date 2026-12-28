// Ricerca delle fonti: link gia' compilati ai siti di tab e video YouTube.
// I siti di tab non vengono letti dall'app: si aprono nel browser.
const $ = (id) => document.getElementById(id);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
const DAYS = 30 * 864e5; // YouTube permette di conservare i dati al massimo 30 giorni
const PAID = 'In parte a pagamento';

const url = (base, params) => `${base}?${new URLSearchParams(params)}`;
const all = (s) => [s.title, s.artist].filter(Boolean).join(' ');

// I siti di tab trovano di piu' con "artista titolo" e senza il "The" iniziale.
const forTabs = (s) => [s.artist.replace(/^the\s+/i, ''), s.title].filter(Boolean).join(' ');

function fileSites(s) {
  return [
    { name: 'GuitarProTabs', note: 'File Guitar Pro da scaricare.', href: url('https://guitarprotabs.org/search', { q: forTabs(s) }) },
    { name: 'GProTab', note: 'File gratis senza registrazione. Cerca solo per titolo: scegli tu l’artista.', href: url('https://gprotab.net/en/search', { q: s.title }) },
    { name: 'Ultimate Guitar, file Guitar Pro', tag: PAID, note: 'Le tab degli utenti si scaricano dal sito, non dalla loro app. Le “Official” sono a pagamento.', href: url('https://www.ultimate-guitar.com/search.php', { search_type: 'title', value: forTabs(s), type: 500 }) },
    { name: 'Google', note: 'Cerca file Guitar Pro anche altrove.', href: url('https://www.google.com/search', { q: `"${s.title}" ${s.artist} "guitar pro" (gp5 OR gpx OR gp4) tab ${s.instrument === 'basso' ? 'bass' : 'guitar'}` }) },
  ];
}

function tabSites(s) {
  const bass = s.instrument === 'basso';
  return [
    { name: 'Songsterr', tag: PAID, note: 'Tab che scorre e suona. Alcune funzioni, come scaricare il file, richiedono Plus.', href: url('https://www.songsterr.com/', { pattern: forTabs(s) }) },
    { name: `Ultimate Guitar, tab di ${s.instrument}`, tag: PAID, note: 'Tab scritte in testo dagli utenti: gratis. Le “Official” sono a pagamento.', href: url('https://www.ultimate-guitar.com/search.php', { search_type: 'title', value: forTabs(s), type: bass ? 400 : 200 }) },
    { name: '911Tabs', note: 'Elenco di tab su più siti. Alcune portano a pagine a pagamento.', href: url('https://www.911tabs.com/search.php', { search: forTabs(s), t: 'songs' }) },
  ];
}

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

function siteItem({ name, note, href, tag }) {
  const title = el('strong', { textContent: name });
  return el('li', {}, el('a', { href, target: '_blank', rel: 'noopener' },
    title, ...(tag ? [el('span', { className: 'tag', textContent: tag })] : []), el('span', { className: 'note', textContent: note })));
}

// --- Brani salvati ---
const id = (s) => [s.title, s.artist, s.instrument].join('|').toLowerCase();
let songs = store.get('brani', []), current = null;
const savedSong = () => current && songs.find((x) => id(x) === id(current));

function saveSongs() {
  if (!store.set('brani', songs)) $('videoNote').textContent = 'Il telefono non mi lascia salvare i brani (spazio finito o navigazione in incognito).';
  drawSaved();
}

function drawSaved() {
  $('savedBox').hidden = !songs.length;
  $('saved').replaceChildren(...songs.map((s) => {
    const open = el('button', { type: 'button', className: 'plain' }, el('strong', { textContent: s.title }),
      el('span', { className: 'note', textContent: [s.artist, s.instrument, s.videos.length && `${s.videos.length} video ${s.videos.length === 1 ? 'preferito' : 'preferiti'}`].filter(Boolean).join(' · ') }));
    open.addEventListener('click', () => {
      $('title').value = s.title; $('artist').value = s.artist;
      document.querySelector(`[name=instrument][value=${s.instrument}]`).checked = true;
      search();
    });
    const remove = el('button', { type: 'button', className: 'secondary', textContent: 'Togli', ariaLabel: `Togli ${s.title} dai salvati` });
    remove.addEventListener('click', () => { songs = songs.filter((x) => x !== s); saveSongs(); drawSaveButton(); drawVideos(); });
    return el('li', { className: 'saved' }, open, remove);
  }));
}

function drawSaveButton() {
  const on = !!savedSong();
  $('save').textContent = on ? 'Salvato' : 'Salva brano';
  $('save').setAttribute('aria-pressed', on);
}

function addSong() {
  if (!savedSong()) songs.unshift({ ...current, videos: [] });
  return savedSong();
}

// --- Video ---
let found = [];
const text = (html) => new DOMParser().parseFromString(html, 'text/html').documentElement.textContent;

// In alto i titoli con strumento, tab, playalong o cover.
export function score(title, s) {
  const t = title.toLowerCase(), has = (re) => re.test(t);
  const mine = s.instrument === 'basso' ? /\b(bass|basso)\b/ : /\b(guitar|chitarra)\b/;
  const other = s.instrument === 'basso' ? /\b(guitar|chitarra|drums?|piano)\b/ : /\b(bass|basso|drums?|piano)\b/;
  let n = 0;
  if (has(mine)) n += 4; else if (has(other)) n -= 3;
  if (has(/\b(tabs?|tabs?lature|tablatura)\b/)) n += 3;
  if (has(/play[\s-]?along/)) n += 2;
  if (has(/\bcover\b/)) n += 1;
  if (t.includes(s.title.toLowerCase())) n += 3;
  return n;
}

async function searchVideos(s, key) {
  const words = s.instrument === 'basso' ? 'bass cover tab playalong' : 'guitar cover tab playalong';
  const q = `${all(s)} ${words}`.toLowerCase(), cacheKey = `yt:${q}`, saved = store.get(cacheKey);
  if (saved && Date.now() - saved.at < DAYS) return saved.items;
  const res = await fetch(url('https://www.googleapis.com/youtube/v3/search', {
    part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: 25, q, key }));
  const data = await res.json();
  if (!res.ok) {
    const reason = data.error?.errors?.[0]?.reason ?? data.error?.status ?? '';
    throw new Error(/quota|rateLimit/i.test(reason) ? 'Hai finito le ricerche gratuite di oggi. Usa il pulsante qui sotto, che non ha limiti.'
      : `YouTube non accetta la chiave (${data.error?.message ?? res.status}).`);
  }
  const items = data.items.map((v) => ({ id: v.id.videoId, title: text(v.snippet.title), channel: text(v.snippet.channelTitle), image: v.snippet.thumbnails.medium.url }));
  store.set(cacheKey, { at: Date.now(), items });
  return items;
}

function play(v) {
  $('player').hidden = false;
  $('player').replaceChildren(el('iframe', { src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?autoplay=1&playsinline=1`, title: v.title,
    allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin' }));
  $('player').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function drawVideos() {
  const favourites = savedSong()?.videos ?? [];
  const isFav = (v) => favourites.some((f) => f.id === v.id);
  const rest = found.filter((v) => !isFav(v)).sort((a, b) => score(b.title, current) - score(a.title, current));
  $('videos').replaceChildren(...[...favourites, ...rest].map((v) => {
    const open = el('button', { type: 'button', className: 'plain' }, el('img', { src: v.image, alt: '', loading: 'lazy', width: 320, height: 180 }),
      el('span', {}, el('strong', { textContent: v.title }), el('span', { className: 'note', textContent: v.channel })));
    open.addEventListener('click', () => play(v));
    const fav = el('button', { type: 'button', className: 'secondary', textContent: isFav(v) ? 'Preferito' : 'Aggiungi ai preferiti' });
    fav.setAttribute('aria-pressed', isFav(v));
    fav.addEventListener('click', () => {
      const s = addSong();
      s.videos = isFav(v) ? s.videos.filter((f) => f.id !== v.id) : [...s.videos, v];
      saveSongs(); drawSaveButton(); drawVideos();
    });
    return el('li', {}, open, fav);
  }));
}

async function loadVideos() {
  const s = current, key = store.get('chiave-youtube', '');
  found = [];
  $('keyBox').hidden = !!key;
  $('videoNote').textContent = key ? 'Cerco i video…' : '';
  drawVideos();
  if (!key) return;
  try {
    const items = await searchVideos(s, key);
    if (s !== current) return; // nel frattempo e' partita un'altra ricerca
    found = items;
    $('videoNote').textContent = items.length ? '' : 'Nessun video trovato. Controlla come hai scritto il titolo.';
    drawVideos();
  } catch (e) {
    if (s !== current) return;
    $('videoNote').textContent = e instanceof TypeError ? 'Non riesco a collegarmi a YouTube. Controlla la connessione.' : e.message;
    if (/chiave/.test(e.message)) $('keyBox').hidden = false;
  }
}

function search() {
  const title = $('title').value.trim();
  if (!title) return;
  current = { title, artist: $('artist').value.trim(), instrument: document.querySelector('[name=instrument]:checked').value };
  document.activeElement?.blur();
  $('results').hidden = false;
  $('heading').textContent = [current.title, current.artist].filter(Boolean).join(' – ');
  $('files').replaceChildren(...fileSites(current).map(siteItem));
  $('tabs').replaceChildren(...tabSites(current).map(siteItem));
  $('player').hidden = true; $('player').replaceChildren();
  $('youtube').href = url('https://www.youtube.com/results', { search_query: `${all(current)} ${current.instrument === 'basso' ? 'bass' : 'guitar'} cover tab playalong` });
  drawSaveButton();
  loadVideos();
  history.replaceState(null, '', url('cerca.html', { t: current.title, a: current.artist, s: current.instrument }));
  $('results').scrollIntoView({ behavior: 'smooth' });
}

$('form').addEventListener('submit', (e) => { e.preventDefault(); search(); });
$('save').addEventListener('click', () => {
  if (savedSong()) songs = songs.filter((s) => id(s) !== id(current)); else addSong();
  saveSongs(); drawSaveButton(); drawVideos();
});
$('origin').textContent = `${location.origin}/*`;
$('keyForm').addEventListener('submit', (e) => { e.preventDefault(); store.set('chiave-youtube', $('key').value.trim()); $('key').value = ''; loadVideos(); });

drawSaved();
const p = new URLSearchParams(location.search);
if (p.get('t')) { // tornando indietro si ritrova la stessa ricerca
  $('title').value = p.get('t'); $('artist').value = p.get('a') ?? '';
  if (p.get('s') === 'chitarra') document.querySelector('[value=chitarra]').checked = true;
  search();
}
navigator.serviceWorker?.register('sw.js').catch((e) => console.warn(e));
