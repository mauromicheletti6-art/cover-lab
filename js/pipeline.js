// Passaggi dopo la separazione: note grezze, griglia ritmica, tab.
import { halve, basicPitch, yin, rms, decode, onsetEnvelope, trackBeats, quantize } from './transcribe.js';
import { assignFrets, TUNINGS, MAX_FRET } from './tab.js';

const pause = () => new Promise((r) => setTimeout(r));

// Parte lenta: si calcola una volta sola.
export async function analyse(ort, pitchSession, stems, tuning, onProgress) {
  const { open } = TUNINGS[tuning];
  const low = open[0], high = open[open.length - 1] + MAX_FRET;
  const bass = halve(stems.bass), drums = halve(stems.drums);
  let peak = 1e-6;
  for (const v of bass) peak = Math.max(peak, Math.abs(v));
  const loud = bass.map((v) => (v * 0.9) / peak);
  const bp = await basicPitch(ort, pitchSession, loud, (p) => onProgress?.(p * 0.7));
  await pause();
  const yn = yin(loud, low, high);
  onProgress?.(0.9);
  await pause();
  const level = rms(loud, bp.frames);
  const both = new Float32Array(bass.length);
  for (let i = 0; i < both.length; i++) both[i] = drums[i] + bass[i];
  // Volume uniforme, cosi' la ricerca dei battiti non dipende da quanto e' forte il brano.
  let power = 0;
  for (const v of both) power += v * v;
  const gain = 0.1 / Math.sqrt(power / both.length + 1e-12);
  for (let i = 0; i < both.length; i++) both[i] *= gain;
  const { env, lowEnv } = onsetEnvelope(both);
  onProgress?.(1);
  return { bp, yn, level, env, lowEnv, low, high, tuning };
}

// Parte veloce: si puo' ripetere quando si corregge il tempo.
export function build(a, { factor = 1, shift = 0, mode = 'both' } = {}) {
  const raw = decode(a.bp, a.yn, a.level, a.low, a.high, mode);
  const { beats, bpm } = trackBeats(a.env, factor);
  const grid = quantize(raw, beats, a.lowEnv, shift);
  assignFrets(grid.notes, TUNINGS[a.tuning].open);
  return { raw, beats, bpm, ...grid };
}
