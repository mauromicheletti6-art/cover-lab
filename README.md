# Cover Lab

Web app per imparare cover di basso (e poi chitarra) dal telefono. Tutto il calcolo avviene nel browser: i file audio non vengono caricati da nessuna parte.

**Tappa 1, prova della trascrizione:** da un file audio alla tab di basso in testo e MIDI.

1. `js/separate.js`: isola basso e batteria con Demucs (htdemucs) su WebGPU.
2. `js/transcribe.js`: riconosce le note con Basic Pitch e YIN, stima i battiti, allinea ai sedicesimi.
3. `js/tab.js`: sceglie corda e tasto, scrive la tab e il MIDI.

Prova in locale: `python3 -m http.server`, poi apri `http://localhost:8000`.

Limiti attuali: solo 4/4, sedicesimi senza terzine, una nota per volta.

## Componenti di terze parti

- [Demucs](https://github.com/adefossez/demucs) (MIT), [versione ONNX per browser](https://huggingface.co/monteslu/htdemucs-web-onnx) (MIT), scaricata al primo uso
- [Basic Pitch](https://github.com/spotify/basic-pitch) di Spotify (Apache 2.0), `models/basic-pitch.onnx`
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT), `vendor/ort`
