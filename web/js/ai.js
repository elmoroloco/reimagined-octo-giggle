/**
 * Cliente IA para Kilo Code Gateway (Modelos Gratuitos con Visión + Respaldo OCR Automático)
 */
(function (global) {
  const STORAGE_KEY = 'tutor_ia_settings_v1';

  const DEFAULT_FREE_MODELS = [
    { id: 'kilo-auto/free', name: '⚡ Kilo Auto-Free (Recomendado • Gratis)', vision: true },
    { id: 'google/gemini-2.0-flash-exp:free', name: '👁️ Gemini 2.0 Flash (Gratis • Visión)', vision: true },
    { id: 'qwen/qwen2.5-vl-72b-instruct:free', name: '👁️ Qwen 2.5 VL 72B (Gratis • Visión)', vision: true },
    { id: 'mistralai/mistral-small-3.1-24b-instruct:free', name: '👁️ Mistral Small 3.1 24B (Gratis • Visión)', vision: true },
    { id: 'meta-llama/llama-3.2-11b-vision-instruct:free', name: '👁️ Llama 3.2 11B Vision (Gratis • Visión)', vision: true },
    { id: 'deepseek/deepseek-chat-v3-0324:free', name: '🧠 DeepSeek V3 (Gratis • Texto + OCR)', vision: false },
    { id: 'meta-llama/llama-3.3-70b-instruct:free', name: '🧠 Llama 3.3 70B (Gratis • Texto + OCR)', vision: false }
  ];

  const SYSTEM_PROMPTS = {
    teach: `Eres TutorIA, un profesor particular experto, cercano y muy didáctico que habla en español claro.
El estudiante te comparte una captura (y/o texto OCR) de su pestaña o pantalla actual.
Tu objetivo NO es solo dar respuestas secas, sino ENSEÑARLE:
1. **📌 Qué hay en la pestaña**: Resume en 2-3 líneas de qué trata el contenido visible.
2. **🔎 Preguntas o ejercicios detectados**: Si hay preguntas, tests, problemas (matemáticas, programación, ciencias, lengua, historia, inglés, etc.):
   - Enuncia brevemente cada pregunta detectada.
   - **Explica el concepto o regla clave** necesaria para entenderla.
   - **Resuélvela paso a paso** numerando cada paso y explicando *por qué* se hace así.
   - Da al final la **Conclusión / Respuesta razonada** y un mini consejo para no fallar en preguntas parecidas.
3. Si NO hay preguntas (por ejemplo, son apuntes, código o un artículo), explícalo de forma sencilla con puntos clave y ejemplos.`,

    hint: `Eres TutorIA en MODO PISTA (sin spoilers).
Analiza la pestaña del estudiante en español:
1. Identifica qué preguntas o ejercicios aparecen.
2. **NO des la respuesta final todavía**.
3. Dale pistas graduales, la fórmula o idea clave que debe usar y el primer paso para que él/ella intente resolverlo por su cuenta. Invítale a escribirte su intento para corregirlo.`,

    summary: `Eres TutorIA en MODO RESUMEN Y EXPLICACIÓN.
Lee la pestaña actual y explica todo su contenido en español sencillo:
- Idea principal
- Conceptos clave explicados con ejemplos fáciles
- Esquema rápido para estudiar y recordar lo importante.`,

    check: `Eres TutorIA en MODO CORRECCIÓN.
Mira la pestaña del estudiante, revisa las respuestas o el procedimiento que tiene escrito/marcado en pantalla:
- Indica qué está bien y felicítale.
- Si hay algún error, señala exactamente en qué paso ocurre y enséñale cómo corregirlo paso a paso.`
  };

  let freeModelsList = [...DEFAULT_FREE_MODELS];
  let conversationHistory = [];
  let tesseractPromise = null;

  function loadSettings() {
    const localCfg = global.LOCAL_TUTOR_CONFIG || {};
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    } catch (_) {}

    return {
      apiKey: saved.apiKey || localCfg.apiKey || '',
      baseUrl: (saved.baseUrl || localCfg.baseUrl || 'https://api.kilo.ai/api/openrouter').replace(/\/+$/, ''),
      fallbackBaseUrl: (localCfg.fallbackBaseUrl || 'https://ai-gateway.kilo.ai/api/v1').replace(/\/+$/, ''),
      model: saved.model || localCfg.model || 'kilo-auto/free',
      forceOcr: Boolean(saved.forceOcr)
    };
  }

  function saveSettings(partial) {
    const current = loadSettings();
    const next = { ...current, ...partial };
    if (next.baseUrl) next.baseUrl = next.baseUrl.replace(/\/+$/, '');
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    return next;
  }

  function getModelMeta(modelId) {
    return (
      freeModelsList.find((m) => m.id === modelId) || {
        id: modelId,
        name: modelId,
        vision: /vision|vl|gemini|claude|gpt-4o|pixtral|mistral-small-3\.1|kilo-auto/i.test(modelId)
      }
    );
  }

  async function smartFetchJson(url, options, useLocalProxyFallback = true) {
    try {
      const res = await fetch(url, options);
      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch (_) {
        data = { raw: text };
      }
      if (!res.ok) {
        const msg = data?.error?.message || data?.message || text || `HTTP ${res.status}`;
        const err = new Error(msg);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    } catch (directErr) {
      // Si corre sobre server.py local y hubo bloqueo CORS/red, probar /api/ai-proxy
      if (useLocalProxyFallback && location.protocol.startsWith('http') && !directErr.status) {
        const proxyRes = await fetch('/api/ai-proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUrl: url,
            method: options.method || 'GET',
            headers: options.headers || {},
            body: options.body ? JSON.parse(options.body) : undefined
          })
        });
        if (proxyRes.ok) {
          return await proxyRes.json();
        }
      }
      throw directErr;
    }
  }

  async function fetchFreeModels() {
    const cfg = loadSettings();
    const headers = {
      'Content-Type': 'application/json'
    };
    if (cfg.apiKey) {
      headers['Authorization'] = `Bearer ${cfg.apiKey}`;
    }

    const endpoints = [`${cfg.baseUrl}/models`, `${cfg.fallbackBaseUrl}/models`];
    for (const ep of endpoints) {
      try {
        const payload = await smartFetchJson(ep, { method: 'GET', headers });
        const rawList = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
        if (!rawList.length) continue;

        const freeOnes = rawList
          .filter((m) => {
            const id = String(m.id || '');
            const promptPrice = m.pricing ? parseFloat(m.pricing.prompt) : NaN;
            const completionPrice = m.pricing ? parseFloat(m.pricing.completion) : NaN;
            const isZeroPrice = promptPrice === 0 && (isNaN(completionPrice) || completionPrice === 0);
            return isZeroPrice || id.endsWith(':free') || id.includes('free');
          })
          .map((m) => {
            const id = String(m.id);
            const modalities =
              m.architecture?.input_modalities ||
              (typeof m.architecture?.modality === 'string' ? [m.architecture.modality] : []);
            const hasVision =
              modalities.some((mod) => String(mod).includes('image')) ||
              /vision|vl|gemini|gpt-4o|claude|pixtral|mistral-small-3\.1|kilo-auto/i.test(id);
            const labelPrefix = hasVision ? '👁️ ' : '🧠 ';
            return {
              id,
              name: `${labelPrefix}${m.name || id}`,
              vision: hasVision
            };
          });

        // Asegurar que kilo-auto/free siempre esté disponible arriba
        const merged = [{ id: 'kilo-auto/free', name: '⚡ Kilo Auto-Free (Recomendado • Gratis)', vision: true }];
        const seen = new Set(['kilo-auto/free']);
        for (const item of [...freeOnes, ...DEFAULT_FREE_MODELS]) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        // Ordenar priorizando modelos con visión
        freeModelsList = [
          merged[0],
          ...merged.slice(1).sort((a, b) => Number(b.vision) - Number(a.vision))
        ];
        return freeModelsList;
      } catch (_) {
        // Intentar siguiente endpoint
      }
    }
    return freeModelsList;
  }

  async function runLocalOcr(imageDataUrl, onProgress) {
    if (!global.Tesseract) {
      if (onProgress) onProgress('Cargando motor OCR local...');
      if (!tesseractPromise) {
        tesseractPromise = new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
          script.onload = () => resolve(global.Tesseract);
          script.onerror = () => reject(new Error('No se pudo cargar Tesseract OCR'));
          document.head.appendChild(script);
        });
      }
      await tesseractPromise;
    }
    if (onProgress) onProgress('Leyendo texto de la pestaña con OCR...');
    const result = await global.Tesseract.recognize(imageDataUrl, 'spa+eng', {
      logger: (m) => {
        if (m.status === 'recognizing text' && onProgress) {
          onProgress(`Leyendo texto con OCR (${Math.round((m.progress || 0) * 100)}%)...`);
        }
      }
    });
    return (result?.data?.text || '').trim();
  }

  async function callChatCompletion(messages, modelOverride) {
    const cfg = loadSettings();
    if (!cfg.apiKey) {
      throw new Error('Falta el Token de Kilo Code. Ábrelo en ⚙️ Configuración o sincronízalo desde tu PC.');
    }
    const chosenModel = modelOverride || cfg.model || 'kilo-auto/free';
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${cfg.apiKey}`,
      'HTTP-Referer': location.origin && location.origin !== 'null' ? location.origin : 'https://tutoria.local',
      'X-Title': 'TutorIA Pantalla'
    };

    const bodyObj = {
      model: chosenModel,
      messages,
      temperature: 0.35,
      max_tokens: 2200
    };

    const urls = [`${cfg.baseUrl}/chat/completions`];
    if (cfg.fallbackBaseUrl && cfg.fallbackBaseUrl !== cfg.baseUrl) {
      urls.push(`${cfg.fallbackBaseUrl}/chat/completions`);
    }

    let lastError = null;
    for (const url of urls) {
      try {
        const data = await smartFetchJson(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyObj)
        });
        const text =
          data?.choices?.[0]?.message?.content ||
          (Array.isArray(data?.choices?.[0]?.message?.content)
            ? data.choices[0].message.content.map((c) => c.text || '').join('\n')
            : '');
        if (!text) {
          throw new Error('La IA devolvió una respuesta vacía.');
        }
        return {
          text,
          modelUsed: data?.model || chosenModel
        };
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error('No se pudo conectar con Kilo Code.');
  }

  async function analyzeScreenImage({ imageDataUrl, mode = 'teach', customPrompt = '', onStatus }) {
    const cfg = loadSettings();
    const modelMeta = getModelMeta(cfg.model);
    const systemText = SYSTEM_PROMPTS[mode] || SYSTEM_PROMPTS.teach;

    let ocrText = '';
    const needsOcrFirst = cfg.forceOcr || !modelMeta.vision;
    if (needsOcrFirst && imageDataUrl) {
      try {
        ocrText = await runLocalOcr(imageDataUrl, onStatus);
      } catch (ocrErr) {
        console.warn('OCR opcional falló:', ocrErr);
      }
    }

    const userPrompt =
      customPrompt ||
      'Analiza el contenido actual de esta pestaña. Explícamelo con claridad y, si ves preguntas o ejercicios, enséñame a resolverlos paso a paso.';

    const buildVisionMessages = (extraOcr) => {
      const textBlock = extraOcr
        ? `${userPrompt}\n\n[Texto detectado por OCR de apoyo]:\n${extraOcr}`
        : userPrompt;
      return [
        { role: 'system', content: systemText },
        {
          role: 'user',
          content: [
            { type: 'text', text: textBlock },
            { type: 'image_url', image_url: { url: imageDataUrl } }
          ]
        }
      ];
    };

    const buildTextOnlyMessages = (extractedText) => [
      { role: 'system', content: systemText },
      {
        role: 'user',
        content: `${userPrompt}\n\n[Contenido leído de la pestaña actual]:\n${extractedText || '(No se detectó texto legible en la imagen)'}`
      }
    ];

    if (onStatus) onStatus(`Consultando a ${cfg.model}...`);

    let response;
    if (modelMeta.vision && imageDataUrl) {
      try {
        response = await callChatCompletion(buildVisionMessages(ocrText));
      } catch (visionErr) {
        // Respaldo automático: si el modelo gratuito elegido en ese instante no soporta imagen, usar OCR + texto
        if (onStatus) onStatus('El modelo actual es solo texto; aplicando OCR automático a la pestaña...');
        if (!ocrText) {
          ocrText = await runLocalOcr(imageDataUrl, onStatus);
        }
        response = await callChatCompletion(buildTextOnlyMessages(ocrText));
      }
    } else {
      response = await callChatCompletion(buildTextOnlyMessages(ocrText));
    }

    // Guardar contexto reciente para preguntas de seguimiento en el chat
    conversationHistory = [
      { role: 'system', content: SYSTEM_PROMPTS.teach },
      {
        role: 'user',
        content: ocrText
          ? `${userPrompt}\n(Contexto OCR de la pestaña: ${ocrText.slice(0, 3000)})`
          : `${userPrompt} (Basado en la captura de la pestaña analizada)`
      },
      { role: 'assistant', content: response.text }
    ];

    return response;
  }

  async function askFollowUp(questionText, lastImageDataUrl) {
    const cfg = loadSettings();
    const modelMeta = getModelMeta(cfg.model);

    if (!conversationHistory.length) {
      conversationHistory = [{ role: 'system', content: SYSTEM_PROMPTS.teach }];
    }

    const messages = [...conversationHistory];
    if (lastImageDataUrl && modelMeta.vision && messages.length <= 3) {
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: questionText },
          { type: 'image_url', image_url: { url: lastImageDataUrl } }
        ]
      });
    } else {
      messages.push({ role: 'user', content: questionText });
    }

    let response;
    try {
      response = await callChatCompletion(messages);
    } catch (_) {
      const plainMessages = [...conversationHistory, { role: 'user', content: questionText }];
      response = await callChatCompletion(plainMessages);
    }

    conversationHistory.push({ role: 'user', content: questionText });
    conversationHistory.push({ role: 'assistant', content: response.text });
    if (conversationHistory.length > 13) {
      conversationHistory = [conversationHistory[0], ...conversationHistory.slice(-10)];
    }
    return response;
  }

  function clearHistory() {
    conversationHistory = [];
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function renderMarkdown(md) {
    if (!md) return '';
    const codeBlocks = [];
    let text = String(md).replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const token = `@@CODEBLOCK_${codeBlocks.length}@@`;
      codeBlocks.push(`<pre><code class="lang-${escapeHtml(lang)}">${escapeHtml(code.trim())}</code></pre>`);
      return token;
    });

    text = escapeHtml(text);
    text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

    const lines = text.split('\n');
    const out = [];
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (inOl) { out.push('</ol>'); inOl = false; }
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        closeLists();
        continue;
      }
      if (/^@@CODEBLOCK_\d+@@$/.test(line)) {
        closeLists();
        out.push(line);
        continue;
      }
      const hMatch = line.match(/^(#{1,4})\s+(.*)$/);
      if (hMatch) {
        closeLists();
        const lvl = Math.min(4, hMatch[1].length + 1);
        out.push(`<h${lvl}>${hMatch[2]}</h${lvl}>`);
        continue;
      }
      if (line.startsWith('&gt; ')) {
        closeLists();
        out.push(`<blockquote>${line.slice(5)}</blockquote>`);
        continue;
      }
      const olMatch = line.match(/^\d+[\.\)]\s+(.*)$/);
      if (olMatch) {
        if (inUl) { out.push('</ul>'); inUl = false; }
        if (!inOl) { out.push('<ol>'); inOl = true; }
        out.push(`<li>${olMatch[1]}</li>`);
        continue;
      }
      const ulMatch = line.match(/^[-*•]\s+(.*)$/);
      if (ulMatch) {
        if (inOl) { out.push('</ol>'); inOl = false; }
        if (!inUl) { out.push('<ul>'); inUl = true; }
        out.push(`<li>${ulMatch[1]}</li>`);
        continue;
      }
      closeLists();
      out.push(`<p>${line}</p>`);
    }
    closeLists();

    let html = out.join('\n');
    codeBlocks.forEach((blockHtml, idx) => {
      html = html.replace(`@@CODEBLOCK_${idx}@@`, blockHtml);
    });
    return html;
  }

  global.TutorAI = {
    DEFAULT_FREE_MODELS,
    loadSettings,
    saveSettings,
    getFreeModels: () => freeModelsList,
    fetchFreeModels,
    analyzeScreenImage,
    askFollowUp,
    clearHistory,
    renderMarkdown
  };
})(window);
