// Apre un file di tab e lo suona con alphaTab: pentagramma, numeri e cursore.
const { alphaTab } = window;
const $ = (id) => document.getElementById(id);
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const base = new URL('../vendor/alphatab/', import.meta.url).href;

// Giro originale di due battute, solo per provare il player senza file.
const DEMO = `\\title "Giro di prova"
\\artist "Cover Lab"
\\tempo 90
.
\\track "Basso"
\\staff{score tabs} \\tuning G2 D2 A1 E1 \\instrument 33
\\clef F4
:8 0.4 0.4 3.4 0.3 2.3 0.3 3.4 0.4 | 3.4 3.4 0.3 2.3 0.2 2.3 0.3 3.4 | 0.4 0.4 3.4 0.3 2.3 0.3 3.4 0.4 | :4 3.4 0.3 :2 0.4
\\track "Chitarra"
\\staff{score tabs} \\tuning E4 B3 G3 D3 A2 E2 \\instrument 27
:4 (0.1 0.2 0.3 2.4 2.5 0.6) r (0.1 0.2 0.3 2.4 2.5 0.6) r | (3.1 0.2 0.3 0.4 2.5 3.6) r (3.1 0.2 0.3 0.4 2.5 3.6) r | (0.1 0.2 0.3 2.4 2.5 0.6) r (0.1 0.2 0.3 2.4 2.5 0.6) r | (3.1 0.2 0.3 0.4 2.5 3.6) r :2 (0.1 0.2 0.3 2.4 2.5 0.6)`;

let api = null, score = null, mine = null, muted = false, speed = 100, lock = null, ready = false;

function fail(text) {
  $('error').textContent = text;
  $('error').hidden = false;
}

// Fra le tracce del file sceglie il basso; se non c'e', la prima con le corde.
function preferred(tracks) {
  const strings = (t) => t.staves.some((s) => s.isStringed && !s.isPercussion);
  return tracks.find((t) => strings(t) && t.playbackInfo.program >= 32 && t.playbackInfo.program <= 39)
    ?? tracks.find((t) => strings(t) && /\bbass(o|i)?\b/i.test(t.name))
    ?? tracks.find((t) => strings(t) && t.staves[0].tuning.length <= 5)
    ?? tracks.find(strings) ?? tracks[0];
}

function setup() {
  $('song').hidden = false; // alphaTab misura la larghezza: il foglio deve essere visibile
  api = new alphaTab.AlphaTabApi($('sheet'), {
    core: { fontDirectory: `${base}font/`, scriptFile: `${base}alphaTab.min.js` },
    display: { scale: innerWidth < 600 ? 0.85 : 1, staveProfile: 'ScoreTab', padding: [12, 12, 12, 12] },
    notation: { elements: { scoreTitle: false, scoreSubTitle: false, scoreArtist: false, scoreAlbum: false, scoreWords: false, scoreMusic: false, scoreWordsAndMusic: false, scoreCopyright: false, trackNames: false } },
    player: { playerMode: 'EnabledSynthesizer', soundFont: `${base}soundfont/sonivox.sf3`, scrollOffsetY: -16, scrollMode: 'Continuous' },
  });
  api.playerReady.on(() => { ready = true; $('play').disabled = false; showState(false); });
  api.playerStateChanged.on((e) => showState(e.state === alphaTab.synth.PlayerState.Playing));
  api.playerPositionChanged.on((e) => { $('time').textContent = `${clock(e.currentTime)} / ${clock(e.endTime)}`; });
  api.error.on((e) => { console.error(e); fail(`Il player ha avuto un problema: ${e.message}`); });
}

async function showState(playing) {
  if (ready) $('play').textContent = playing ? 'Pausa' : 'Suona';
  if (playing && !lock) lock = await navigator.wakeLock?.request('screen').catch(() => null);
  else if (!playing && lock) { lock.release().catch(() => {}); lock = null; }
}

function setMute(value) {
  api.changeTrackMute(score.tracks, false);
  muted = value;
  if (muted) api.changeTrackMute([mine], true);
  $('mute').setAttribute('aria-pressed', muted);
  $('mute').textContent = muted ? 'Rimetti il mio' : 'Togli il mio';
}

function setSpeed(value) {
  speed = Math.max(25, Math.min(150, value));
  api.playbackSpeed = speed / 100;
  $('speed').textContent = `${speed}%`;
}

function show(loaded, name) {
  api?.stop();
  score = loaded;
  $('open').hidden = true;
  if (!api) setup();
  $('song').hidden = $('controls').hidden = false;
  $('songTitle').textContent = score.title || name;
  $('songArtist').textContent = score.artist;
  // Alcuni file nascondono pentagramma o tab: qui li vogliamo sempre entrambi.
  for (const t of score.tracks) for (const s of t.staves) {
    if (s.isPercussion) continue;
    s.showStandardNotation = true;
    if (s.isStringed) s.showTablature = true;
  }
  $('track').replaceChildren(...score.tracks.map((t, i) => new Option(t.name.trim() || `Traccia ${i + 1}`, i)));
  mine = preferred(score.tracks);
  $('track').value = mine.index;
  api.renderScore(score, [mine.index]);
  setSpeed(100);
  setMute(false);
  scrollTo(0, 0);
}

function readBytes(bytes, name) {
  $('error').hidden = true;
  try {
    show(alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings()), name);
  } catch (e) {
    console.error(e);
    fail(/\.(pdf|jpe?g|png|webp)$/i.test(name) ? 'Questo è un PDF o una foto: per ora l’app legge solo file Guitar Pro o MusicXML.'
      : /\.(txt|mid|midi)$/i.test(name) ? 'Le tab in testo e i MIDI arriveranno più avanti. Per ora servono file Guitar Pro o MusicXML.'
        : `Non riesco a leggere “${name}”. Servono file Guitar Pro (gp3, gp4, gp5, gpx, gp) o MusicXML; se hai scaricato uno zip, estrai prima il file.`);
  }
}

const openFile = async (f) => readBytes(new Uint8Array(await f.arrayBuffer()), f.name);

$('file').addEventListener('change', () => { const f = $('file').files[0]; $('file').value = ''; if (f) openFile(f); });
$('demo').addEventListener('click', () => {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(DEMO, new alphaTab.Settings());
  show(importer.readScore(), 'Esempio');
});
$('other').addEventListener('click', () => { api.stop(); $('song').hidden = $('controls').hidden = $('error').hidden = true; $('open').hidden = false; });
$('track').addEventListener('change', () => { mine = score.tracks[+$('track').value]; api.renderTracks([mine]); setMute(muted); });
$('play').addEventListener('click', () => api.playPause());
$('start').addEventListener('click', () => { api.tickPosition = 0; scrollTo({ top: 0, behavior: 'smooth' }); });
$('slower').addEventListener('click', () => setSpeed(speed - 5));
$('faster').addEventListener('click', () => setSpeed(speed + 5));
$('mute').addEventListener('click', () => setMute(!muted));
$('metronome').addEventListener('click', () => {
  const on = $('metronome').getAttribute('aria-pressed') !== 'true';
  api.metronomeVolume = on ? 1 : 0;
  $('metronome').setAttribute('aria-pressed', on);
});

navigator.serviceWorker?.register('sw.js').catch((e) => console.warn(e));

// File arrivato dal menu "Condividi" di Android (lo mette da parte sw.js).
if (new URLSearchParams(location.search).has('condiviso')) {
  history.replaceState(null, '', './');
  const cache = await caches.open('cover-lab-condivisi');
  const res = await cache.match('ultimo');
  if (res) {
    await cache.delete('ultimo');
    readBytes(new Uint8Array(await res.arrayBuffer()), decodeURIComponent(res.headers.get('x-nome')));
  }
}
