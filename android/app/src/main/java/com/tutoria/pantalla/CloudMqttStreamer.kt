package com.tutoria.pantalla

import android.util.Base64
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Cliente nativo ultraligero MQTT 3.1.1 sobre WebSocket seguro (WSS) con cifrado
 * extremo a extremo AES-GCM 256-bit (100% compatible con web/js/share.js).
 * Permite seguir compartiendo pantalla en segundo plano al minimizar la APK, al estilo Bytello Share.
 */
class CloudMqttStreamer {

    companion object {
        private val BROKERS = listOf(
            "wss://broker.emqx.io:8084/mqtt",
            "wss://broker.hivemq.com:8884/mqtt"
        )
    }

    private val client = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private val secureRandom = SecureRandom()

    @Volatile
    private var senderId = "apk_" + UUID.randomUUID().toString().replace("-", "").take(10)

    @Volatile
    private var webSocket: WebSocket? = null

    @Volatile
    private var mqttReady = false

    @Volatile
    private var stopped = true

    @Volatile
    private var roomCode: String = ""

    @Volatile
    private var topic: String = ""

    @Volatile
    private var aesKey: SecretKeySpec? = null

    private var brokerIndex = 0
    private var scheduler: ScheduledExecutorService? = null

    fun start(code: String, customSenderId: String = "") {
        val clean = code.trim().uppercase()
        if (clean.length < 4) return
        if (customSenderId.isNotBlank()) {
            senderId = customSenderId
        }
        if (!stopped && clean == roomCode && mqttReady) return

        stop()
        roomCode = clean
        topic = deriveRoomTopic(clean)
        aesKey = deriveAesKey(clean)
        stopped = false
        brokerIndex = 0

        scheduler = Executors.newSingleThreadScheduledExecutor()
        scheduler?.scheduleAtFixedRate({
            if (!stopped && mqttReady) {
                webSocket?.send(byteArrayOf(0xC0.toByte(), 0x00).toByteString())
            }
        }, 25, 25, TimeUnit.SECONDS)

        connectCurrentBroker()
    }

    fun stop() {
        stopped = true
        if (mqttReady) {
            try {
                sendPayload(JSONObject().put("type", "bye"))
                webSocket?.send(byteArrayOf(0xE0.toByte(), 0x00).toByteString())
            } catch (_: Exception) {}
        }
        mqttReady = false
        try { webSocket?.close(1000, "Stopped") } catch (_: Exception) {}
        webSocket = null
        try { scheduler?.shutdownNow() } catch (_: Exception) {}
        scheduler = null
    }

    fun sendLiveFrame(base64Jpeg: String) {
        if (stopped || !mqttReady) return
        val ws = webSocket ?: return
        // Backpressure: si la red está lenta, saltar fotograma para evitar lag acumulado
        if (ws.queueSize() > 450_000L) return

        val payload = JSONObject()
            .put("type", "live-frame")
            .put("dataUrl", "data:image/jpeg;base64,$base64Jpeg")
        sendPayload(payload)
    }

    private fun sendPayload(payloadObj: JSONObject) {
        val ws = webSocket ?: return
        val currentTopic = topic
        if (currentTopic.isEmpty()) return
        try {
            val envelope = encryptEnvelope(
                JSONObject()
                    .put("sender", senderId)
                    .put("payload", payloadObj)
            )
            val packet = buildPublishPacket(currentTopic, envelope.toByteArray(Charsets.UTF_8))
            ws.send(packet.toByteString())
        } catch (_: Exception) {}
    }

    private fun connectCurrentBroker() {
        if (stopped) return
        val url = BROKERS[brokerIndex % BROKERS.size]
        val request = Request.Builder()
            .url(url)
            .header("Sec-WebSocket-Protocol", "mqtt")
            .build()

        mqttReady = false
        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                val clientId = "tutoria_bg_" + UUID.randomUUID().toString().replace("-", "").take(10)
                ws.send(buildConnectPacket(clientId).toByteString())
            }

            override fun onMessage(ws: WebSocket, bytes: ByteString) {
                if (bytes.size >= 4 && (bytes[0].toInt() and 0xF0) == 0x20) {
                    // CONNACK recibido con código 0 (éxito)
                    if (bytes[3].toInt() == 0) {
                        mqttReady = true
                        sendPayload(JSONObject().put("type", "hello"))
                    }
                }
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                mqttReady = false
                scheduleReconnect()
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                mqttReady = false
                scheduleReconnect()
            }
        })
    }

    private fun scheduleReconnect() {
        if (stopped) return
        brokerIndex = (brokerIndex + 1) % BROKERS.size
        try {
            scheduler?.schedule({
                if (!stopped) connectCurrentBroker()
            }, 3, TimeUnit.SECONDS)
        } catch (_: Exception) {}
    }

    private fun sha256(text: String): ByteArray {
        return MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
    }

    private fun deriveRoomTopic(code: String): String {
        val digest = sha256("tutoria-topic-v2:$code")
        val sb = StringBuilder("tutoria/v2/")
        for (i in 0 until 12) {
            sb.append(String.format("%02x", digest[i].toInt() and 0xFF))
        }
        return sb.toString()
    }

    private fun deriveAesKey(code: String): SecretKeySpec {
        return SecretKeySpec(sha256("tutoria-key-v2:$code"), "AES")
    }

    private fun encryptEnvelope(plainObj: JSONObject): String {
        val key = aesKey ?: throw IllegalStateException("AES key not initialized")
        val iv = ByteArray(12)
        secureRandom.nextBytes(iv)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        val ct = cipher.doFinal(plainObj.toString().toByteArray(Charsets.UTF_8))
        return JSONObject()
            .put("v", 2)
            .put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
            .put("ct", Base64.encodeToString(ct, Base64.NO_WRAP))
            .toString()
    }

    private fun writeMqttString(out: ByteArrayOutputStream, text: String) {
        val bytes = text.toByteArray(Charsets.UTF_8)
        out.write((bytes.size shr 8) and 0xFF)
        out.write(bytes.size and 0xFF)
        out.write(bytes)
    }

    private fun encodeRemainingLength(out: ByteArrayOutputStream, length: Int) {
        var x = length
        do {
            var encodedByte = x % 128
            x /= 128
            if (x > 0) encodedByte = encodedByte or 0x80
            out.write(encodedByte)
        } while (x > 0)
    }

    private fun buildConnectPacket(clientId: String): ByteArray {
        val body = ByteArrayOutputStream()
        writeMqttString(body, "MQTT")
        body.write(0x04) // MQTT 3.1.1
        body.write(0x02) // Clean Session
        body.write(0x00)
        body.write(0x3C) // Keep Alive = 60s
        writeMqttString(body, clientId)

        val bodyBytes = body.toByteArray()
        val packet = ByteArrayOutputStream()
        packet.write(0x10) // CONNECT
        encodeRemainingLength(packet, bodyBytes.size)
        packet.write(bodyBytes)
        return packet.toByteArray()
    }

    private fun buildPublishPacket(topicName: String, payloadBytes: ByteArray): ByteArray {
        val body = ByteArrayOutputStream()
        writeMqttString(body, topicName)
        body.write(payloadBytes)

        val bodyBytes = body.toByteArray()
        val packet = ByteArrayOutputStream()
        packet.write(0x30) // PUBLISH QoS 0
        encodeRemainingLength(packet, bodyBytes.size)
        packet.write(bodyBytes)
        return packet.toByteArray()
    }
}
