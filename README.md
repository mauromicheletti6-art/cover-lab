# Cover Lab

Web app per imparare cover di basso (e poi chitarra) dal telefono. Tutto il calcolo avviene nel browser: i file audio non vengono caricati da nessuna parte.

## Cerca (`cerca.html`)

Link già compilati ai siti di tab (nessuno scraping), video YouTube con la YouTube Data API e brani salvati. La chiave API la inserisce l'utente e resta nel suo browser: non va mai messa nel codice. I risultati restano in cache 30 giorni.

## Suona (`index.html`)

Apre file Guitar Pro (gp3-gp) e MusicXML con alphaTab: pentagramma, tab, cursore, velocità, metronomo, possibilità di togliere il proprio strumento. Il codice è in `js/player.js`; `sw.js` serve per l'uso senza rete e per ricevere file dal menu Condividi di Android.

## Trascrivi (`trascrivi.html`)

Da un file audio alla tab di basso in testo e MIDI.

1. `js/separate.js`: isola basso e batteria con Demucs (htdemucs) su WebGPU.
2. `js/transcribe.js`: riconosce le note con Basic Pitch e YIN, stima i battiti, allinea ai sedicesimi.
3. `js/tab.js`: sceglie corda e tasto, scrive la tab e il MIDI.

Prova in locale: `python3 -m http.server`, poi apri `http://localhost:8000`.

Limiti della trascrizione: solo 4/4, sedicesimi senza terzine, una nota per volta.

## Componenti di terze parti

- [Demucs](https://github.com/adefossez/demucs) (MIT), [versione ONNX per browser](https://huggingface.co/monteslu/htdemucs-web-onnx) (MIT), scaricata al primo uso
- [Basic Pitch](https://github.com/spotify/basic-pitch) di Spotify (Apache 2.0), `models/basic-pitch.onnx`
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT), `vendor/ort`
- [alphaTab](https://alphatab.net) (MPL 2.0), font Bravura (OFL) e suoni Sonivox (Apache 2.0), `vendor/alphatab`
