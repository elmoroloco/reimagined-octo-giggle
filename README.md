# 🖥️🧠 TutorIA — Lector de Pestaña, Tutor Paso a Paso y Pantalla Bidireccional (Web PC + APK Android)

Aplicación completa para **leer tu pestaña actual**, **explicar el contenido y enseñarte a resolver preguntas paso a paso con los modelos gratuitos de Kilo Code**, y **compartir pantalla en ambos sentidos (PC ↔ Móvil/Tablet)** **sin permisos de administrador en el PC**.

---

## ✨ Características principales

1. **Sin permisos de administrador en el PC**:
   - Funciona directamente en cualquier navegador moderno (Chrome, Edge, Firefox, Brave, Chromebook) usando la API estándar del navegador (`getDisplayMedia`), sin instaladores `.exe` ni permisos de admin.
   - También permite pegar capturas con `Ctrl+V` o subir imágenes si un navegador restringe la captura.
   - Herramienta **✂️ Zona** para recortar únicamente la pregunta concreta que quieras aprender a resolver.

2. **IA con Modelos Gratuitos de Kilo Code**:
   - Integrado con el Gateway compatible con OpenAI de Kilo Code (`kilo-auto/free`, modelos gratuitos con **Visión 👁️** y respaldo **OCR automático** en español/inglés con `Tesseract.js` si eliges un modelo gratuito de solo texto).
   - **4 modos pedagógicos**:
     - `🎓 Explicar + Enseñar a resolver`: resume la pestaña, detecta preguntas y explica el procedimiento paso a paso.
     - `💡 Dar solo pistas (sin spoiler)`: te guía para que lo pienses tú primero.
     - `📖 Resumir y explicar conceptos`: ideal para apuntes o PDFs largos.
     - `✅ Corregir mi respuesta en pantalla`: revisa lo que llevas hecho y te explica dónde mejorar.
   - Botón **🔁 Ejercicio similar** y chat interactivo para preguntar dudas sobre cualquier paso.

3. **Compartir Pantalla Bidireccional por API Cloud (PC ↔ APK en redes distintas)**:
   - **No requiere la misma red Wi-Fi**: el PC puede estar en Wi-Fi y la APK en datos 4G/5G o en otra red distinta.
   - **Ambos sentidos**: el PC puede enviar su pestaña a la APK, o la APK puede capturar la pantalla de Android (`MediaProjection` nativo) y enviarla a la Web del PC.
   - **Dos modos 100% por Internet mediante API en la nube**:
     - `☁️ API Cloud Cifrada (Recomendado)`: usa API WebSocket segura (`wss://broker.emqx.io:8084/mqtt` con respaldo `broker.hivemq.com`) y cifrado extremo a extremo **AES-GCM 256-bit** derivado del código de sala de 8 caracteres. Atraviesa cualquier red/4G/firewall.
     - `🌐 API WebRTC Vídeo Fluido`: usa PeerJS Cloud API + servidores STUN globales (Google/Cloudflare/Twilio) para vídeo en directo entre redes distintas.
   - **Sincronización con 1 clic**: envía tanto las explicaciones del Tutor IA como tu clave de Kilo Code del PC a la APK de forma cifrada sin tener que teclearla en el móvil.

---

## 🚀 Cómo iniciar la Web en el PC ahora mismo

Ejecuta en la carpeta del proyecto:

```bash
cd /home/mtouila/tutor-pantalla-ia
python3 server.py
```

Abre en tu navegador:
- En el PC: `http://localhost:8080`
- En tu móvil/tablet (misma Wi-Fi, e instalable al instante como PWA desde el menú del navegador *"Instalar aplicación"*): `http://<TU_IP_LOCAL>:8080`

> Tu clave gratuita de Kilo Code ya está pre-cargada localmente en `web/js/local-config.js` (protegida en `.gitignore` para que no se filtre si subes el proyecto a GitHub).

---

## 📱 Cómo obtener e instalar el archivo `.apk` para Android

### Opción A: Compilación automática gratis con GitHub Actions (sin instalar Android SDK)
1. Sube esta carpeta a un repositorio tuyo en GitHub (`.gitignore` ya evita subir `web/js/local-config.js`).
2. Ve a la pestaña **Actions** en GitHub → verás ejecutarse **"Compilar APK Android (TutorIA Pantalla)"**.
3. Al terminar (~2 min), descarga el artefacto **`TutorIA-Pantalla-APK`** (`TutorIA-Pantalla.apk`) e instálalo en tu móvil o tablet Android.
4. Para pasarle tu API Key de Kilo Code sin escribirla: conecta el PC y la APK con el código de 8 caracteres en **📡 Conectar PC ↔ APK** (funciona incluso con el móvil en 4G y el PC en Wi-Fi) y pulsa **🔐 Pasar mi clave de Kilo Code al APK conectado**.

### Opción B: Uso inmediato como PWA a pantalla completa (0 segundos)
Mientras descargas la APK, abre la URL del servidor en Chrome de Android y pulsa **📲 Instalar App** (o Menú `⋮` → *Añadir a pantalla de inicio / Instalar aplicación*). Se abrirá a pantalla completa igual que una app nativa para recibir la pantalla del PC y ver el Tutor IA.
