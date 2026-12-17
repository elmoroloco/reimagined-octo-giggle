package com.tutoria.pantalla

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.util.Base64
import java.io.ByteArrayOutputStream

class ScreenCaptureService : Service() {

    companion object {
        const val ACTION_START = "com.tutoria.pantalla.START_CAPTURE"
        const val ACTION_SET_ROOM = "com.tutoria.pantalla.SET_ROOM"
        const val ACTION_STOP = "com.tutoria.pantalla.STOP_CAPTURE"
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_RESULT_DATA = "result_data"
        const val EXTRA_ROOM_CODE = "room_code"
        const val EXTRA_SENDER_ID = "sender_id"
        private const val CHANNEL_ID = "tutoria_capture_channel"
        private const val NOTIF_ID = 1001

        @Volatile
        var isRunning: Boolean = false

        @Volatile
        var onFrameCallback: ((String) -> Unit)? = null

        @Volatile
        var onStoppedCallback: (() -> Unit)? = null
    }

    private val cloudStreamer = CloudMqttStreamer()
    private var currentRoomCode: String = ""
    private var currentSenderId: String = ""
    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var workerThread: HandlerThread? = null
    private var workerHandler: Handler? = null
    private var lastFrameTimeMs = 0L
    private var lastCloudSentMs = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
                currentRoomCode = intent.getStringExtra(EXTRA_ROOM_CODE).orEmpty().trim().uppercase()
                currentSenderId = intent.getStringExtra(EXTRA_SENDER_ID).orEmpty().trim()
                startForegroundWithNotification()
                val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
                val resultData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(EXTRA_RESULT_DATA)
                }
                if (resultData != null) {
                    isRunning = true
                    if (currentRoomCode.length >= 4) {
                        cloudStreamer.start(currentRoomCode, currentSenderId)
                    }
                    setupProjection(resultCode, resultData)
                } else {
                    stopProjection()
                    stopSelf()
                }
            }
            ACTION_SET_ROOM -> {
                val newCode = intent.getStringExtra(EXTRA_ROOM_CODE).orEmpty().trim().uppercase()
                val newSender = intent.getStringExtra(EXTRA_SENDER_ID).orEmpty().trim()
                currentRoomCode = newCode
                if (newSender.isNotBlank()) currentSenderId = newSender
                if (isRunning) {
                    if (newCode.length >= 4) {
                        cloudStreamer.start(newCode, currentSenderId)
                    } else {
                        cloudStreamer.stop()
                    }
                    updateNotification()
                }
            }
            ACTION_STOP -> {
                stopProjection()
                onStoppedCallback?.invoke()
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    private fun buildNotification(): Notification {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "TutorIA Compartir Pantalla",
                NotificationManager.IMPORTANCE_LOW
            )
            nm.createNotificationChannel(channel)
        }

        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, ScreenCaptureService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val statusText = if (currentRoomCode.length >= 4) {
            "Sala $currentRoomCode • Compartiendo en segundo plano"
        } else {
            "Capturando pantalla • Conéctate a una sala para transmitir"
        }

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        val stopAction = Notification.Action.Builder(
            android.R.drawable.ic_media_pause,
            "Detener",
            stopPending
        ).build()

        return builder
            .setContentTitle("TutorIA Compartiendo Pantalla")
            .setContentText(statusText)
            .setSmallIcon(android.R.drawable.ic_menu_share)
            .setContentIntent(openPending)
            .setOngoing(true)
            .addAction(stopAction)
            .build()
    }

    private fun startForegroundWithNotification() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIF_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            )
        } else {
            startForeground(NOTIF_ID, notification)
        }
    }

    private fun updateNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotification())
    }

    private fun setupProjection(resultCode: Int, data: Intent) {
        releaseProjectionOnly()
        val metrics = resources.displayMetrics
        val minDim = minOf(metrics.widthPixels, metrics.heightPixels).toFloat()
        val scale = minOf(1.0f, 720f / maxOf(1f, minDim))
        val width = maxOf(2, ((metrics.widthPixels * scale).toInt() / 2) * 2)
        val height = maxOf(2, ((metrics.heightPixels * scale).toInt() / 2) * 2)
        val density = metrics.densityDpi

        workerThread = HandlerThread("ScreenCaptureWorker").apply { start() }
        workerHandler = Handler(workerThread!!.looper)

        val mpManager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        mediaProjection = mpManager.getMediaProjection(resultCode, data)

        mediaProjection?.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                stopProjection()
                onStoppedCallback?.invoke()
                stopSelf()
            }
        }, workerHandler)

        imageReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        imageReader?.setOnImageAvailableListener({ reader ->
            val img = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
            val now = System.currentTimeMillis()
            if (now - lastFrameTimeMs < 200) {
                img.close()
                return@setOnImageAvailableListener
            }
            lastFrameTimeMs = now

            try {
                val plane = img.planes[0]
                val buffer = plane.buffer
                val pixelStride = plane.pixelStride
                val rowStride = plane.rowStride
                val rowPadding = rowStride - pixelStride * width

                val paddedWidth = width + rowPadding / pixelStride
                val fullBmp = Bitmap.createBitmap(paddedWidth, height, Bitmap.Config.ARGB_8888)
                fullBmp.copyPixelsFromBuffer(buffer)

                val cropped = if (paddedWidth != width) {
                    Bitmap.createBitmap(fullBmp, 0, 0, width, height)
                } else {
                    fullBmp
                }

                val out = ByteArrayOutputStream()
                cropped.compress(Bitmap.CompressFormat.JPEG, 68, out)
                if (cropped !== fullBmp) cropped.recycle()
                fullBmp.recycle()

                val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)

                // 1. Envío nativo continuo en segundo plano por API Cloud cifrada (estilo Bytello Share)
                if (currentRoomCode.length >= 4 && now - lastCloudSentMs >= 420) {
                    lastCloudSentMs = now
                    cloudStreamer.sendLiveFrame(b64)
                }

                // 2. Vista previa local cuando la app está abierta en primer plano
                onFrameCallback?.invoke(b64)
            } catch (_: Exception) {
            } finally {
                img.close()
            }
        }, workerHandler)

        virtualDisplay = mediaProjection?.createVirtualDisplay(
            "TutorIAVirtualDisplay",
            width,
            height,
            density,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            imageReader?.surface,
            null,
            workerHandler
        )
    }

    private fun releaseProjectionOnly() {
        try { virtualDisplay?.release() } catch (_: Exception) {}
        virtualDisplay = null
        try { imageReader?.close() } catch (_: Exception) {}
        imageReader = null
        try { mediaProjection?.stop() } catch (_: Exception) {}
        mediaProjection = null
        workerThread?.quitSafely()
        workerThread = null
        workerHandler = null
    }

    private fun stopProjection() {
        isRunning = false
        cloudStreamer.stop()
        releaseProjectionOnly()
    }

    override fun onDestroy() {
        stopProjection()
        super.onDestroy()
    }
}
