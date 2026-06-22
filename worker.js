// Web Worker: carga Whisper y transcribe, sin bloquear la interfaz.
// Usa WebGPU si está disponible (mucho más rápido) y cae a CPU/WASM si no.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

// Usamos modelos remotos (Hugging Face), no locales.
env.allowLocalModels = false;

let transcriber = null;
let loadedKey = null;

async function supportsWebGPU() {
  try {
    if (!navigator.gpu) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return !!adapter;
  } catch (_) {
    return false;
  }
}

async function build(model, device) {
  const opts = {
    device,
    progress_callback: (p) => self.postMessage({ type: 'progress', data: p }),
  };
  if (device === 'webgpu') {
    // Combo recomendado para Whisper en WebGPU: encoder en fp32, decoder en q4.
    opts.dtype = { encoder_model: 'fp32', decoder_model_merged: 'q4' };
  }
  return pipeline('automatic-speech-recognition', model, opts);
}

async function getTranscriber(model, preferWebGPU) {
  const useGPU = preferWebGPU && (await supportsWebGPU());
  const device = useGPU ? 'webgpu' : 'wasm';
  const key = model + '|' + device;

  if (transcriber && loadedKey === key) return { t: transcriber, device };

  if (transcriber) {
    try { await transcriber.dispose?.(); } catch (_) {}
    transcriber = null;
    loadedKey = null;
  }

  transcriber = await build(model, device);
  loadedKey = key;
  return { t: transcriber, device };
}

self.onmessage = async (e) => {
  if (e.data.type !== 'transcribe') return;
  const { audio, model, language, task, useWebGPU } = e.data;

  try {
    self.postMessage({ type: 'status', data: 'loading-model' });

    let res;
    try {
      res = await getTranscriber(model, useWebGPU);
    } catch (gpuErr) {
      // Si falla la creación en WebGPU, reintentamos en CPU.
      if (useWebGPU) {
        self.postMessage({ type: 'info', data: 'WebGPU falló, usando CPU.' });
        res = await getTranscriber(model, false);
      } else {
        throw gpuErr;
      }
    }

    self.postMessage({ type: 'device', data: res.device });
    self.postMessage({ type: 'status', data: 'transcribing' });

    const output = await res.t(audio, {
      // Permite audios largos dividiéndolos en trozos de 30s.
      chunk_length_s: 30,
      stride_length_s: 5,
      language: language === 'auto' ? null : language,
      task,
      return_timestamps: true,
    });

    self.postMessage({ type: 'complete', data: output });
  } catch (err) {
    self.postMessage({ type: 'error', data: err?.message || String(err) });
  }
};
