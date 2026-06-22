# 🎙️ Transcriptor de audio — gratis, ilimitado y privado

Convierte audio a texto **dentro del navegador** usando el modelo **Whisper** de OpenAI
(vía [transformers.js](https://github.com/huggingface/transformers.js)). Sin servidores,
sin claves de API, sin costos y sin límites de uso. El audio **nunca sale de tu equipo**.

## ✅ Qué hace
- Sube un archivo (mp3, wav, m4a, ogg, webm, flac…) **o** graba con el micrófono.
- Transcribe en español y otros idiomas, o traduce a inglés.
- **Aceleración por WebGPU** (cae a CPU automáticamente si no está disponible).
- Marcas de tiempo opcionales, **conteo de palabras** y **tiempo estimado**.
- **Cancelar** una transcripción en curso y **limpiar** para empezar de cero.
- Recuerda tus preferencias (modelo, idioma, tarea, WebGPU).
- Exporta a **.txt**, **.srt** y **.vtt** (subtítulos).

## ⚠️ Expectativas honestas
- **Gratis e ilimitado: sí.** Todo corre en local, no hay cuotas.
- **100% exacto: no existe** en ningún transcriptor. Whisper es muy bueno, pero puede
  fallar con ruido, acentos fuertes, jerga o varias personas hablando a la vez.
  Para mejor precisión usa el modelo **Small** (es más lento).

## ▶️ Cómo ejecutarlo
Necesita servirse por HTTP (los *módulos* y *web workers* no funcionan abriendo el
archivo directamente con `file://`). En la carpeta del proyecto:

```bash
python3 -m http.server 8000
```

Luego abre <http://localhost:8000> en **Chrome o Edge** (recomendado).

> La primera vez se descarga el modelo (~30–250 MB según el tamaño elegido) y queda
> en caché; después funciona **offline**.

## 🗂️ Archivos
- `index.html` — interfaz y estilos
- `app.js` — micrófono, lectura/decodificación de audio, exportación
- `worker.js` — carga de Whisper y transcripción (en segundo plano)

## ☁️ Subir a Vercel (gratis, para cualquier persona)
Es un sitio **estático**: la transcripción corre en el navegador de cada visitante,
así que **no hay servidor ni costos** y funciona igual para todos. Vercel da **HTTPS**,
que es justo lo que necesitan el micrófono y WebGPU.

**Opción A — con Git (recomendado):**
1. Sube esta carpeta a un repo de GitHub.
2. En [vercel.com](https://vercel.com) → *Add New… → Project* → importa el repo.
3. Framework Preset: **Other**. Sin *build command* ni *output dir* (es estático).
4. *Deploy*. Obtendrás una URL pública tipo `tu-proyecto.vercel.app`.

**Opción B — sin Git (CLI):**
```bash
npm i -g vercel
cd tu-carpeta
vercel        # sigue las preguntas; "build command" vacío
vercel --prod # publica en producción
```

> ⚠️ La primera vez, cada visitante descarga el modelo (~30–250 MB) desde Hugging Face;
> después queda en caché de su navegador. No corre nada en tu cuenta de Vercel.
