// Scelta di corda e tasto, tab in testo e file MIDI.
export const TUNINGS = {
  standard: { label: 'Standard (MI LA RE SOL)', open: [28, 33, 38, 43], names: ['E', 'A', 'D', 'G'] },
  mezzo: { label: 'Mezzo tono sotto', open: [27, 32, 37, 42], names: ['Eb', 'Ab', 'Db', 'Gb'] },
  drop: { label: 'Drop D (RE LA RE SOL)', open: [26, 33, 38, 43], names: ['D', 'A', 'D', 'G'] },
  cinque: { label: '5 corde (SI MI LA RE SOL)', open: [23, 28, 33, 38, 43], names: ['B', 'E', 'A', 'D', 'G'] },
};
export const MAX_FRET = 20;

// Percorso piu' comodo: pochi spostamenti della mano, meglio in basso sul manico.
export function assignFrets(notes, open) {
  const layers = notes.map((n) => open
    .map((o, string) => ({ string, fret: n.midi - o }))
    .filter((p) => p.fret >= 0 && p.fret <= MAX_FRET));
  let states = [];
  const history = [];
  layers.forEach((options, i) => {
    const rest = i ? notes[i].q - notes[i - 1].e : 0;
    const now = [];
    for (const o of options) {
      const own = o.fret * 0.12 + Math.max(0, o.fret - 7) * 0.25;
      // "hand" = posizione della mano; una corda a vuoto non la sposta.
      const starts = o.fret ? [o.fret, o.fret - 1, o.fret - 2, o.fret - 3].filter((h) => h >= 1) : [0];
      for (const h of starts) {
        let best = null;
        for (const p of states.length ? states : [{ cost: 0, hand: h || 1, string: o.string, index: -1 }]) {
          const hand = h || p.hand;
          const cost = p.cost + own + Math.abs(hand - p.hand) * (rest > 4 ? 0.3 : 0.8) + Math.abs(o.string - p.string) * 0.15;
          if (!best || cost < best.cost) best = { ...o, hand, cost, prev: p.index };
        }
        best.index = now.length;
        now.push(best);
      }
    }
    history.push(now);
    states = now;
  });
  let state = states.reduce((a, b) => (a && a.cost <= b.cost ? a : b), null);
  for (let i = notes.length - 1; i >= 0 && state; i--) {
    notes[i].string = state.string; notes[i].fret = state.fret;
    state = i ? history[i - 1][state.prev] : null;
  }
  return notes;
}

export function textTab(notes, names, barsPerLine = 2) {
  const strings = names.length, last = notes.length ? notes[notes.length - 1].q : 0;
  const bars = Math.floor(last / 16) + 1, width = Math.max(...names.map((n) => n.length));
  const rows = Array.from({ length: strings }, () => Array(bars * 16).fill('--'));
  for (const n of notes) rows[n.string][n.q] = String(n.fret).padEnd(2, '-');
  const lines = [];
  for (let b = 0; b < bars; b += barsPerLine) {
    const end = Math.min(bars, b + barsPerLine);
    lines.push(`Battuta ${b + 1}`);
    for (let s = strings - 1; s >= 0; s--) {
      let line = names[s].padEnd(width) + '|';
      for (let k = b; k < end; k++) line += '-' + rows[s].slice(k * 16, k * 16 + 16).join('') + '|';
      lines.push(line);
    }
    lines.push('');
  }
  return lines.join('\n');
}

// MIDI con un cambio di tempo per battito, cosi' resta in sincrono col brano.
export function midiFile(notes, beats, lead) {
  const PPQ = 480, events = [];
  const text = (t) => [...new TextEncoder().encode(t)];
  const tempo = (us) => [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255];
  events.push([0, 0, [0xff, 0x58, 4, 4, 2, 24, 8]], [0, 0, [0xff, 0x03, 5, ...text('Basso')]], [0, 0, [0xc0, 33]]);
  for (let i = 0; i + 1 < beats.length; i++) {
    const us = Math.round((beats[i + 1] - beats[i]) * 1e6);
    if (i === 0 && lead) events.push([0, 0, tempo(us)]);
    events.push([(i + lead / 4) * PPQ, 0, tempo(us)]);
  }
  const peak = notes.reduce((m, n) => Math.max(m, n.level), 1e-6);
  for (const n of notes) {
    events.push([n.q * PPQ / 4, 2, [0x90, n.midi, Math.round(50 + 70 * Math.sqrt(n.level / peak))]]);
    events.push([n.e * PPQ / 4, 1, [0x80, n.midi, 0]]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const data = [];
  let now = 0;
  const varlen = (v) => { const o = [v & 127]; while ((v >>= 7)) o.unshift((v & 127) | 128); return o; };
  for (const [tick, , bytes] of events) { for (const b of varlen(tick - now)) data.push(b); for (const b of bytes) data.push(b); now = tick; }
  data.push(0, 0xff, 0x2f, 0);
  const u32 = (v) => [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];
  return new Uint8Array([...text('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, PPQ >> 8, PPQ & 255, ...text('MTrk'), ...u32(data.length)].concat(data));
}
