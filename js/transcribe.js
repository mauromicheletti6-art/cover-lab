// Dalla traccia isolata del basso alle note: due metodi indipendenti
// (Basic Pitch e YIN) uniti da un percorso di Viterbi a una nota per volta.
import { FFT, hann } from './fft.js';

export const RATE = 22050;
export const HOP = 256;            // un fotogramma = 11,6 ms
const WINDOW = 43844, STEP = WINDOW - 7680, LEAD = 3840;

// 44100 -> 22050 con filtro passa-basso.
export function halve(x) {
  const taps = 31, mid = 15, h = new Float64Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const d = i - mid, sinc = d === 0 ? 0.46 : Math.sin(Math.PI * 0.46 * d) / (Math.PI * d);
    h[i] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)));
    sum += h[i];
  }
  const out = new Float32Array(Math.floor(x.length / 2));
  for (let i = 0; i < out.length; i++) {
    let v = 0;
    for (let k = 0; k < taps; k++) v += h[k] * (x[2 * i + k - mid] || 0);
    out[i] = v / sum;
  }
  return out;
}

// Basic Pitch: probabilita' di nota e di attacco per 88 tasti (MIDI 21-108).
export async function basicPitch(ort, session, audio, onProgress = () => {}) {
  const total = Math.ceil(audio.length / HOP);
  const note = new Float32Array(total * 88), onset = new Float32Array(total * 88);
  const windows = Math.ceil((audio.length + LEAD) / STEP);
  for (let w = 0; w < windows; w++) {
    const start = w * STEP - LEAD, chunk = new Float32Array(WINDOW);
    for (let i = 0; i < WINDOW; i++) chunk[i] = audio[start + i] || 0;
    const res = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', chunk, [1, WINDOW, 1]) });
    const n = res['StatefulPartitionedCall:1'].data, o = res['StatefulPartitionedCall:2'].data;
    for (let f = 15; f < 157; f++) {
      const g = Math.round(start / HOP + f);
      if (g < 0 || g >= total) continue;
      for (let p = 0; p < 88; p++) {
        note[g * 88 + p] = n[f * 88 + p];
        onset[g * 88 + p] = Math.max(onset[g * 88 + p], o[f * 88 + p]);
      }
    }
    onProgress((w + 1) / windows);
  }
  return { frames: total, note, onset };
}

// YIN: altezza (in numero MIDI frazionario) e affidabilita' 0-1 per fotogramma.
export function yin(audio22, lowMidi, highMidi) {
  const x = halve(audio22), sr = RATE / 2, hop = HOP / 2, W = 512;
  const maxLag = Math.ceil(sr / (440 * 2 ** ((lowMidi - 1 - 69) / 12)));
  const minLag = Math.max(2, Math.floor(sr / (440 * 2 ** ((highMidi + 1 - 69) / 12))));
  const frames = Math.ceil(audio22.length / HOP);
  const pitch = new Float32Array(frames), conf = new Float32Array(frames);
  const d = new Float32Array(maxLag + 2);
  for (let f = 0; f < frames; f++) {
    const s = f * hop - ((W + maxLag) >> 1);
    if (s < 0 || s + W + maxLag + 2 >= x.length) continue;
    let cum = 0, best = 0, bestV = 9;
    for (let lag = 1; lag <= maxLag + 1; lag++) {
      let sum = 0;
      for (let i = s; i < s + W; i++) { const e = x[i] - x[i + lag]; sum += e * e; }
      cum += sum;
      d[lag] = cum > 0 ? (sum * lag) / cum : 1;
    }
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (d[lag] < 0.15 && d[lag] <= d[lag + 1]) { best = lag; bestV = d[lag]; break; }
      if (d[lag] < bestV) { bestV = d[lag]; best = lag; }
    }
    if (!best) continue;
    const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c;
    const lag = best + (den > 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0);
    pitch[f] = 69 + 12 * Math.log2(sr / lag / 440);
    conf[f] = Math.max(0, 1 - bestV);
  }
  return { frames, pitch, conf };
}

const MINGAP = 8;
const ONSET = 0.3, RISE = 1.25;

export function rms(audio, frames) {
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    const from = Math.max(0, f * HOP - 512), to = Math.min(audio.length, f * HOP + 512);
    for (let i = from; i < to; i++) s += audio[i] * audio[i];
    out[f] = Math.sqrt(s / 1024);
  }
  return out;
}

// mode: 'basicpitch', 'yin' oppure 'both'.
export function decode(bp, yn, level, low, high, mode = 'both') {
  const T = bp.frames, P = high - low + 1, S = P + 1; // stato P = silenzio
  const wBp = mode === 'yin' ? 0 : mode === 'both' ? 0.5 : 1, wY = 1 - wBp;
  const sorted = Float32Array.from(level).sort();
  const gate = Math.max(sorted[Math.floor(sorted.length * 0.95)] * 0.06, 1e-4);
  const salience = new Float32Array(T * P);
  let prev = new Float64Array(S), next = new Float64Array(S);
  const back = new Uint8Array(T * S), CHANGE = 5;
  for (let t = 0; t < T; t++) {
    let top = 0;
    for (let p = 0; p < P; p++) {
      const midi = low + p;
      const gap = yn.pitch[t] - midi;
      const y = yn.pitch[t] ? yn.conf[t] * Math.exp(-gap * gap / 0.18) : 0;
      const v = level[t] < gate ? 0 : wBp * bp.note[t * 88 + midi - 21] + wY * y;
      salience[t * P + p] = v;
      if (v > top) top = v;
    }
    let bestPrev = 0;
    for (let s = 1; s < S; s++) if (prev[s] > prev[bestPrev]) bestPrev = s;
    for (let s = 0; s < S; s++) {
      const emit = s === P ? Math.log(0.02 + Math.max(0, 0.5 - top)) : Math.log(0.02 + salience[t * P + s]);
      const jump = prev[bestPrev] - CHANGE;
      if (prev[s] >= jump) { next[s] = prev[s] + emit; back[t * S + s] = s; }
      else { next[s] = jump + emit; back[t * S + s] = bestPrev; }
    }
    [prev, next] = [next, prev];
  }
  const path = new Uint8Array(T);
  let s = 0;
  for (let i = 1; i < S; i++) if (prev[i] > prev[s]) s = i;
  for (let t = T - 1; t >= 0; t--) { path[t] = s; s = back[t * S + s]; }

  // Spezza le note ribattute dove c'e' un nuovo attacco.
  const attack = (t, midi) => {
    const o = bp.onset[t * 88 + midi - 21];
    let before = Infinity, after = 0;
    for (let k = 1; k <= 5; k++) {
      before = Math.min(before, level[Math.max(0, t - k)]);
      after = Math.max(after, level[Math.min(T - 1, t + k)]);
    }
    const rise = after / (before + gate * 0.5);
    return (o > ONSET && rise > RISE) || rise > 2.5 ? o + 0.1 * rise : 0;
  };
  const notes = [];
  let start = 0;
  for (let t = 1; t <= T; t++) {
    if (t < T && path[t] === path[start]) continue;
    if (path[start] < P) {
      const midi = low + path[start];
      let from = start;
      for (let k = start + MINGAP; k < t - 5; k++) {
        const v = attack(k, midi);
        if (v && v >= attack(k - 1, midi) && v > attack(k + 1, midi) && k - from >= MINGAP) {
          notes.push({ from, to: k, midi }); from = k;
        }
      }
      notes.push({ from, to: t, midi });
    }
    start = t;
  }
  return notes.filter((n) => n.to - n.from >= 5).map((n) => {
    let agree = 0, peak = 0;
    for (let t = n.from; t < n.to; t++) {
      const okY = Math.abs(yn.pitch[t] - n.midi) < 0.6, okB = bp.note[t * 88 + n.midi - 21] > 0.25;
      if (okY && okB) agree++;
      if (level[t] > peak) peak = level[t];
    }
    return { start: (n.from * HOP) / RATE, end: (n.to * HOP) / RATE, midi: n.midi,
      level: peak, confidence: agree / (n.to - n.from) };
  });
}

const FLOOR = 1;

// Curva degli attacchi: quanto cresce l'energia nelle varie bande.
export function onsetEnvelope(audio) {
  const N = 1024, fft = new FFT(N), w = hann(N), bands = 24;
  const frames = Math.ceil(audio.length / HOP), env = new Float32Array(frames), lowEnv = new Float32Array(frames);
  const edges = Array.from({ length: bands + 1 }, (_, i) => Math.round(2 * (N / 4) ** (i / bands)));
  let last = new Float32Array(bands), cur = new Float32Array(bands);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let f = 0; f < frames; f++) {
    const s = f * HOP - N / 2;
    for (let i = 0; i < N; i++) { re[i] = (audio[s + i] || 0) * w[i]; im[i] = 0; }
    fft.transform(re, im);
    for (let b = 0; b < bands; b++) {
      let e = 0;
      for (let k = edges[b]; k < Math.max(edges[b] + 1, edges[b + 1]); k++) e += re[k] * re[k] + im[k] * im[k];
      cur[b] = Math.log10(FLOOR + e);
      const rise = Math.max(0, cur[b] - last[b]);
      if (f) { env[f] += rise; if (b < 7) lowEnv[f] += rise; }
    }
    [last, cur] = [cur, last];
  }
  return { env, lowEnv };
}

// Stima del tempo (autocorrelazione) e dei battiti (programmazione dinamica di Ellis).
export function trackBeats(env, factor = 1) {
  const T = env.length, fps = RATE / HOP;
  let mean = 0, sd = 0;
  for (const v of env) mean += v / T;
  for (const v of env) sd += (v - mean) ** 2 / T;
  sd = Math.sqrt(sd) || 1;
  const x = Float32Array.from(env, (v) => (v - mean) / sd);
  const ac = (lag) => { let s = 0; for (let t = lag; t < T; t++) s += x[t] * x[t - lag]; return s / (T - lag); };
  const lags = Math.ceil((fps * 60) / 45) * 4 + 4, table = new Float32Array(lags);
  for (let l = 1; l < lags; l++) table[l] = ac(l);
  const at = (l) => { const i = Math.floor(l), k = l - i; return table[i] * (1 - k) + table[i + 1] * k; };
  let bpm = 120, best = -Infinity;
  for (let b = 50; b <= 210; b += 0.25) {
    const l = (fps * 60) / b;
    const score = (at(l) + 0.5 * at(2 * l) + 0.5 * at(4 * l)) * Math.exp(-0.5 * (Math.log2(b / 112) / 0.7) ** 2);
    if (score > best) { best = score; bpm = b; }
  }
  bpm *= factor;
  const period = (fps * 60) / bpm;
  const score = new Float32Array(T), from = new Int32Array(T).fill(-1);
  for (let t = 0; t < T; t++) {
    let top = 0;
    for (let k = Math.round(t - 2 * period); k <= t - period / 2; k++) {
      if (k < 0) continue;
      const v = score[k] - 100 * Math.log((t - k) / period) ** 2;
      if (v > top) { top = v; from[t] = k; }
    }
    score[t] = x[t] + top;
  }
  let t = T - 1;
  for (let k = Math.max(0, Math.floor(T - period)); k < T; k++) if (score[k] > score[t]) t = k;
  const beats = [];
  for (; t >= 0; t = from[t]) beats.unshift((t * HOP) / RATE);
  const sec = 60 / bpm;
  while (beats[0] > sec * 0.5) beats.unshift(beats[0] - sec);
  while (beats[beats.length - 1] < (T * HOP) / RATE) beats.push(beats[beats.length - 1] + sec);
  const gaps = beats.slice(1).map((b, i) => b - beats[i]).sort((a, b) => a - b);
  return { beats, bpm: 60 / gaps[gaps.length >> 1] };
}

// Allinea le note ai sedicesimi (4 per battito) e sceglie dove cade l'uno.
export function quantize(notes, beats, lowEnv, shift = 0) {
  const pos = (time) => {
    let lo = 0, hi = beats.length - 2;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (beats[m] <= time) lo = m; else hi = m - 1; }
    return lo + (time - beats[lo]) / (beats[lo + 1] - beats[lo]);
  };
  let c = 0, s = 0;
  for (const n of notes) { const a = 2 * Math.PI * 4 * pos(n.start); c += Math.cos(a); s += Math.sin(a); }
  const bias = Math.atan2(s, c) / (2 * Math.PI); // ritardo costante, in sedicesimi
  const phase = [0, 0, 0, 0];
  for (const n of notes) {
    const q = Math.round(4 * pos(n.start) - bias);
    if (q >= 0 && q % 4 === 0) phase[(q / 4) % 4] += 1 + Math.min(1, n.end - n.start);
  }
  const lows = beats.map((b) => { const f = Math.round((b * RATE) / HOP); let m = 0; for (let k = f - 3; k <= f + 3; k++) m = Math.max(m, lowEnv[k] || 0); return m; });
  const lowMean = lows.reduce((a, b) => a + b, 0) / lows.length || 1;
  lows.forEach((v, i) => { phase[i % 4] += (0.5 * v) / lowMean; });
  const first = (phase.indexOf(Math.max(...phase)) + shift) % 4;
  const lead = first ? (4 - first) * 4 : 0; // pausa iniziale per completare la battuta
  const cells = new Map();
  let error = 0;
  for (const n of notes) {
    const exact = 4 * pos(n.start) - bias, q = Math.max(0, Math.round(exact));
    error += Math.abs(exact - Math.round(exact)) / notes.length;
    const e = Math.max(q + 1, Math.round(4 * pos(n.end) - bias));
    const old = cells.get(q);
    if (!old || e - q > old.e - old.q) cells.set(q, { ...n, q, e });
  }
  const out = [...cells.values()].sort((a, b) => a.q - b.q);
  out.forEach((n, i) => { if (out[i + 1]) n.e = Math.min(n.e, out[i + 1].q); n.q += lead; n.e += lead; });
  return { notes: out, lead, gridError: error };
}
