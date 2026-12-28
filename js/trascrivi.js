import { Separator, SR } from './separate.js';
import { analyse, build } from './pipeline.js';
import { TUNINGS, textTab, midiFile } from './tab.js';

// Modello Demucs in versione browser, bloccato a una revisione precisa.
const MODEL = new URLSearchParams(location.search).get('model') === 'local' ? 'models/htdemucs/'
  : 'https://huggingface.co/monteslu/htdemucs-web-onnx/resolve/a4a57cc0cf707e5b9a3e6ad3c2c4b21fcbe608c1/';
const CACHE = 'cover-lab-modelli-1';
const $ = (id) => document.getElementById(id);
const pct = (x) => `${Math.round(x * 100)}%`;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Ogni variante e' una copia separata del motore: se quella con la scheda
// grafica si guasta, l'altra riparte pulita.
async function engine(gpu) {
  const ort = await import(`../vendor/ort/ort.webgpu.min.mjs?motore=${gpu ? 'gpu' : 'cpu'}`);
  ort.env.wasm.wasmPaths = new URL('../vendor/ort/', import.meta.url).href;
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  return ort;
}

for (const [id, t] of Object.entries(TUNINGS)) $('tuning').add(new Option(t.label, id));

let gpuInfo = null, current = null, urls = [];

async function checkDevice() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  const f16 = !!adapter?.features.has('shader-f16');
  const i = adapter?.info ?? {};
  gpuInfo = { ok: f16, name: [i.vendor, i.architecture, i.description].filter(Boolean).join(' ') || 'sconosciuta', found: !!adapter };
  $('device').textContent = f16
    ? 'Scheda grafica pronta. Il primo avvio scarica 126 MB: meglio col Wi-Fi.'
    : 'Qui non posso usare la scheda grafica: la separazione funzionerà, ma sarà lenta. Prova con 30 secondi.';
}
const deviceReady = checkDevice();

$('file').addEventListener('change', () => {
  const f = $('file').files[0];
  $('go').disabled = !f;
  $('fileName').textContent = f ? f.name : 'Scegli il file audio';
  $('fileInfo').textContent = f ? `${(f.size / 1e6).toFixed(1)} MB` : 'MP3, WAV, M4A, FLAC. Resta sul telefono.';
});

async function fetchCached(url) {
  const cache = await caches.open(CACHE).catch(() => null);
  let res = await cache?.match(url);
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error(`Download del modello non riuscito (${res.status}).`);
    await cache?.put(url, res.clone()).catch(() => {}); // senza spazio si prosegue lo stesso
  }
  return new Uint8Array(await res.arrayBuffer());
}

function stage(text, value) {
  $('stage').textContent = text;
  if (value === undefined) $('bar').removeAttribute('value'); else $('bar').value = value;
}

async function loadAudio(file, from, length) {
  const ctx = new OfflineAudioContext(2, 1, SR);
  let audio;
  try { audio = await ctx.decodeAudioData(await file.arrayBuffer()); }
  catch { throw new Error('Non riesco a leggere questo file audio. Prova con un MP3 o un WAV.'); }
  const a = Math.floor(from * SR), b = length ? Math.min(audio.length, a + length * SR) : audio.length;
  if (b - a < SR * 5) throw new Error(`Servono almeno 5 secondi di audio. Il brano dura ${clock(audio.duration)}: controlla il punto di partenza.`);
  const left = audio.getChannelData(0).slice(a, b);
  const right = audio.numberOfChannels > 1 ? audio.getChannelData(1).slice(a, b) : left;
  return { left, right };
}

function wav(samples) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return new Blob([buf], { type: 'audio/wav' });
}

// Brano originale abbassato + suono semplice, un'ottava sopra, per ogni nota trovata.
function checkTrack({ left, right }, notes) {
  const out = new Float32Array(left.length);
  for (let i = 0; i < out.length; i++) out[i] = (left[i] + right[i]) * 0.22;
  for (const n of notes) {
    const f = 440 * 2 ** ((n.midi + 12 - 69) / 12), s = Math.floor(n.start * SR), e = Math.min(out.length, Math.floor(n.end * SR));
    for (let i = s; i < e; i++) {
      const t = (i - s) / SR, env = Math.min(1, t / 0.005, (e - i) / 400) * Math.exp(-2 * t), p = 2 * Math.PI * f * t;
      out[i] += 0.3 * env * (Math.sin(p) + 0.4 * Math.sin(2 * p) + 0.2 * Math.sin(3 * p));
    }
  }
  return out;
}

function link(id, blob, name) {
  const url = URL.createObjectURL(blob);
  urls.push(url);
  const el = $(id);
  if (name) { el.href = url; el.download = name; } else el.src = url;
}

function drawTab() {
  const r = build(current.data, { factor: +$('factor').value, shift: +$('shift').value });
  const names = TUNINGS[current.data.tuning].names;
  const title = `${current.name}\nBasso, accordatura ${TUNINGS[current.data.tuning].label}, circa ${Math.round(r.bpm)} BPM\n\n`;
  $('tab').textContent = textTab(r.notes, names, innerWidth > 600 ? 2 : 1);
  link('dlTab', new Blob([title + textTab(r.notes, names, 2)], { type: 'text/plain;charset=utf-8' }), `${current.name} - basso.txt`);
  link('dlMidi', new Blob([midiFile(r.notes, r.beats, r.lead)], { type: 'audio/midi' }), `${current.name} - basso.mid`);
  return r;
}

function verdict(r) {
  if (!r.raw.length) return ['Nessuna nota di basso trovata', 'Il basso isolato è quasi vuoto. Ascoltalo qui sotto: forse in questo punto del brano non suona, o è troppo basso nel mix.'];
  const conf = r.raw.reduce((s, n) => s + n.confidence, 0) / r.raw.length;
  const parts = [conf > 0.85 ? 'I due metodi di ascolto concordano quasi ovunque: buon segno.'
    : conf > 0.65 ? 'I due metodi di ascolto concordano solo in parte: aspettati diverse note da correggere.'
      : 'I due metodi di ascolto spesso non concordano: questa tab è poco affidabile.'];
  if (r.gridError > 0.17) parts.push('Le note cadono spesso fuori dalla griglia: il ritmo scritto può essere sbagliato (terzine, swing o battito stimato male).');
  return [`${r.notes.length} note, circa ${Math.round(r.bpm)} BPM`, parts.join(' '), conf];
}

$('form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const file = $('file').files[0];
  if (!file) return;
  const [m, s] = $('from').value.includes(':') ? $('from').value.split(':') : [0, $('from').value];
  const began = performance.now(), times = {};
  let mark = began, lock = null, separator = null;
  const lap = (name) => { const now = performance.now(); times[name] = (now - mark) / 1000; mark = now; };
  const timer = setInterval(() => { $('clock').textContent = clock((performance.now() - began) / 1000); }, 500);
  const wake = async () => { if (document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen').catch(() => null); };
  document.addEventListener('visibilitychange', wake);

  $('go').disabled = true;
  $('error').hidden = $('result').hidden = true;
  $('progress').hidden = false;
  current = null;
  urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
  $('factor').value = '1'; $('shift').value = '0';
  try {
    await wake();
    await deviceReady;
    navigator.storage?.persist?.().catch(() => {});
    stage('Leggo il file audio…');
    const mix = await loadAudio(file, (+m || 0) * 60 + (+s || 0), +$('length').value);
    const seconds = mix.left.length / SR;
    lap('lettura');

    const manifest = await (await fetch('models/htdemucs-manifest.json')).json();
    let ort;
    const isolate = async (gpu) => {
      const how = gpu ? '' : ' (col processore, più lento)';
      const preparing = `Preparo il modello che separa gli strumenti${how}…`, working = `Isolo il basso${how}…`;
      stage(preparing, 0);
      ort = await engine(gpu);
      separator = new Separator(ort, { gpu });
      await separator.load(manifest, (f) => fetchCached(MODEL + f), (p) => stage(preparing, p));
      lap('modello');
      stage(working, 0);
      const out = await separator.separate(mix.left, mix.right, ['bass', 'drums'], (p) => stage(working, p));
      check = separator.check;
      return out;
    };
    let check, stems, usedGpu = gpuInfo.ok, gpuProblem = '';
    try { stems = await isolate(usedGpu); }
    catch (e) {
      if (!usedGpu) throw e;
      console.warn(e);
      gpuProblem = e?.message ?? String(e);
      await separator?.release().catch(() => {});
      usedGpu = false;
      stems = await isolate(false);
    }
    await separator.release(); separator = null;
    lap('separazione');

    stage('Riconosco le note…', 0);
    const pitch = await ort.InferenceSession.create(await fetchCached('models/basic-pitch.onnx'), { executionProviders: ['wasm'] });
    const data = await analyse(ort, pitch, stems, $('tuning').value, (p) => stage('Riconosco le note…', p));
    await pitch.release();
    lap('note');

    current = { data, name: file.name.replace(/\.[^.]+$/, '') };
    const r = drawTab();
    const [title, text, conf] = verdict(r);
    $('summary').textContent = title; $('quality').textContent = text;
    link('stem', wav(stems.bass)); link('dlStem', wav(stems.bass), `${current.name} - solo basso.wav`);
    link('check', wav(checkTrack(mix, r.raw)));
    lap('tab');
    const total = (performance.now() - began) / 1000;
    $('report').textContent = [
      `Audio trascritto: ${clock(seconds)}`, `Tempo totale: ${clock(total)}`,
      ...Object.entries(times).map(([k, v]) => `  ${k}: ${v.toFixed(1)} s`),
      `Separazione: ${(seconds / times.separazione).toFixed(2)} volte il tempo reale`,
      `Motore: ${usedGpu ? 'scheda grafica' : 'processore'} (${gpuInfo.name})`,
      ...(gpuProblem ? [`Scheda grafica scartata: ${gpuProblem.slice(0, 200)}`] : []),
      `Controllo dei calcoli: ${check.residual.toFixed(0)} dB (${check.residual < -25 ? 'giusti' : 'sospetti'})`,
      `Nel brano: basso ${pct(check.share.bass)}, batteria ${pct(check.share.drums)}, voce ${pct(check.share.vocals)}, altro ${pct(check.share.other)}`,
      `Accordo fra i metodi: ${conf === undefined ? '-' : Math.round(conf * 100) + '%'}`,
      `Scarto dalla griglia: ${Math.round(r.gridError * 100)}% di un sedicesimo`,
    ].join('\n');
    $('result').hidden = false;
    $('result').scrollIntoView({ behavior: 'smooth' });
  } catch (e) {
    console.error(e);
    $('error').textContent = `Trascrizione interrotta durante "${$('stage').textContent}" ${e?.message ?? e}`;
    $('error').hidden = false;
    await separator?.release().catch(() => {});
  } finally {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', wake);
    lock?.release().catch(() => {});
    $('progress').hidden = true;
    $('go').disabled = false;
  }
});

for (const id of ['factor', 'shift']) $(id).addEventListener('change', () => { if (current) drawTab(); });
$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('report').textContent);
  $('copy').textContent = 'Copiati';
});
