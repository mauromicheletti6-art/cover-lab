// Separazione degli strumenti con Demucs (htdemucs) in 21 pezzi ONNX.
// Preparazione e ricostruzione del segnale replicano demucs/htdemucs.py.
import { FFT, hann } from './fft.js';

export const SR = 44100;
const SEG = 343980; // 7,8 secondi: lunghezza fissa richiesta dal modello
const NFFT = 4096, HOP = 1024, BINS = 2048, FRAMES = 336, PAD = 1536;
const STEMS = ['drums', 'bass', 'other', 'vocals'];
const OVERLAP = 0.25; // come Demucs originale

// Nodi che in fp16 su GPU darebbero NaN: vanno calcolati sulla CPU.
const CPU_NODES = ['/ReduceMean', '/Sub', '/Pow', '/ReduceMean_1', '/Clip', '/Sqrt', '/Add', '/Div',
  '/ReduceMean_2', '/Sub_1', '/Pow_1', '/ReduceMean_3', '/Clip_1', '/Sqrt_1', '/Add_1', '/Div_1'];

const fft = new FFT(NFFT);
const win = hann(NFFT);

// Spettrogramma stereo [4, 2048, 336]: reale/immaginario del sinistro, poi del destro.
export function spectrogram(left, right) {
  const out = new Float32Array(4 * BINS * FRAMES);
  const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
  const size = BINS * FRAMES, k = 1 / Math.sqrt(NFFT);
  for (let t = 0; t < FRAMES; t++) {
    const start = t * HOP - PAD;
    for (let i = 0; i < NFFT; i++) {
      let p = start + i;
      if (p < 0) p = -p;
      else if (p >= SEG) p = 2 * (SEG - 1) - p;
      re[i] = left[p] * win[i];
      im[i] = right[p] * win[i];
    }
    fft.transform(re, im);
    for (let f = 0; f < BINS; f++) {
      const g = (NFFT - f) % NFFT, o = f * FRAMES + t;
      out[o] = 0.5 * (re[f] + re[g]) * k;
      out[size + o] = 0.5 * (im[f] - im[g]) * k;
      out[2 * size + o] = 0.5 * (im[f] + im[g]) * k;
      out[3 * size + o] = -0.5 * (re[f] - re[g]) * k;
    }
  }
  return out;
}

// Inversa, sommata direttamente in versione mono (media dei due canali).
export function inverseMono(spec, offset, out) {
  const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
  const size = BINS * FRAMES, k = Math.sqrt(NFFT) / NFFT / 1.5; // 1.5 = somma delle finestre^2
  for (let t = 0; t < FRAMES; t++) {
    re[BINS] = 0; im[BINS] = 0;
    for (let f = 0; f < BINS; f++) {
      const o = offset + f * FRAMES + t;
      const a = 0.5 * (spec[o] + spec[2 * size + o]);
      const b = 0.5 * (spec[size + o] + spec[3 * size + o]);
      re[f] = a; im[f] = b;
      if (f > 0) { re[NFFT - f] = a; im[NFFT - f] = -b; }
    }
    im[0] = 0;
    fft.transform(re, im, true);
    const start = t * HOP - PAD;
    for (let i = 0; i < NFFT; i++) {
      const p = start + i;
      if (p >= 0 && p < SEG) out[p] += re[i] * win[i] * k;
    }
  }
}

export class Separator {
  constructor(ort, { gpu }) {
    this.ort = ort;
    this.gpu = gpu;
    this.pieces = [];
  }

  async load(manifest, getBytes, onProgress = () => {}) {
    this.manifest = manifest;
    this.lastUse = new Map();
    manifest.pieces.forEach((p, i) => p.inputs.forEach((n) => this.lastUse.set(n, i)));
    const finals = new Set(Object.values(manifest.outputs));
    for (let i = 0; i < manifest.pieces.length; i++) {
      const piece = manifest.pieces[i];
      const bytes = await getBytes(piece.file);
      const options = { graphOptimizationLevel: 'all' };
      if (this.gpu) {
        options.executionProviders = [i === 0 ? { name: 'webgpu', forceCpuNodeNames: CPU_NODES } : 'webgpu'];
        options.preferredOutputLocation = Object.fromEntries(
          piece.outputs.map((n) => [n, finals.has(n) ? 'cpu' : 'gpu-buffer']));
      }
      this.pieces.push(await this.ort.InferenceSession.create(bytes, options));
      onProgress((i + 1) / manifest.pieces.length);
    }
  }

  async runSegment(left, right) {
    const { ort, manifest } = this;
    const mix = new Float32Array(2 * SEG);
    mix.set(left); mix.set(right, SEG);
    const values = new Map([
      ['mix', new ort.Tensor('float32', mix, [1, 2, SEG])],
      ['mag', new ort.Tensor('float32', spectrogram(left, right), [1, 4, BINS, FRAMES])],
    ]);
    for (let i = 0; i < this.pieces.length; i++) {
      const { inputs, outputs } = manifest.pieces[i];
      const result = await this.pieces[i].run(Object.fromEntries(inputs.map((n) => [n, values.get(n)])));
      if (!this.gpu) await new Promise((r) => setTimeout(r)); // la pagina resta reattiva
      for (const n of outputs) values.set(n, result[n]);
      for (const n of inputs) if (this.lastUse.get(n) === i) { values.get(n).dispose(); values.delete(n); }
    }
    const freq = values.get(manifest.outputs.freq), time = values.get(manifest.outputs.time);
    const res = { freq: freq.data, time: time.data };
    return res;
  }

  // Restituisce le tracce mono richieste, es. { bass, drums }.
  async separate(left, right, wanted, onProgress = () => {}) {
    const n = left.length;
    let mean = 0, sq = 0;
    for (let i = 0; i < n; i++) { const v = (left[i] + right[i]) / 2; mean += v; sq += v * v; }
    mean /= n;
    const std = Math.sqrt(Math.max(sq / n - mean * mean, 0)) + 1e-8;

    const out = Object.fromEntries(wanted.map((s) => [s, new Float32Array(n)]));
    const weight = new Float32Array(n);
    const stride = Math.floor(SEG * (1 - OVERLAP));
    const count = Math.max(1, Math.ceil((n - SEG * OVERLAP) / stride));
    const l = new Float32Array(SEG), r = new Float32Array(SEG), tmp = new Float32Array(SEG), total = new Float32Array(SEG);
    const energy = [0, 0, 0, 0];
    let mixEnergy = 1e-9, missing = 0;
    for (let c = 0; c < count; c++) {
      const start = c * stride, len = Math.min(SEG, n - start);
      l.fill(0); r.fill(0);
      for (let i = 0; i < len; i++) { l[i] = (left[start + i] - mean) / std; r[i] = (right[start + i] - mean) / std; }
      const { freq, time } = await this.runSegment(l, r);
      const probe = freq[1000] + time[1000];
      if (!Number.isFinite(probe)) throw new Error('Il modello ha prodotto valori non validi su questo dispositivo.');
      for (let i = 0; i < len; i++) weight[start + i] += Math.min(i + 1, SEG - i);
      // La somma dei quattro strumenti deve ridare il brano: se non torna,
      // il dispositivo sta sbagliando i calcoli.
      total.fill(0);
      for (let s = 0; s < STEMS.length; s++) {
        tmp.fill(0);
        inverseMono(freq, s * 4 * BINS * FRAMES, tmp);
        const base = s * 2 * SEG, dest = out[STEMS[s]];
        for (let i = 0; i < len; i++) {
          const v = tmp[i] + 0.5 * (time[base + i] + time[base + SEG + i]);
          total[i] += v;
          energy[s] += v * v;
          if (dest) dest[start + i] += (v * std + mean) * Math.min(i + 1, SEG - i);
        }
      }
      for (let i = 0; i < len; i++) {
        const m = 0.5 * (l[i] + r[i]);
        mixEnergy += m * m; missing += (m - total[i]) ** 2;
      }
      // Con i calcoli giusti lo scarto e' sotto -30 dB.
      if (this.gpu && mixEnergy > 1 && !(missing < mixEnergy * 0.03)) throw new Error('La scheda grafica sbaglia i calcoli.');
      onProgress((c + 1) / count);
    }
    for (const stem of wanted) for (let i = 0; i < n; i++) out[stem][i] /= weight[i];
    const sum = energy.reduce((a, b) => a + b, 1e-9);
    this.check = {
      residual: 10 * Math.log10(missing / mixEnergy + 1e-9), // dB, piu' basso = meglio
      share: Object.fromEntries(STEMS.map((n, i) => [n, energy[i] / sum])),
    };
    return out;
  }

  async release() {
    for (const p of this.pieces) await p.release();
    this.pieces = [];
  }
}
