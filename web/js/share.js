/**
 * Módulo de Captura de Pestaña/Pantalla (Sin Admin en PC + Bridge Nativo en APK)
 * y Compartición Bidireccional por Internet mediante APIs Cloud (NO requiere misma red Wi-Fi):
 *  - Modo 'cloud' (Recomendado): API WebSocket Cloud cifrada extremo a extremo (AES-GCM 256-bit)
 *    sobre WSS (broker.emqx.io con respaldo broker.hivemq.com). Funciona entre 4G/5G y cualquier Wi-Fi.
 *  - Modo 'webrtc': API PeerJS Cloud + servidores STUN globales para vídeo fluido directo por Internet.
 */
(function (global) {
  const PEER_PREFIX = 'tutoria-v2-';
  const CLOUD_BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt'
  ];
  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:global.stun.twilio.com:3478' }
  ];

  let localStream = null;
  let remoteStream = null;
  let nativeCanvas = null;
  let nativeCtx = null;
  let isAndroidNativeCapturing = false;

  // Estado de conexión Cloud / WebRTC
  let transportMode = 'cloud'; // 'cloud' | 'webrtc'
  let roomCode = '';
  let peer = null;
  let dataConn = null;
  let activeMediaCall = null;

  // Estado API Cloud Relay (MQTT sobre WSS + E2EE)
  let mqttClient = null;
  let cloudTopic = '';
  let cloudPushTimer = null;
  let cloudPeerConnected = false;
  let clientId = 'dev_' + Math.random().toString(36).slice(2, 10);

  const callbacks = {
    onLocalStream: null,
    onLocalStopped: null,
    onRemoteStream: null,
    onRemoteFrame: null,
    onConnectionState: null,
    onPeerMessage: null,
    onToast: null
  };

  function toast(msg) {
    if (callbacks.onToast) callbacks.onToast(msg);
  }

  function setConnState(state, label) {
    if (callbacks.onConnectionState) callbacks.onConnectionState(state, label, roomCode);
  }

  function randomCode(len = 8) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < len; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  function hasNativeAndroidBridge() {
    return typeof global.AndroidBridge !== 'undefined' && typeof global.AndroidBridge.startScreenCapture === 'function';
  }

  // ===================== CIFRADO EXTREMO A EXTREMO (AES-GCM 256-BIT) =====================
  function hasWebCrypto() {
    return Boolean(global.crypto && global.crypto.subtle);
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function sha256Bytes(text) {
    const data = new TextEncoder().encode(text);
    const digest = await global.crypto.subtle.digest('SHA-256', data);
    return new Uint8Array(digest);
  }

  async function deriveRoomTopic(code) {
    if (!hasWebCrypto()) {
      // Hash determinista simple si no hay WebCrypto (contexto HTTP no-localhost)
      let h = 2166136261;
      const s = 'tutoria-topic-v2:' + code;
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return `tutoria/v2/${(h >>> 0).toString(16)}_${code.toLowerCase()}`;
    }
    const digest = await sha256Bytes('tutoria-topic-v2:' + code);
    let hex = '';
    for (let i = 0; i < 12; i++) hex += digest[i].toString(16).padStart(2, '0');
    return `tutoria/v2/${hex}`;
  }

  async function deriveAesKey(code) {
    const rawKey = await sha256Bytes('tutoria-key-v2:' + code);
    return global.crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }

  async function encryptEnvelope(obj, code) {
    if (!hasWebCrypto()) {
      return JSON.stringify({ v: 1, plain: obj });
    }
    const key = await deriveAesKey(code);
    const iv = global.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(JSON.stringify(obj));
    const ctBuf = await global.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
    return JSON.stringify({
      v: 2,
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(ctBuf))
    });
  }

  async function decryptEnvelope(rawStr, code) {
    const env = JSON.parse(rawStr);
    if (env.v === 1 && env.plain) {
      return env.plain;
    }
    if (env.v === 2 && env.iv && env.ct && hasWebCrypto()) {
      const key = await deriveAesKey(code);
      const iv = base64ToBytes(env.iv);
      const ct = base64ToBytes(env.ct);
      const ptBuf = await global.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return JSON.parse(new TextDecoder().decode(ptBuf));
    }
    return null;
  }

  // ===================== CAPTURA LOCAL (PC SIN ADMIN / APK NATIVA) =====================
  global.__onAndroidNativeFrame = function (base64Jpeg) {
    if (!nativeCanvas) {
      nativeCanvas = document.createElement('canvas');
      nativeCanvas.width = 1280;
      nativeCanvas.height = 720;
      nativeCtx = nativeCanvas.getContext('2d');
    }
    const img = new Image();
    img.onload = () => {
      if (nativeCanvas.width !== img.width || nativeCanvas.height !== img.height) {
        nativeCanvas.width = img.width;
        nativeCanvas.height = img.height;
      }
      nativeCtx.drawImage(img, 0, 0);
    };
    img.src = 'data:image/jpeg;base64,' + base64Jpeg;
  };

  global.__onAndroidCaptureStopped = function () {
    isAndroidNativeCapturing = false;
    stopLocalCapture(true);
  };

  function syncNativeRoomCode(code) {
    if (hasNativeAndroidBridge() && typeof global.AndroidBridge.setRoomCode === 'function') {
      try {
        global.AndroidBridge.setRoomCode(code || '', clientId);
      } catch (_) {}
    }
  }

  async function startLocalCapture() {
    // 1. Dentro de la APK nativa de Android: usar MediaProjection nativo (sigue en segundo plano al minimizar)
    if (hasNativeAndroidBridge()) {
      if (!nativeCanvas) {
        nativeCanvas = document.createElement('canvas');
        nativeCanvas.width = 720;
        nativeCanvas.height = 1280;
        nativeCtx = nativeCanvas.getContext('2d');
        nativeCtx.fillStyle = '#090d1a';
        nativeCtx.fillRect(0, 0, nativeCanvas.width, nativeCanvas.height);
      }
      isAndroidNativeCapturing = true;
      if (typeof global.AndroidBridge.startScreenCaptureWithRoom === 'function') {
        global.AndroidBridge.startScreenCaptureWithRoom(roomCode || '', clientId);
      } else {
        global.AndroidBridge.startScreenCapture();
      }
      localStream = nativeCanvas.captureStream(12);
      if (callbacks.onLocalStream) callbacks.onLocalStream(localStream);
      sendStreamToConnectedPeer();
      return localStream;
    }

    // 2. Navegador Web en PC (sin permisos de admin: API estándar getDisplayMedia)
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      throw new Error(
        'Este navegador móvil no soporta captura directa de pestaña. Usa la APK de Android, conéctate a la pantalla de tu PC o usa 🖼️ Subir/Pegar.'
      );
    }

    if (localStream) {
      stopLocalCapture(false);
    }

    localStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        cursor: 'always',
        frameRate: { ideal: 15, max: 30 }
      },
      audio: false
    });

    const videoTrack = localStream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.addEventListener('ended', () => {
        stopLocalCapture(false);
      });
    }

    if (callbacks.onLocalStream) callbacks.onLocalStream(localStream);
    sendStreamToConnectedPeer();
    return localStream;
  }

  function stopLocalCapture(fromNative = false) {
    stopCloudFramePush();
    if (hasNativeAndroidBridge() && isAndroidNativeCapturing && !fromNative) {
      try {
        global.AndroidBridge.stopScreenCapture();
      } catch (_) {}
      isAndroidNativeCapturing = false;
    }
    if (localStream) {
      localStream.getTracks().forEach((t) => t.stop());
      localStream = null;
    }
    if (callbacks.onLocalStopped) callbacks.onLocalStopped();
  }

  /**
   * Captura un fotograma nítido (con recorte opcional normalizedCrop = {x, y, w, h} en 0..1)
   */
  function grabFrameFromElement(mediaEl, normalizedCrop = null, maxDim = 1600, quality = 0.86) {
    let srcW = 0;
    let srcH = 0;
    if (mediaEl.tagName === 'VIDEO') {
      srcW = mediaEl.videoWidth;
      srcH = mediaEl.videoHeight;
    } else if (mediaEl.tagName === 'IMG') {
      srcW = mediaEl.naturalWidth;
      srcH = mediaEl.naturalHeight;
    }
    if (!srcW || !srcH) {
      throw new Error('No hay imagen activa todavía. Selecciona una pestaña o recibe una pantalla primero.');
    }

    let sx = 0, sy = 0, sw = srcW, sh = srcH;
    if (normalizedCrop && normalizedCrop.w > 0.03 && normalizedCrop.h > 0.03) {
      sx = Math.max(0, Math.round(normalizedCrop.x * srcW));
      sy = Math.max(0, Math.round(normalizedCrop.y * srcH));
      sw = Math.min(srcW - sx, Math.round(normalizedCrop.w * srcW));
      sh = Math.min(srcH - sy, Math.round(normalizedCrop.h * srcH));
    }

    let outW = sw;
    let outH = sh;
    if (Math.max(outW, outH) > maxDim) {
      const scale = maxDim / Math.max(outW, outH);
      outW = Math.round(outW * scale);
      outH = Math.round(outH * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(mediaEl, sx, sy, sw, sh, 0, 0, outW, outH);
    return canvas.toDataURL('image/jpeg', quality);
  }

  // ===================== TRANSPORTE 1: API CLOUD CIFRADA (WSS) =====================
  function stopCloudFramePush() {
    if (cloudPushTimer) {
      clearInterval(cloudPushTimer);
      cloudPushTimer = null;
    }
  }

  async function publishCloudMessage(payloadObj) {
    if (!mqttClient || !mqttClient.connected || !cloudTopic || !roomCode) return false;
    try {
      const envelopeStr = await encryptEnvelope({ sender: clientId, payload: payloadObj }, roomCode);
      if (envelopeStr.length > 480000) {
        return false; // Proteger límite de tamaño de broker
      }
      mqttClient.publish(cloudTopic, envelopeStr, { qos: 0 });
      return true;
    } catch (err) {
      console.warn('Error publicando en API Cloud:', err);
      return false;
    }
  }

  function startCloudFramePush() {
    stopCloudFramePush();
    // Si la APK nativa está transmitiendo desde ScreenCaptureService en segundo plano, no duplicar tráfico desde JS
    if (isAndroidNativeCapturing) return;
    if (transportMode !== 'cloud' || !mqttClient || !localStream) return;
    cloudPushTimer = setInterval(() => {
      if (transportMode !== 'cloud' || !mqttClient || !mqttClient.connected || !localStream) return;
      const vid = document.getElementById('localVideo');
      if (!vid || !vid.videoWidth) return;
      try {
        const frameUrl = grabFrameFromElement(vid, null, 960, 0.62);
        if (frameUrl.length < 360000) {
          publishCloudMessage({ type: 'live-frame', dataUrl: frameUrl });
        }
      } catch (_) {}
    }, 850);
  }

  function connectBrokerAt(brokerUrl, topic, code) {
    return new Promise((resolve, reject) => {
      if (!global.mqtt) {
        return reject(new Error('La librería MQTT Cloud aún no cargó. Verifica tu conexión a Internet y recarga.'));
      }
      let settled = false;
      const client = global.mqtt.connect(brokerUrl, {
        clientId: 'tutoria_' + clientId + '_' + Math.floor(Math.random() * 9999),
        clean: true,
        connectTimeout: 6000,
        reconnectPeriod: 3500
      });

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { client.end(true); } catch (_) {}
          reject(new Error(`Tiempo agotado conectando con ${brokerUrl}`));
        }
      }, 6500);

      client.on('connect', () => {
        if (settled) return;
        clearTimeout(timer);
        settled = true;
        client.subscribe(topic, { qos: 0 }, (err) => {
          if (err) {
            try { client.end(true); } catch (_) {}
            reject(err);
          } else {
            resolve(client);
          }
        });
      });

      client.on('error', (err) => {
        if (!settled) {
          clearTimeout(timer);
          settled = true;
          try { client.end(true); } catch (_) {}
          reject(err);
        }
      });
    });
  }

  async function connectCloudApi(code) {
    cloudTopic = await deriveRoomTopic(code);
    cloudPeerConnected = false;
    syncNativeRoomCode(code);

    let connectedClient = null;
    let lastErr = null;
    for (const brokerUrl of CLOUD_BROKERS) {
      try {
        connectedClient = await connectBrokerAt(brokerUrl, cloudTopic, code);
        break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (!connectedClient) {
      throw lastErr || new Error('No se pudo conectar a ningún servidor de la API Cloud.');
    }

    mqttClient = connectedClient;
    setConnState('waiting', `API Cloud • Sala ${code} (esperando...)`);

    mqttClient.on('message', async (_topic, rawBuf) => {
      try {
        const msg = await decryptEnvelope(rawBuf.toString(), roomCode);
        if (!msg || msg.sender === clientId || !msg.payload) return;
        const p = msg.payload;

        if (p.type === 'hello' || p.type === 'hello-ack') {
          if (!cloudPeerConnected) {
            cloudPeerConnected = true;
            setConnState('online', `Conectado API Cloud • Sala ${roomCode}`);
            toast(`✅ Dispositivo vinculado por API Cloud (${roomCode})`);
          }
          if (p.type === 'hello') {
            publishCloudMessage({ type: 'hello-ack' });
          }
          if (localStream) {
            startCloudFramePush();
          }
          return;
        }

        if (p.type === 'bye') {
          cloudPeerConnected = false;
          setConnState('waiting', `API Cloud • Sala ${roomCode} (esperando...)`);
          toast('ℹ️ El otro dispositivo salió de la sala.');
          return;
        }

        if (!cloudPeerConnected) {
          cloudPeerConnected = true;
          setConnState('online', `Conectado API Cloud • Sala ${roomCode}`);
        }

        if (p.type === 'live-frame' && p.dataUrl) {
          if (callbacks.onRemoteFrame) callbacks.onRemoteFrame(p.dataUrl, false);
        } else if (p.type === 'snapshot-frame' && p.dataUrl) {
          if (callbacks.onRemoteFrame) callbacks.onRemoteFrame(p.dataUrl, Boolean(p.autoAnalyze));
        } else if (callbacks.onPeerMessage) {
          callbacks.onPeerMessage(p);
        }
      } catch (_) {
        // Ignorar mensajes corruptos o con distinta clave
      }
    });

    // Anunciar presencia en la sala Cloud
    await publishCloudMessage({ type: 'hello' });
    if (localStream) {
      startCloudFramePush();
    }
    return code;
  }

  // ===================== TRANSPORTE 2: API WEBRTC CLOUD (PeerJS + STUN) =====================
  function setupDataConnection(conn) {
    dataConn = conn;
    conn.on('open', () => {
      setConnState('online', `WebRTC Cloud • Sala ${roomCode}`);
      toast(`✅ Dispositivo vinculado por WebRTC Cloud (${roomCode})`);
      if (localStream) {
        sendStreamToConnectedPeer();
      }
    });

    conn.on('data', (payload) => {
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'snapshot-frame' && payload.dataUrl) {
        if (callbacks.onRemoteFrame) callbacks.onRemoteFrame(payload.dataUrl, payload.autoAnalyze);
      } else if (callbacks.onPeerMessage) {
        callbacks.onPeerMessage(payload);
      }
    });

    conn.on('close', () => {
      setConnState('waiting', `WebRTC • Sala ${roomCode} (esperando...)`);
      toast('ℹ️ El otro dispositivo salió de la sala.');
      dataConn = null;
    });
  }

  function setupIncomingCall(call) {
    activeMediaCall = call;
    call.answer(localStream || undefined);
    call.on('stream', (stream) => {
      remoteStream = stream;
      if (callbacks.onRemoteStream) callbacks.onRemoteStream(stream);
    });
  }

  function sendStreamToConnectedPeer() {
    if (transportMode === 'cloud') {
      startCloudFramePush();
      return;
    }
    if (!peer || !localStream) return;
    const targetPeerId = dataConn?.peer;
    if (targetPeerId) {
      const call = peer.call(targetPeerId, localStream);
      if (call) {
        activeMediaCall = call;
        call.on('stream', (stream) => {
          remoteStream = stream;
          if (callbacks.onRemoteStream) callbacks.onRemoteStream(stream);
        });
      }
    }
  }

  function setTransportMode(mode) {
    const normalized = mode === 'webrtc' ? 'webrtc' : 'cloud';
    if (normalized !== transportMode) {
      disconnectRoom();
      transportMode = normalized;
    }
  }

  async function createRoom(forcedCode) {
    disconnectRoom();
    roomCode = (forcedCode || randomCode(8)).toUpperCase();

    if (transportMode === 'cloud') {
      return connectCloudApi(roomCode);
    }

    if (!global.Peer) {
      throw new Error('PeerJS Cloud no está disponible. Usa el modo ☁️ API Cloud Cifrada.');
    }

    return new Promise((resolve, reject) => {
      const peerId = PEER_PREFIX + roomCode;
      peer = new global.Peer(peerId, {
        debug: 1,
        config: { iceServers: ICE_SERVERS }
      });

      peer.on('open', () => {
        setConnState('waiting', `WebRTC • Sala ${roomCode} (esperando...)`);
        resolve(roomCode);
      });

      peer.on('connection', (conn) => {
        setupDataConnection(conn);
      });

      peer.on('call', (call) => {
        setupIncomingCall(call);
      });

      peer.on('error', (err) => {
        if (err.type === 'unavailable-id') {
          peer.destroy();
          createRoom(randomCode(8)).then(resolve).catch(reject);
        } else {
          toast(`⚠️ Aviso WebRTC: ${err.type || err.message}`);
          reject(err);
        }
      });
    });
  }

  async function joinRoom(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean || clean.length < 4) {
      throw new Error('Introduce un código de sala válido (ej. A7K9P2X4).');
    }
    disconnectRoom();
    roomCode = clean;

    if (transportMode === 'cloud') {
      return connectCloudApi(roomCode);
    }

    if (!global.Peer) {
      throw new Error('PeerJS Cloud no está disponible. Cambia al modo ☁️ API Cloud Cifrada.');
    }

    return new Promise((resolve, reject) => {
      peer = new global.Peer(undefined, {
        debug: 1,
        config: { iceServers: ICE_SERVERS }
      });

      peer.on('open', () => {
        setConnState('waiting', `Conectando WebRTC a ${roomCode}...`);
        const hostId = PEER_PREFIX + roomCode;
        const conn = peer.connect(hostId, { reliable: true });
        setupDataConnection(conn);

        if (localStream) {
          const call = peer.call(hostId, localStream);
          if (call) {
            activeMediaCall = call;
            call.on('stream', (stream) => {
              remoteStream = stream;
              if (callbacks.onRemoteStream) callbacks.onRemoteStream(stream);
            });
          }
        }
        resolve(roomCode);
      });

      peer.on('call', (call) => {
        setupIncomingCall(call);
      });

      peer.on('error', (err) => {
        setConnState('offline', 'Error al conectar');
        reject(new Error(`No se pudo conectar a la sala ${roomCode}: ${err.type || err.message}`));
      });
    });
  }

  function sendPeerPayload(payload) {
    if (transportMode === 'cloud' && mqttClient && mqttClient.connected && roomCode) {
      publishCloudMessage(payload);
      return true;
    }
    if (dataConn && dataConn.open) {
      dataConn.send(payload);
      return true;
    }
    return false;
  }

  function disconnectRoom() {
    stopCloudFramePush();
    syncNativeRoomCode('');
    if (mqttClient) {
      try {
        if (mqttClient.connected && roomCode) {
          publishCloudMessage({ type: 'bye' });
        }
        mqttClient.end(true);
      } catch (_) {}
      mqttClient = null;
    }
    cloudTopic = '';
    cloudPeerConnected = false;

    if (activeMediaCall) {
      try { activeMediaCall.close(); } catch (_) {}
      activeMediaCall = null;
    }
    if (dataConn) {
      try { dataConn.close(); } catch (_) {}
      dataConn = null;
    }
    if (peer) {
      try { peer.destroy(); } catch (_) {}
      peer = null;
    }
    roomCode = '';
    remoteStream = null;
    setConnState('offline', 'Sin sala activa');
  }

  global.ScreenShare = {
    on: (name, fn) => { callbacks[name] = fn; },
    hasNativeAndroidBridge,
    startLocalCapture,
    stopLocalCapture,
    isCapturingLocal: () => Boolean(localStream),
    hasRemoteStream: () => Boolean(remoteStream),
    grabFrameFromElement,
    setTransportMode,
    getTransportMode: () => transportMode,
    getRoomCode: () => roomCode,
    createRoom,
    joinRoom,
    sendPeerPayload,
    sendStreamToConnectedPeer,
    disconnectRoom
  };
})(window);
