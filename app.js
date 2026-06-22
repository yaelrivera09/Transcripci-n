// Lógica de interfaz: archivos, grabación, decodificación de audio y resultados.

const $ = (id) => document.getElementById(id);
const drop = $('drop');
const fileInput = $('file');
const recBtn = $('recBtn');
const transcribeBtn = $('transcribeBtn');
const cancelBtn = $('cancelBtn');
const clearBtn = $('clearBtn');
const filemeta = $('filemeta');
const estimateEl = $('estimate');
const player = $('player');
const barFill = $('barFill');
const statusEl = $('status');
const metaEl = $('meta');
const gpuToggle = $('gpuToggle');
const gpuStatus = $('gpuStatus');
const modelSel = $('model');
const langSel = $('lang');
const taskSel = $('task');
const out = $('out');
const resultInfo = $('resultInfo');
const copyBtn = $('copyBtn');
const txtBtn = $('txtBtn');
const srtBtn = $('srtBtn');
const vttBtn = $('vttBtn');
const tsToggle = $('tsToggle');

let audioData = null;     // Float32Array a 16kHz mono, lista para Whisper
let audioDuration = 0;    // segundos del audio cargado
let lastResult = null;    // { text, chunks }
let mediaRecorder = null;
let recChunks = [];
let usedDevice = null;    // 'webgpu' | 'wasm'
let timerId = null;
let startTime = 0;

// ---------- Preferencias recordadas ----------
['model', 'lang', 'task'].forEach((id) => {
  const saved = localStorage.getItem('tr_' + id);
  if (saved !== null) $(id).value = saved;
  $(id).addEventListener('change', () => {
    localStorage.setItem('tr_' + id, $(id).value);
    updateEstimate();
  });
});
{
  const g = localStorage.getItem('tr_gpu');
  if (g !== null) gpuToggle.checked = g === '1';
}
gpuToggle.addEventListener('change', () => {
  localStorage.setItem('tr_gpu', gpuToggle.checked ? '1' : '0');
  updateEstimate();
});

// ---------- Detección de WebGPU ----------
(async () => {
  let ok = false;
  try {
    if (navigator.gpu) ok = !!(await navigator.gpu.requestAdapter());
  } catch (_) {}
  if (ok) {
    gpuStatus.textContent = '⚡ WebGPU disponible';
  } else {
    gpuStatus.textContent = 'WebGPU no disponible · se usará CPU';
    gpuToggle.checked = false;
    gpuToggle.disabled = true;
  }
  updateEstimate();
})();

// ---------- Estimación de tiempo ----------
// Factor aproximado: segundos de proceso por segundo de audio.
const RTF = {
  webgpu: { tiny: 0.05, base: 0.08, small: 0.15, turbo: 0.22 },
  wasm:   { tiny: 0.35, base: 0.70, small: 1.60, turbo: 4.50 },
};
function modelKey() {
  const v = modelSel.value;
  if (v.includes('tiny')) return 'tiny';
  if (v.includes('turbo')) return 'turbo';
  if (v.includes('small')) return 'small';
  return 'base';
}
function fmtDur(s) {
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m} min ${sec} s`;
}
function updateEstimate() {
  if (!audioDuration) { estimateEl.textContent = ''; return; }
  const dev = gpuToggle.checked ? 'webgpu' : 'wasm';
  const f = RTF[dev][modelKey()];
  const mid = audioDuration * f;
  estimateEl.textContent =
    `⏱️ Tiempo estimado: ${fmtDur(mid * 0.6)} – ${fmtDur(mid * 1.6)} ` +
    `(${dev.toUpperCase()}, modelo ${modelKey()}). La 1ª vez suma la descarga del modelo.`;
}

// ---------- Cronómetro ----------
function startTimer() {
  startTime = performance.now();
  timerId = setInterval(() => {
    const s = (performance.now() - startTime) / 1000;
    metaEl.textContent = `${usedDevice ? 'Motor: ' + usedDevice.toUpperCase() + ' · ' : ''}tiempo: ${s.toFixed(1)} s`;
  }, 200);
}
function stopTimer() {
  if (timerId) { clearInterval(timerId); timerId = null; }
}

// ---------- Worker (recreable para poder cancelar) ----------
let worker;
function onWorkerMessage(e) {
  const { type, data } = e.data;
  if (type === 'progress') {
    if (data.status === 'progress' && data.total) {
      const pct = Math.round((data.loaded / data.total) * 100);
      setProgress(pct);
      setStatus(`Descargando modelo: ${data.file ?? ''} ${pct}%`);
    } else if (data.status === 'ready') {
      setStatus('Modelo listo.');
    }
  } else if (type === 'device') {
    usedDevice = data;
  } else if (type === 'info') {
    setStatus(data);
  } else if (type === 'status') {
    if (data === 'loading-model') setStatus('Cargando modelo…');
    if (data === 'transcribing') { setProgress(100); setStatus('Transcribiendo audio… ⏳'); }
  } else if (type === 'complete') {
    lastResult = data;
    stopTimer();
    renderResult();
    const secs = ((performance.now() - startTime) / 1000).toFixed(1);
    setStatus(`✅ Listo en ${secs} s${usedDevice ? ' (' + usedDevice.toUpperCase() + ')' : ''}.`);
    setBusy(false);
  } else if (type === 'error') {
    stopTimer();
    setStatus('Error: ' + data, true);
    setBusy(false);
  }
}
function createWorker() {
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = onWorkerMessage;
}
createWorker();

// ---------- Utilidades de UI ----------
function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.classList.toggle('error', isError);
}
function setProgress(pct) { barFill.style.width = pct + '%'; }
function setBusy(busy) {
  transcribeBtn.disabled = busy || !audioData;
  recBtn.disabled = busy;
  clearBtn.disabled = busy;
  modelSel.disabled = langSel.disabled = taskSel.disabled = busy;
  cancelBtn.classList.toggle('hidden', !busy);
  if (!busy) { setProgress(0); metaEl.textContent = ''; }
}

// ---------- Decodificación a mono 16kHz ----------
async function decodeToMono16k(arrayBuffer) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
  ctx.close();
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
  const src = offline.createBufferSource();
  src.buffer = decoded;            // OfflineAudioContext de 1 canal hace el downmix a mono
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0);
}

async function loadFile(file) {
  if (!file) return;
  setStatus('Procesando audio…');
  try {
    const buf = await file.arrayBuffer();
    audioData = await decodeToMono16k(buf);
    audioDuration = audioData.length / 16000;
    filemeta.textContent = `📄 ${file.name} · ${fmtDur(audioDuration)}`;
    player.src = URL.createObjectURL(file);
    player.classList.remove('hidden');
    transcribeBtn.disabled = false;
    updateEstimate();
    setStatus('Audio listo. Pulsa “Transcribir”.');
  } catch (err) {
    setStatus('No se pudo leer el audio: ' + err.message, true);
    audioData = null;
    audioDuration = 0;
  }
}

// ---------- Eventos de archivo / drag&drop ----------
drop.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => loadFile(e.target.files[0]));
['dragenter', 'dragover'].forEach((ev) =>
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) =>
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => loadFile(e.dataTransfer.files[0]));

// ---------- Grabación con micrófono ----------
recBtn.addEventListener('click', async () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data); };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(recChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      recBtn.textContent = '● Grabar con micrófono';
      recBtn.classList.add('rec');
      await loadFile(new File([blob], 'grabacion.webm', { type: blob.type }));
    };
    mediaRecorder.start();
    recBtn.textContent = '■ Detener grabación';
    recBtn.classList.remove('rec');
    setStatus('Grabando… habla y pulsa “Detener”.');
  } catch (err) {
    setStatus('No se pudo acceder al micrófono: ' + err.message, true);
  }
});

// ---------- Transcribir / Cancelar ----------
transcribeBtn.addEventListener('click', () => {
  if (!audioData) return;
  setBusy(true);
  out.textContent = '';
  resultInfo.textContent = '';
  copyBtn.disabled = txtBtn.disabled = srtBtn.disabled = vttBtn.disabled = true;
  setProgress(5);
  usedDevice = gpuToggle.checked ? 'webgpu' : 'wasm';
  startTimer();
  worker.postMessage({
    type: 'transcribe',
    audio: audioData,
    model: modelSel.value,
    language: langSel.value,
    task: taskSel.value,
    useWebGPU: gpuToggle.checked,
  });
});

cancelBtn.addEventListener('click', () => {
  worker.terminate();   // corta la transcripción en curso
  createWorker();        // worker nuevo y limpio
  stopTimer();
  setBusy(false);
  setStatus('Transcripción cancelada.');
});

clearBtn.addEventListener('click', () => {
  audioData = null;
  audioDuration = 0;
  lastResult = null;
  out.textContent = '';
  resultInfo.textContent = '';
  filemeta.textContent = '';
  estimateEl.textContent = '';
  player.classList.add('hidden');
  player.removeAttribute('src');
  copyBtn.disabled = txtBtn.disabled = srtBtn.disabled = vttBtn.disabled = true;
  transcribeBtn.disabled = true;
  fileInput.value = '';
  setStatus('');
});

// ---------- Resultado ----------
function fmtTime(s, withMs = false) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  const base = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return withMs ? `${base},${String(ms).padStart(3, '0')}` : base;
}

function renderResult() {
  if (!lastResult) return;
  if (tsToggle.checked && lastResult.chunks?.length) {
    out.innerHTML = lastResult.chunks
      .map((c) => `<span class="ts">[${fmtTime(c.timestamp[0])}]</span> ${escapeHtml(c.text.trim())}`)
      .join('\n');
  } else {
    out.textContent = (lastResult.text || '').trim();
  }
  const words = (lastResult.text || '').trim().split(/\s+/).filter(Boolean).length;
  resultInfo.textContent = `📝 ${words} palabras · audio de ${fmtDur(audioDuration)}`;
  copyBtn.disabled = txtBtn.disabled = false;
  srtBtn.disabled = vttBtn.disabled = !(lastResult.chunks?.length);
}
tsToggle.addEventListener('change', renderResult);

function escapeHtml(s) {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

// ---------- Exportar ----------
function download(filename, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

copyBtn.addEventListener('click', async () => {
  await navigator.clipboard.writeText((lastResult?.text || '').trim());
  copyBtn.textContent = '✓ Copiado';
  setTimeout(() => (copyBtn.textContent = '📋 Copiar'), 1500);
});

txtBtn.addEventListener('click', () => download('transcripcion.txt', (lastResult?.text || '').trim()));

function buildCues(sep) {
  return lastResult.chunks.map((c, i) => {
    const start = fmtTime(c.timestamp[0], true).replace(',', sep);
    const end = fmtTime(c.timestamp[1] ?? c.timestamp[0] + 2, true).replace(',', sep);
    return `${i + 1}\n${start} --> ${end}\n${c.text.trim()}\n`;
  }).join('\n');
}

srtBtn.addEventListener('click', () => {
  if (!lastResult?.chunks?.length) return;
  download('subtitulos.srt', buildCues(','));
});

vttBtn.addEventListener('click', () => {
  if (!lastResult?.chunks?.length) return;
  download('subtitulos.vtt', 'WEBVTT\n\n' + buildCues('.'));
});
