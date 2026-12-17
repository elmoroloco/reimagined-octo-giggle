/**
 * Controlador Principal de TutorIA (Web PC + PWA + APK Android)
 */
(function () {
  const el = (id) => document.getElementById(id);

  // Elementos UI
  const localVideo = el('localVideo');
  const remoteVideo = el('remoteVideo');
  const staticPreview = el('staticPreview');
  const emptyViewport = el('emptyViewport');
  const viewportWrapper = el('viewportWrapper');
  const cropOverlay = el('cropOverlay');
  const cropBox = el('cropBox');

  const btnViewLocal = el('btnViewLocal');
  const btnViewRemote = el('btnViewRemote');
  const remoteLiveTag = el('remoteLiveTag');
  const btnCaptureToggle = el('btnCaptureToggle');
  const btnAnalyzeNow = el('btnAnalyzeNow');
  const selectTutorMode = el('selectTutorMode');
  const chkAutoAnalyze = el('chkAutoAnalyze');

  const chatStream = el('chatStream');
  const chatForm = el('chatForm');
  const chatInput = el('chatInput');
  const activeModelLabel = el('activeModelLabel');
  const snapshotStrip = el('snapshotStrip');
  const lastSnapshotThumb = el('lastSnapshotThumb');
  const snapshotSourceLabel = el('snapshotSourceLabel');
  const snapshotTimeLabel = el('snapshotTimeLabel');

  let activeView = 'local'; // 'local' | 'remote' | 'static'
  let staticSourceOwner = 'local'; // 'local' | 'remote'
  let lastCapturedDataUrl = '';
  let lastTutorExplanation = '';
  let isAnalyzing = false;
  let autoTimer = null;

  // Recorte normalizado {x, y, w, h} respecto al elemento visualizado
  let cropMode = false;
  let currentCrop = null;
  let dragStart = null;

  // Notificación flotante
  function showToast(message) {
    const container = el('toastContainer');
    const div = document.createElement('div');
    div.className = 'toast';
    div.textContent = message;
    container.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      setTimeout(() => div.remove(), 220);
    }, 3600);
  }

  // Navegación por pestañas en móvil / APK
  document.querySelectorAll('.mobile-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.mobile-tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.workspace > .panel').forEach((p) => p.classList.remove('active-mobile'));
      tab.classList.add('active');
      const target = el(tab.dataset.tab);
      if (target) target.classList.add('active-mobile');
      if (tab.dataset.tab === 'tutorPanel') {
        el('tutorUnreadDot').style.display = 'none';
      }
    });
  });

  function switchMobileToTutor() {
    if (window.innerWidth <= 920) {
      el('tutorUnreadDot').style.display = 'inline-block';
      const tutorTab = document.querySelector('.mobile-tab[data-tab="tutorPanel"]');
      if (tutorTab) tutorTab.click();
    }
  }

  // Actualizar qué elemento multimedia se muestra en el visor
  function refreshViewport() {
    localVideo.style.display = 'none';
    remoteVideo.style.display = 'none';
    staticPreview.style.display = 'none';
    emptyViewport.style.display = 'none';

    btnViewLocal.classList.toggle('active', activeView === 'local' || (activeView === 'static' && staticSourceOwner === 'local'));
    btnViewRemote.classList.toggle('active', activeView === 'remote' || (activeView === 'static' && staticSourceOwner === 'remote'));

    if (activeView === 'local') {
      if (ScreenShare.isCapturingLocal()) {
        localVideo.style.display = 'block';
      } else if (staticPreview.src && staticSourceOwner === 'local') {
        staticPreview.style.display = 'block';
      } else {
        emptyViewport.style.display = 'flex';
      }
    } else if (activeView === 'remote') {
      if (ScreenShare.hasRemoteStream()) {
        remoteVideo.style.display = 'block';
      } else if (staticPreview.src && staticSourceOwner === 'remote') {
        staticPreview.style.display = 'block';
      } else {
        emptyViewport.style.display = 'flex';
      }
    } else if (activeView === 'static' && staticPreview.src) {
      staticPreview.style.display = 'block';
    } else {
      emptyViewport.style.display = 'flex';
    }
  }

  function getActiveMediaElement() {
    if (localVideo.style.display === 'block') return localVideo;
    if (remoteVideo.style.display === 'block') return remoteVideo;
    if (staticPreview.style.display === 'block') return staticPreview;
    return null;
  }

  btnViewLocal.addEventListener('click', () => {
    activeView = 'local';
    refreshViewport();
  });

  btnViewRemote.addEventListener('click', () => {
    activeView = 'remote';
    refreshViewport();
  });

  // ===================== CAPTURA LOCAL (SIN ADMIN EN PC / BRIDGE EN APK) =====================
  async function handleStartOrStopCapture() {
    if (ScreenShare.isCapturingLocal()) {
      ScreenShare.stopLocalCapture();
      return;
    }
    try {
      const stream = await ScreenShare.startLocalCapture();
      localVideo.srcObject = stream;
      activeView = 'local';
      btnCaptureToggle.innerHTML = '⏹️ Detener Captura';
      refreshViewport();
      showToast('🎯 Pestaña conectada. Pulsa «✨ Leer con IA y Explicar» cuando quieras.');
    } catch (err) {
      if (err.name !== 'NotAllowedError') {
        showToast(`⚠️ ${err.message || 'No se seleccionó pestaña'}`);
      }
    }
  }

  btnCaptureToggle.addEventListener('click', handleStartOrStopCapture);
  el('btnStartCaptureHero').addEventListener('click', handleStartOrStopCapture);

  ScreenShare.on('onLocalStream', (stream) => {
    localVideo.srcObject = stream;
    btnCaptureToggle.innerHTML = '⏹️ Detener Captura';
    activeView = 'local';
    refreshViewport();
  });

  ScreenShare.on('onLocalStopped', () => {
    localVideo.srcObject = null;
    btnCaptureToggle.innerHTML = '🎯 Elegir Pestaña';
    refreshViewport();
  });

  ScreenShare.on('onRemoteStream', (stream) => {
    remoteVideo.srcObject = stream;
    remoteLiveTag.style.display = 'inline-block';
    activeView = 'remote';
    refreshViewport();
    showToast('📺 Recibiendo pantalla en vivo del otro dispositivo');
  });

  ScreenShare.on('onRemoteFrame', (dataUrl, shouldAnalyze) => {
    staticSourceOwner = 'remote';
    staticPreview.src = dataUrl;
    remoteLiveTag.style.display = 'inline-block';
    if (!ScreenShare.hasRemoteStream()) {
      activeView = 'remote';
      refreshViewport();
    }
    if (shouldAnalyze) {
      runAiAnalysisOnDataUrl(dataUrl, 'Pantalla remota');
    }
  });

  ScreenShare.on('onToast', showToast);

  // ===================== PEGAR (Ctrl+V) O SUBIR IMAGEN =====================
  function loadImageFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      staticSourceOwner = 'local';
      staticPreview.src = reader.result;
      activeView = 'static';
      refreshViewport();
      showToast('🖼️ Captura cargada. Pulsa «✨ Leer con IA y Explicar».');
    };
    reader.readAsDataURL(file);
  }

  el('btnPasteUpload').addEventListener('click', () => el('fileImageInput').click());
  el('fileImageInput').addEventListener('change', (e) => {
    if (e.target.files?.[0]) loadImageFile(e.target.files[0]);
  });

  window.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        loadImageFile(item.getAsFile());
        break;
      }
    }
  });

  // Pantalla completa del visor
  el('btnFullscreenScreen').addEventListener('click', () => {
    if (!document.fullscreenElement) {
      viewportWrapper.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.();
    }
  });

  // ===================== HERRAMIENTA DE RECORTE DE PREGUNTA (✂️ ZONA) =====================
  el('btnToggleCrop').addEventListener('click', () => {
    cropMode = !cropMode;
    if (!cropMode) {
      currentCrop = null;
      cropBox.style.display = 'none';
      cropOverlay.style.display = 'none';
      el('btnToggleCrop').textContent = '✂️ Zona';
    } else {
      cropOverlay.style.display = 'block';
      el('btnToggleCrop').textContent = '✖ Quitar zona';
      showToast('✂️ Arrastra sobre la pantalla para enmarcar solo la pregunta deseada.');
    }
  });

  function getPointerPos(evt) {
    const rect = cropOverlay.getBoundingClientRect();
    const clientX = evt.touches ? evt.touches[0].clientX : evt.clientX;
    const clientY = evt.touches ? evt.touches[0].clientY : evt.clientY;
    return {
      x: Math.max(0, Math.min(rect.width, clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, clientY - rect.top)),
      w: rect.width,
      h: rect.height
    };
  }

  function startCropDrag(evt) {
    dragStart = getPointerPos(evt);
    cropBox.style.display = 'block';
  }

  function moveCropDrag(evt) {
    if (!dragStart) return;
    evt.preventDefault();
    const cur = getPointerPos(evt);
    const left = Math.min(dragStart.x, cur.x);
    const top = Math.min(dragStart.y, cur.y);
    const width = Math.abs(cur.x - dragStart.x);
    const height = Math.abs(cur.y - dragStart.y);

    cropBox.style.left = `${left}px`;
    cropBox.style.top = `${top}px`;
    cropBox.style.width = `${width}px`;
    cropBox.style.height = `${height}px`;

    // Convertir recorte del contenedor al rectángulo real del vídeo/imagen (object-fit: contain)
    const mediaEl = getActiveMediaElement();
    if (mediaEl) {
      const natW = mediaEl.videoWidth || mediaEl.naturalWidth || cur.w;
      const natH = mediaEl.videoHeight || mediaEl.naturalHeight || cur.h;
      const scale = Math.min(cur.w / natW, cur.h / natH);
      const dispW = natW * scale;
      const dispH = natH * scale;
      const offX = (cur.w - dispW) / 2;
      const offY = (cur.h - dispH) / 2;

      const nx = Math.max(0, (left - offX) / dispW);
      const ny = Math.max(0, (top - offY) / dispH);
      const nw = Math.min(1 - nx, width / dispW);
      const nh = Math.min(1 - ny, height / dispH);
      currentCrop = { x: nx, y: ny, w: nw, h: nh };
    }
  }

  function endCropDrag() {
    dragStart = null;
  }

  cropOverlay.addEventListener('mousedown', startCropDrag);
  cropOverlay.addEventListener('mousemove', moveCropDrag);
  window.addEventListener('mouseup', endCropDrag);
  cropOverlay.addEventListener('touchstart', startCropDrag, { passive: false });
  cropOverlay.addEventListener('touchmove', moveCropDrag, { passive: false });
  window.addEventListener('touchend', endCropDrag);

  // ===================== CHAT Y ANÁLISIS DEL TUTOR IA =====================
  function appendMessage(role, contentHtml, metaLabel = '') {
    const bubble = document.createElement('div');
    bubble.className = `msg-bubble ${role === 'user' ? 'msg-user' : 'msg-ai'}`;
    bubble.innerHTML = contentHtml;
    if (metaLabel) {
      const meta = document.createElement('div');
      meta.className = 'msg-meta';
      meta.innerHTML = `<span>${metaLabel}</span>`;
      bubble.appendChild(meta);
    }
    chatStream.appendChild(bubble);
    chatStream.scrollTop = chatStream.scrollHeight;
    return bubble;
  }

  async function runAiAnalysisOnDataUrl(imageDataUrl, sourceName, customPrompt = '') {
    if (isAnalyzing) return;
    isAnalyzing = true;
    btnAnalyzeNow.disabled = true;
    btnAnalyzeNow.textContent = '⏳ Analizando...';

    lastCapturedDataUrl = imageDataUrl;
    lastSnapshotThumb.src = imageDataUrl;
    snapshotSourceLabel.textContent = currentCrop ? `${sourceName} (Zona recortada)` : sourceName;
    snapshotTimeLabel.textContent = new Date().toLocaleTimeString();
    snapshotStrip.style.display = 'flex';

    switchMobileToTutor();

    const mode = selectTutorMode.value;
    const modeNames = {
      teach: '🎓 Analizando pestaña y preparando explicación paso a paso...',
      hint: '💡 Buscando preguntas para darte pistas sin spoilers...',
      summary: '📖 Resumiendo y explicando la pestaña...',
      check: '✅ Revisando respuestas en pantalla...'
    };

    const loadingBubble = appendMessage('ai', `<p>${modeNames[mode] || 'Analizando pantalla...'}</p>`);

    try {
      const result = await TutorAI.analyzeScreenImage({
        imageDataUrl,
        mode,
        customPrompt,
        onStatus: (st) => {
          loadingBubble.innerHTML = `<p>⏳ ${st}</p>`;
        }
      });

      lastTutorExplanation = result.text;
      loadingBubble.innerHTML =
        TutorAI.renderMarkdown(result.text) +
        `<div class="msg-meta"><span>🤖 ${result.modelUsed}</span><span>${new Date().toLocaleTimeString()}</span></div>`;
      chatStream.scrollTop = chatStream.scrollHeight;

      // Si hay otra pantalla conectada (PC <-> APK), sincronizar automáticamente la explicación
      if (ScreenShare.getRoomCode()) {
        ScreenShare.sendPeerPayload({
          type: 'tutor-result',
          markdown: result.text,
          modelUsed: result.modelUsed,
          thumb: imageDataUrl
        });
      }
    } catch (err) {
      loadingBubble.innerHTML = `<p>❌ <strong>Error al consultar IA:</strong> ${err.message}</p>
        <p class="hint-small">Revisa ⚙️ Configuración o cambia a otro modelo gratuito de la lista.</p>`;
    } finally {
      isAnalyzing = false;
      btnAnalyzeNow.disabled = false;
      btnAnalyzeNow.textContent = '✨ Leer con IA y Explicar';
    }
  }

  async function triggerCaptureAndAnalyze(customPrompt = '') {
    const mediaEl = getActiveMediaElement();
    if (!mediaEl) {
      // Si estamos conectados a una sala pero viendo pantalla vacía, pedir captura remota al otro dispositivo
      if (ScreenShare.getRoomCode()) {
        showToast('📡 Solicitando captura de la pestaña al otro dispositivo...');
        ScreenShare.sendPeerPayload({ type: 'request-snapshot', autoAnalyze: true });
        return;
      }
      showToast('🎯 Primero selecciona una pestaña o pega/sube una imagen.');
      return;
    }

    try {
      const dataUrl = ScreenShare.grabFrameFromElement(mediaEl, cropMode ? currentCrop : null);
      const isRemote = mediaEl === remoteVideo || (mediaEl === staticPreview && staticSourceOwner === 'remote');
      const srcLabel = isRemote ? 'Pantalla remota (API Cloud)' : 'Mi pestaña actual';
      await runAiAnalysisOnDataUrl(dataUrl, srcLabel, customPrompt);
    } catch (err) {
      showToast(`⚠️ ${err.message}`);
    }
  }

  btnAnalyzeNow.addEventListener('click', () => triggerCaptureAndAnalyze());

  // Chips rápidos en la tarjeta de bienvenida
  document.querySelectorAll('.chip[data-quick]').forEach((chip) => {
    chip.addEventListener('click', () => {
      triggerCaptureAndAnalyze(chip.dataset.quick);
    });
  });

  // Botón "Ejercicio similar" para practicar
  el('btnReanalyzeHint').addEventListener('click', async () => {
    chatInput.value = 'Invéntame un ejercicio muy parecido al de la captura para practicar yo, y espera mi respuesta antes de resolverlo.';
    chatForm.dispatchEvent(new Event('submit'));
  });

  // Auto-análisis periódico opcional
  chkAutoAnalyze.addEventListener('change', () => {
    if (autoTimer) {
      clearInterval(autoTimer);
      autoTimer = null;
    }
    if (chkAutoAnalyze.checked) {
      showToast('🔄 Auto-análisis activado cada 20 segundos.');
      autoTimer = setInterval(() => {
        if (!isAnalyzing && getActiveMediaElement()) {
          triggerCaptureAndAnalyze();
        }
      }, 20000);
    }
  });

  // Preguntas de seguimiento en el chat
  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = chatInput.value.trim();
    if (!q || isAnalyzing) return;
    chatInput.value = '';

    appendMessage('user', `<p>${q.replace(/</g, '&lt;')}</p>`);
    isAnalyzing = true;
    const loading = appendMessage('ai', '<p>⏳ Pensando explicación...</p>');

    try {
      const res = await TutorAI.askFollowUp(q, lastCapturedDataUrl);
      lastTutorExplanation = res.text;
      loading.innerHTML =
        TutorAI.renderMarkdown(res.text) +
        `<div class="msg-meta"><span>🤖 ${res.modelUsed}</span><span>${new Date().toLocaleTimeString()}</span></div>`;
      chatStream.scrollTop = chatStream.scrollHeight;

      if (ScreenShare.getRoomCode()) {
        ScreenShare.sendPeerPayload({
          type: 'tutor-chat',
          question: q,
          markdown: res.text,
          modelUsed: res.modelUsed
        });
      }
    } catch (err) {
      loading.innerHTML = `<p>❌ Error: ${err.message}</p>`;
    } finally {
      isAnalyzing = false;
    }
  });

  el('btnClearChat').addEventListener('click', () => {
    TutorAI.clearHistory();
    chatStream.innerHTML = '<div class="welcome-card"><h4>✨ Conversación limpia</h4><p>Captura cualquier pestaña o haz una nueva consulta cuando quieras.</p></div>';
  });

  // ===================== SALAS BIDIRECCIONALES (PC <-> APK) =====================
  const shareModal = el('shareModal');
  const settingsModal = el('settingsModal');

  function openModal(m) { m.style.display = 'flex'; }
  function closeModal(m) { m.style.display = 'none'; }

  el('btnOpenShareModal').addEventListener('click', () => openModal(shareModal));
  el('btnJoinRoomHero').addEventListener('click', () => openModal(shareModal));
  el('btnOpenSettings').addEventListener('click', () => {
    populateSettingsForm();
    openModal(settingsModal);
  });

  document.querySelectorAll('.btn-close-modal').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(el(btn.dataset.close)));
  });

  [shareModal, settingsModal].forEach((m) => {
    m.addEventListener('click', (e) => {
      if (e.target === m) closeModal(m);
    });
  });

  // Cambiar transporte API Cloud <-> API WebRTC Cloud
  document.querySelectorAll('.transport-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.transport-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      ScreenShare.setTransportMode(btn.dataset.transport);
      el('myRoomCode').textContent = '--------';
      el('qrContainer').innerHTML = '';
    });
  });

  function isPublicHttpsOrigin() {
    if (location.protocol !== 'https:') return false;
    const host = location.hostname || '';
    return host !== 'localhost' && host !== '127.0.0.1' && host !== 'appassets.androidplatform.net';
  }

  function buildQrContent(code) {
    if (isPublicHttpsOrigin()) {
      const mode = ScreenShare.getTransportMode();
      return `${location.origin}${location.pathname}?room=${encodeURIComponent(code)}&mode=${encodeURIComponent(mode)}`;
    }
    return `TUTORIA:${code}`;
  }

  function extractRoomCode(raw) {
    const val = String(raw || '').trim();
    const urlMatch = val.match(/[?&]room=([A-Za-z0-9]+)/i);
    if (urlMatch) return urlMatch[1].toUpperCase();
    return val.replace(/^TUTORIA:/i, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  }

  el('btnCreateRoom').addEventListener('click', async () => {
    try {
      el('myRoomCode').textContent = '...';
      const code = await ScreenShare.createRoom();
      el('myRoomCode').textContent = code;
      const qrText = buildQrContent(code);
      el('qrContainer').innerHTML = QRMini.renderQRToSVG(qrText, 168);
      el('cloudModeHint').textContent = isPublicHttpsOrigin()
        ? 'Escanea el QR o escribe este código desde cualquier red (4G/5G o Wi-Fi distinto).'
        : 'Funciona en redes distintas vía API Cloud (no requiere la misma Wi-Fi). Escribe este código en la APK o Web del otro dispositivo.';
      el('btnDisconnectRoom').style.display = 'block';
    } catch (err) {
      el('myRoomCode').textContent = 'ERROR';
      showToast(`❌ ${err.message}`);
    }
  });

  el('btnCopyRoomLink').addEventListener('click', () => {
    const code = ScreenShare.getRoomCode();
    if (!code) {
      showToast('Primero pulsa «🔑 Generar Sala + QR»');
      return;
    }
    const textToCopy = isPublicHttpsOrigin() ? buildQrContent(code) : code;
    navigator.clipboard?.writeText(textToCopy).then(() =>
      showToast(isPublicHttpsOrigin() ? '📋 Enlace de sala copiado' : `📋 Código de sala copiado: ${code}`)
    );
  });

  el('btnJoinRoom').addEventListener('click', async () => {
    const code = extractRoomCode(el('inputJoinCode').value);
    el('inputJoinCode').value = code;
    try {
      await ScreenShare.joinRoom(code);
      el('myRoomCode').textContent = code;
      el('btnDisconnectRoom').style.display = 'block';
      closeModal(shareModal);
    } catch (err) {
      showToast(`❌ ${err.message}`);
    }
  });

  el('btnSendMyScreenToPeer').addEventListener('click', async () => {
    if (!ScreenShare.isCapturingLocal()) {
      await handleStartOrStopCapture();
    } else {
      ScreenShare.sendStreamToConnectedPeer();
    }
    closeModal(shareModal);
  });

  el('btnRequestPeerCapture').addEventListener('click', () => {
    if (!ScreenShare.getRoomCode()) {
      showToast('Primero conéctate a una sala con el otro dispositivo.');
      return;
    }
    ScreenShare.sendPeerPayload({ type: 'request-snapshot', autoAnalyze: true });
    showToast('📸 Pidiendo captura al otro dispositivo para analizarla con IA...');
    closeModal(shareModal);
  });

  el('btnSyncApiKeyToPeer').addEventListener('click', () => {
    if (!ScreenShare.getRoomCode()) {
      showToast('Conecta primero el PC y la APK en la misma sala.');
      return;
    }
    const cfg = TutorAI.loadSettings();
    if (!cfg.apiKey) {
      showToast('No tienes una clave configurada todavía en este dispositivo.');
      return;
    }
    const ok = ScreenShare.sendPeerPayload({
      type: 'sync-config',
      settings: cfg
    });
    if (ok) showToast('🔐 Configuración de Kilo Code enviada al otro dispositivo.');
  });

  el('btnSyncTutorToPeer').addEventListener('click', () => {
    if (lastTutorExplanation && ScreenShare.getRoomCode()) {
      ScreenShare.sendPeerPayload({
        type: 'tutor-result',
        markdown: lastTutorExplanation,
        modelUsed: TutorAI.loadSettings().model,
        thumb: lastCapturedDataUrl
      });
      showToast('📲 Explicación enviada a la otra pantalla.');
    }
  });

  el('btnDisconnectRoom').addEventListener('click', () => {
    ScreenShare.disconnectRoom();
    remoteLiveTag.style.display = 'none';
    el('myRoomCode').textContent = '--------';
    el('qrContainer').innerHTML = '';
    el('btnDisconnectRoom').style.display = 'none';
  });

  ScreenShare.on('onConnectionState', (state, label) => {
    const dot = el('connectionDot');
    dot.className = `dot ${state}`;
    el('connectionText').textContent = label;
    el('btnSyncTutorToPeer').style.display = state === 'online' ? 'inline-flex' : 'none';
  });

  // Recibir eventos de datos desde el otro dispositivo (PC <-> APK)
  ScreenShare.on('onPeerMessage', (msg) => {
    if (msg.type === 'request-snapshot') {
      const mediaEl = localVideo.style.display === 'block' || ScreenShare.isCapturingLocal()
        ? localVideo
        : getActiveMediaElement();
      if (mediaEl) {
        try {
          const snap = ScreenShare.grabFrameFromElement(mediaEl, null, 1500);
          ScreenShare.sendPeerPayload({
            type: 'snapshot-frame',
            dataUrl: snap,
            autoAnalyze: Boolean(msg.autoAnalyze)
          });
          showToast('📤 Captura de pestaña enviada al otro dispositivo.');
        } catch (_) {}
      } else {
        showToast('⚠️ El otro dispositivo pidió una captura, pero aún no has elegido pestaña.');
      }
    } else if (msg.type === 'tutor-result' && msg.markdown) {
      if (msg.thumb) {
        lastCapturedDataUrl = msg.thumb;
        lastSnapshotThumb.src = msg.thumb;
        snapshotSourceLabel.textContent = 'Sincronizado de sala';
        snapshotTimeLabel.textContent = new Date().toLocaleTimeString();
        snapshotStrip.style.display = 'flex';
      }
      appendMessage(
        'ai',
        TutorAI.renderMarkdown(msg.markdown),
        `📲 Sincronizado • 🤖 ${msg.modelUsed || 'Kilo Free'}`
      );
      if (window.innerWidth <= 920) {
        el('tutorUnreadDot').style.display = 'inline-block';
      }
      showToast('🧠 Nueva explicación del Tutor IA recibida.');
    } else if (msg.type === 'tutor-chat' && msg.markdown) {
      if (msg.question) {
        appendMessage('user', `<p>📲 ${msg.question.replace(/</g, '&lt;')}</p>`);
      }
      appendMessage(
        'ai',
        TutorAI.renderMarkdown(msg.markdown),
        `📲 Sincronizado • 🤖 ${msg.modelUsed || 'Kilo Free'}`
      );
    } else if (msg.type === 'sync-config' && msg.settings) {
      TutorAI.saveSettings(msg.settings);
      updateModelBadge();
      showToast('🔐 Clave y modelo gratuito de Kilo Code recibidos y guardados.');
    }
  });

  // ===================== CONFIGURACIÓN DE KILO CODE =====================
  function updateModelBadge() {
    const cfg = TutorAI.loadSettings();
    activeModelLabel.textContent = `Modelo: ${cfg.model}`;
  }

  function renderModelOptions(models, selectedId) {
    const sel = el('selectFreeModel');
    sel.innerHTML = '';
    const exists = models.some((m) => m.id === selectedId);
    const list = exists ? models : [{ id: selectedId, name: selectedId, vision: true }, ...models];
    for (const m of list) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.name;
      if (m.id === selectedId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  function populateSettingsForm() {
    const cfg = TutorAI.loadSettings();
    el('inputApiKey').value = cfg.apiKey;
    el('inputBaseUrl').value = cfg.baseUrl;
    el('chkForceOcr').checked = cfg.forceOcr;
    renderModelOptions(TutorAI.getFreeModels(), cfg.model);
    el('settingsStatus').textContent = '';
  }

  el('btnToggleShowKey').addEventListener('click', () => {
    const inp = el('inputApiKey');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  el('btnRefreshModels').addEventListener('click', async () => {
    el('settingsStatus').textContent = '🔄 Consultando catálogo gratuito de Kilo Code...';
    TutorAI.saveSettings({
      apiKey: el('inputApiKey').value.trim(),
      baseUrl: el('inputBaseUrl').value.trim()
    });
    const list = await TutorAI.fetchFreeModels();
    renderModelOptions(list, TutorAI.loadSettings().model);
    el('settingsStatus').textContent = `✅ ${list.length} modelos gratuitos disponibles cargados.`;
  });

  el('btnSaveSettings').addEventListener('click', () => {
    TutorAI.saveSettings({
      apiKey: el('inputApiKey').value.trim(),
      baseUrl: el('inputBaseUrl').value.trim(),
      model: el('selectFreeModel').value,
      forceOcr: el('chkForceOcr').checked
    });
    updateModelBadge();
    closeModal(settingsModal);
    showToast('💾 Configuración de Kilo Code guardada.');
  });

  el('btnTestAiConnection').addEventListener('click', async () => {
    el('settingsStatus').textContent = '🧪 Probando conexión con Kilo Code...';
    TutorAI.saveSettings({
      apiKey: el('inputApiKey').value.trim(),
      baseUrl: el('inputBaseUrl').value.trim(),
      model: el('selectFreeModel').value,
      forceOcr: el('chkForceOcr').checked
    });
    updateModelBadge();
    try {
      const res = await TutorAI.askFollowUp('Responde en una sola frase corta en español: ¿estás listo para explicar pestañas?');
      el('settingsStatus').textContent = `✅ Conectado (${res.modelUsed}): ${res.text.slice(0, 90)}`;
    } catch (err) {
      el('settingsStatus').textContent = `❌ Error: ${err.message}`;
    }
  });

  // ===================== INICIO, AUTO-JOIN QR Y PWA =====================
  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    el('btnInstallPwa').style.display = 'inline-flex';
  });

  el('btnInstallPwa').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    el('btnInstallPwa').style.display = 'none';
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Detectar si corre dentro de la APK nativa o en PC Web
  if (ScreenShare.hasNativeAndroidBridge()) {
    el('deviceRoleSubtitle').textContent = 'APK Android Nativa • Captura y Segunda Pantalla IA';
  }

  // Mensaje informativo de conexión Cloud API (sin requerir misma red Wi-Fi)
  el('cloudModeHint').textContent = 'Conexión directa por Internet vía API Cloud cifrada (sin compartir Wi-Fi).';

  // Inicializar modelo y catálogo gratuito en segundo plano
  updateModelBadge();
  TutorAI.fetchFreeModels().then(() => updateModelBadge()).catch(() => {});

  // Si se abrió con enlace público (?room=XXXXXXXX&mode=cloud|webrtc), unirse automáticamente
  const params = new URLSearchParams(location.search);
  const autoRoom = params.get('room');
  const autoMode = params.get('mode');
  if (autoMode === 'cloud' || autoMode === 'webrtc') {
    ScreenShare.setTransportMode(autoMode);
    document.querySelectorAll('.transport-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.transport === autoMode);
    });
  }
  if (autoRoom) {
    setTimeout(() => {
      const cleanRoom = extractRoomCode(autoRoom);
      ScreenShare.joinRoom(cleanRoom)
        .then(() => showToast(`📡 Conectado automáticamente a la sala ${cleanRoom}`))
        .catch((err) => showToast(`⚠️ ${err.message}`));
    }, 900);
  }
})();
