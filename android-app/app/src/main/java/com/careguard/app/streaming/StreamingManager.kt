package com.careguard.app.streaming

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.ImageFormat
import android.graphics.PixelFormat
import android.hardware.camera2.*
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.HandlerThread
import android.util.Base64
import android.util.Log
import android.view.Surface
import com.careguard.app.websocket.WebSocketManager
import kotlinx.coroutines.*
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

class StreamingManager(
    private val context: Context,
    private val webSocketManager: WebSocketManager
) {
    companion object {
        private const val TAG = "StreamingManager"
        private const val FRAME_INTERVAL_MS = 50L  // 20 FPS target
        private const val JPEG_QUALITY = 35  // Lower quality = faster transmission
        private const val CAMERA_WIDTH = 480
        private const val CAMERA_HEIGHT = 360
        private const val SCREEN_WIDTH = 480
        private const val SCREEN_HEIGHT = 854  // 16:9 aspect ratio
        private const val MAX_FRAME_SIZE_BYTES = 50_000  // Smaller frames = faster
    }
    
    private var currentSessionId: String? = null
    private var currentStreamType: String? = null
    private var currentCameraFacing: String = "back" // "front" or "back"
    private val isStreaming = AtomicBoolean(false)
    private val lastFrameTime = AtomicLong(0)
    
    private var cameraDevice: CameraDevice? = null
    private var cameraCaptureSession: CameraCaptureSession? = null
    private var cameraImageReader: ImageReader? = null
    private var cameraHandler: Handler? = null
    private var cameraThread: HandlerThread? = null
    
    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var screenImageReader: ImageReader? = null
    private var screenHandler: Handler? = null
    private var screenThread: HandlerThread? = null
    
    private var streamingJob: Job? = null
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    
    fun getCurrentSessionId(): String? = currentSessionId
    
    fun startCameraStream(sessionId: String, cameraFacing: String = "back") {
        // If already streaming, stop first to allow restart
        if (isStreaming.get()) {
            Log.d(TAG, "Already streaming, stopping to restart with new session")
            stopStream()
        }
        
        Log.d(TAG, "Starting camera stream for session: $sessionId, facing: $cameraFacing")
        currentSessionId = sessionId
        currentStreamType = "camera"
        currentCameraFacing = cameraFacing
        isStreaming.set(true)
        
        startCameraCapture()
    }
    
    fun switchCamera(cameraFacing: String) {
        if (!isStreaming.get() || currentStreamType != "camera") {
            Log.w(TAG, "Not streaming camera, cannot switch")
            return
        }
        
        Log.d(TAG, "Switching camera to: $cameraFacing")
        currentCameraFacing = cameraFacing
        
        stopCameraCapture()
        startCameraCapture()
    }
    
    fun startScreenStream(sessionId: String, resultCode: Int, data: Intent) {
        if (isStreaming.get()) {
            Log.w(TAG, "Already streaming, stop first")
            return
        }
        
        Log.d(TAG, "Starting screen stream for session: $sessionId")
        currentSessionId = sessionId
        currentStreamType = "screen"
        isStreaming.set(true)
        
        startScreenCapture(resultCode, data)
    }
    
    fun stopStream() {
        Log.d(TAG, "Stopping stream")
        isStreaming.set(false)
        
        streamingJob?.cancel()
        streamingJob = null
        
        stopCameraCapture()
        stopScreenCapture()
        
        currentSessionId = null
        currentStreamType = null
    }
    
    @SuppressLint("MissingPermission")
    private fun startCameraCapture() {
        try {
            cameraThread = HandlerThread("CameraStreamThread").apply { start() }
            cameraHandler = Handler(cameraThread!!.looper)
            
            cameraImageReader = ImageReader.newInstance(
                CAMERA_WIDTH, 
                CAMERA_HEIGHT, 
                ImageFormat.YUV_420_888, 
                2
            )
            
            cameraImageReader?.setOnImageAvailableListener({ reader ->
                if (!isStreaming.get()) return@setOnImageAvailableListener
                
                val now = System.currentTimeMillis()
                if (now - lastFrameTime.get() < FRAME_INTERVAL_MS) {
                    reader.acquireLatestImage()?.close()
                    return@setOnImageAvailableListener
                }
                
                val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
                try {
                    // yuvToBitmap now sends the frame directly (optimized path)
                    yuvToBitmap(image)
                } catch (e: Exception) {
                    Log.e(TAG, "Error processing camera frame", e)
                } finally {
                    image.close()
                }
            }, cameraHandler)
            
            val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
            val cameraId = if (currentCameraFacing == "front") {
                getFrontCameraId(cameraManager) ?: getBackCameraId(cameraManager)
            } else {
                getBackCameraId(cameraManager) ?: getFrontCameraId(cameraManager)
            }
            
            if (cameraId == null) {
                Log.e(TAG, "No camera available")
                isStreaming.set(false)
                return
            }
            
            cameraManager.openCamera(cameraId, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    Log.d(TAG, "Camera opened successfully: $cameraId")
                    cameraDevice = camera
                    createCameraPreviewSession()
                }
                
                override fun onDisconnected(camera: CameraDevice) {
                    Log.d(TAG, "Camera disconnected: $cameraId")
                    camera.close()
                    cameraDevice = null
                }
                
                override fun onError(camera: CameraDevice, error: Int) {
                    val errorMessage = when (error) {
                        ERROR_CAMERA_IN_USE -> "Camera in use by another app"
                        ERROR_MAX_CAMERAS_IN_USE -> "Max cameras in use"
                        ERROR_CAMERA_DISABLED -> "Camera disabled by policy"
                        ERROR_CAMERA_DEVICE -> "Camera device error"
                        ERROR_CAMERA_SERVICE -> "Camera service error"
                        else -> "Unknown error: $error"
                    }
                    Log.e(TAG, "Camera error: $errorMessage")
                    webSocketManager.sendStreamError(currentSessionId ?: "", errorMessage)
                    camera.close()
                    cameraDevice = null
                    isStreaming.set(false)
                }
            }, cameraHandler)
            
        } catch (e: Exception) {
            Log.e(TAG, "Error starting camera capture", e)
            isStreaming.set(false)
        }
    }
    
    private fun createCameraPreviewSession() {
        try {
            val surface = cameraImageReader?.surface ?: return
            
            val captureRequestBuilder = cameraDevice?.createCaptureRequest(
                CameraDevice.TEMPLATE_PREVIEW
            )?.apply {
                addTarget(surface)
                set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_AUTO)
            } ?: return
            
            cameraDevice?.createCaptureSession(
                listOf(surface),
                object : CameraCaptureSession.StateCallback() {
                    override fun onConfigured(session: CameraCaptureSession) {
                        Log.d(TAG, "Camera session configured")
                        cameraCaptureSession = session
                        
                        try {
                            session.setRepeatingRequest(
                                captureRequestBuilder.build(),
                                null,
                                cameraHandler
                            )
                        } catch (e: CameraAccessException) {
                            Log.e(TAG, "Camera access error", e)
                        }
                    }
                    
                    override fun onConfigureFailed(session: CameraCaptureSession) {
                        Log.e(TAG, "Camera configuration failed")
                        isStreaming.set(false)
                    }
                },
                cameraHandler
            )
        } catch (e: Exception) {
            Log.e(TAG, "Error creating camera session", e)
            isStreaming.set(false)
        }
    }
    
    private fun yuvToBitmap(image: Image): Bitmap? {
        return try {
            val width = image.width
            val height = image.height
            
            val yPlane = image.planes[0]
            val uPlane = image.planes[1]
            val vPlane = image.planes[2]
            
            val yBuffer = yPlane.buffer.duplicate()
            val uBuffer = uPlane.buffer.duplicate()
            val vBuffer = vPlane.buffer.duplicate()
            
            val yRowStride = yPlane.rowStride
            val yPixelStride = yPlane.pixelStride
            
            val uRowStride = uPlane.rowStride
            val uPixelStride = uPlane.pixelStride
            
            val vRowStride = vPlane.rowStride
            val vPixelStride = vPlane.pixelStride
            
            val nv21 = ByteArray(width * height * 3 / 2)
            
            var pos = 0
            for (row in 0 until height) {
                for (col in 0 until width) {
                    val yIndex = row * yRowStride + col * yPixelStride
                    if (yIndex < yBuffer.capacity()) {
                        nv21[pos] = yBuffer.get(yIndex)
                    }
                    pos++
                }
            }
            
            val uvHeight = height / 2
            val uvWidth = width / 2
            for (row in 0 until uvHeight) {
                for (col in 0 until uvWidth) {
                    val vIndex = row * vRowStride + col * vPixelStride
                    val uIndex = row * uRowStride + col * uPixelStride
                    
                    if (vIndex < vBuffer.capacity()) {
                        nv21[pos++] = vBuffer.get(vIndex)
                    } else {
                        nv21[pos++] = 0
                    }
                    
                    if (uIndex < uBuffer.capacity()) {
                        nv21[pos++] = uBuffer.get(uIndex)
                    } else {
                        nv21[pos++] = 0
                    }
                }
            }
            
            val yuvImage = android.graphics.YuvImage(
                nv21,
                ImageFormat.NV21,
                width,
                height,
                null
            )
            
            val out = ByteArrayOutputStream()
            yuvImage.compressToJpeg(
                android.graphics.Rect(0, 0, width, height),
                JPEG_QUALITY,
                out
            )
            
            // Send JPEG bytes directly without decoding to Bitmap (skip double compression)
            val jpegBytes = out.toByteArray()
            sendJpegFrame(jpegBytes)
            return null // No bitmap needed
        } catch (e: Exception) {
            Log.e(TAG, "Error converting YUV to bitmap", e)
            null
        }
    }
    
    private var framesSentCount = 0
    
    private fun sendJpegFrame(bytes: ByteArray) {
        if (!isStreaming.get()) {
            Log.w(TAG, "sendJpegFrame called but not streaming")
            return
        }
        if (currentSessionId == null) {
            Log.w(TAG, "sendJpegFrame called but sessionId is null")
            return
        }
        
        try {
            // Skip frame if too large (backpressure)
            if (bytes.size > MAX_FRAME_SIZE_BYTES * 2) {
                Log.w(TAG, "Frame too large (${bytes.size} bytes), skipping")
                return
            }
            
            val base64Frame = Base64.encodeToString(bytes, Base64.NO_WRAP)
            webSocketManager.sendStreamFrame(currentSessionId!!, base64Frame, currentStreamType ?: "camera")
            lastFrameTime.set(System.currentTimeMillis())
            framesSentCount++
            
            // Log every 50 frames for debugging
            if (framesSentCount % 50 == 0) {
                Log.d(TAG, "Sent $framesSentCount frames, last frame size: ${bytes.size} bytes")
            }
            
        } catch (e: Exception) {
            Log.e(TAG, "Error sending frame", e)
        }
    }
    
    private fun sendBitmapFrame(bitmap: Bitmap) {
        if (!isStreaming.get() || currentSessionId == null) return
        
        try {
            val outputStream = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, outputStream)
            val bytes = outputStream.toByteArray()
            
            // Use the optimized send function
            sendJpegFrame(bytes)
            
        } catch (e: Exception) {
            Log.e(TAG, "Error sending frame", e)
        }
    }
    
    private fun startScreenCapture(resultCode: Int, data: Intent) {
        val sid = currentSessionId ?: ""
        try {
            screenThread = HandlerThread("ScreenCaptureThread").apply { start() }
            screenHandler = Handler(screenThread!!.looper)
            
            val projectionManager = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            mediaProjection = try {
                projectionManager.getMediaProjection(resultCode, data)
            } catch (e: Exception) {
                Log.e(TAG, "getMediaProjection threw exception", e)
                webSocketManager.sendStreamError(sid, "Permiso de pantalla expirado. Abra CareGuard y vuelva a conceder el permiso. (${e.message})")
                isStreaming.set(false)
                return
            }
            
            if (mediaProjection == null) {
                Log.e(TAG, "MediaProjection is null")
                webSocketManager.sendStreamError(sid, "MediaProjection nulo: el permiso de captura de pantalla expiro o fue revocado. Abra CareGuard y conceda el permiso de nuevo.")
                isStreaming.set(false)
                return
            }
            
            webSocketManager.sendStreamAck(sid, "screen", "projection_ok", "MediaProjection obtenido")
            
            mediaProjection?.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() {
                    Log.d(TAG, "MediaProjection stopped")
                    webSocketManager.sendStreamError(sid, "MediaProjection detenido por el sistema (Android revoco el permiso)")
                    stopStream()
                }
            }, screenHandler)
            
            screenImageReader = ImageReader.newInstance(
                SCREEN_WIDTH,
                SCREEN_HEIGHT,
                PixelFormat.RGBA_8888,
                2
            )
            
            val surface = screenImageReader?.surface
            if (surface == null) {
                Log.e(TAG, "Screen ImageReader surface is null")
                webSocketManager.sendStreamError(sid, "ImageReader surface nulo (error interno de Android)")
                isStreaming.set(false)
                return
            }
            
            virtualDisplay = try {
                mediaProjection?.createVirtualDisplay(
                    "CareGuardScreen",
                    SCREEN_WIDTH,
                    SCREEN_HEIGHT,
                    context.resources.displayMetrics.densityDpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    surface,
                    null,
                    screenHandler
                )
            } catch (e: Exception) {
                Log.e(TAG, "createVirtualDisplay threw exception", e)
                webSocketManager.sendStreamError(sid, "Error creando VirtualDisplay: ${e.message}")
                isStreaming.set(false)
                return
            }
            
            if (virtualDisplay == null) {
                Log.e(TAG, "VirtualDisplay is null")
                webSocketManager.sendStreamError(sid, "VirtualDisplay nulo (no se pudo crear la captura)")
                isStreaming.set(false)
                return
            }
            
            Log.d(TAG, "VirtualDisplay created successfully")
            webSocketManager.sendStreamAck(sid, "screen", "display_ready", "VirtualDisplay creado, esperando frames...")
            
            var frameCount = 0
            streamingJob = scope.launch {
                var firstFrameAcked = false
                var noFrameTicks = 0
                while (isActive && isStreaming.get()) {
                    val sent = captureAndSendScreenFrame()
                    if (sent) {
                        frameCount++
                        if (!firstFrameAcked) {
                            firstFrameAcked = true
                            webSocketManager.sendStreamAck(sid, "screen", "first_frame", "Primer frame enviado")
                        }
                        noFrameTicks = 0
                    } else {
                        noFrameTicks++
                        if (noFrameTicks == 50) {
                            webSocketManager.sendStreamError(sid, "No se generan frames de pantalla (Android no entrega imagenes a pesar de tener permiso)")
                        }
                    }
                    delay(FRAME_INTERVAL_MS)
                }
            }
            
        } catch (e: Exception) {
            Log.e(TAG, "Error starting screen capture", e)
            webSocketManager.sendStreamError(sid, "Error al iniciar captura de pantalla: ${e.message}")
            isStreaming.set(false)
        }
    }
    
    private fun captureAndSendScreenFrame(): Boolean {
        if (!isStreaming.get() || currentSessionId == null) return false
        
        try {
            val image = screenImageReader?.acquireLatestImage() ?: return false
            
            try {
                val planes = image.planes
                if (planes.isEmpty()) {
                    image.close()
                    return false
                }
                
                val buffer = planes[0].buffer
                val pixelStride = planes[0].pixelStride
                val rowStride = planes[0].rowStride
                val rowPadding = rowStride - pixelStride * SCREEN_WIDTH
                
                val bitmapWidth = SCREEN_WIDTH + rowPadding / pixelStride
                
                val bitmap = Bitmap.createBitmap(
                    bitmapWidth,
                    SCREEN_HEIGHT,
                    Bitmap.Config.ARGB_8888
                )
                bitmap.copyPixelsFromBuffer(buffer)
                
                val croppedBitmap = if (bitmapWidth != SCREEN_WIDTH) {
                    Bitmap.createBitmap(bitmap, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT)
                } else {
                    bitmap
                }
                
                sendBitmapFrame(croppedBitmap)
                
                if (croppedBitmap !== bitmap) {
                    croppedBitmap.recycle()
                }
                bitmap.recycle()
                return true
                
            } finally {
                image.close()
            }
            
        } catch (e: Exception) {
            Log.e(TAG, "Error capturing screen frame", e)
            return false
        }
    }
    
    private fun stopCameraCapture() {
        try {
            cameraCaptureSession?.close()
        } catch (e: Exception) {
            Log.e(TAG, "Error closing camera session", e)
        }
        cameraCaptureSession = null
        
        try {
            cameraDevice?.close()
        } catch (e: Exception) {
            Log.e(TAG, "Error closing camera device", e)
        }
        cameraDevice = null
        
        try {
            cameraImageReader?.close()
        } catch (e: Exception) {
            Log.e(TAG, "Error closing camera image reader", e)
        }
        cameraImageReader = null
        
        cameraThread?.quitSafely()
        cameraThread = null
        cameraHandler = null
    }
    
    private fun stopScreenCapture() {
        try {
            virtualDisplay?.release()
        } catch (e: Exception) {
            Log.e(TAG, "Error releasing virtual display", e)
        }
        virtualDisplay = null
        
        try {
            screenImageReader?.close()
        } catch (e: Exception) {
            Log.e(TAG, "Error closing screen image reader", e)
        }
        screenImageReader = null
        
        try {
            mediaProjection?.stop()
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping media projection", e)
        }
        mediaProjection = null
        
        screenThread?.quitSafely()
        screenThread = null
        screenHandler = null
    }
    
    private fun getFrontCameraId(cameraManager: CameraManager): String? {
        for (cameraId in cameraManager.cameraIdList) {
            val characteristics = cameraManager.getCameraCharacteristics(cameraId)
            val facing = characteristics.get(CameraCharacteristics.LENS_FACING)
            if (facing == CameraCharacteristics.LENS_FACING_FRONT) {
                return cameraId
            }
        }
        return null
    }
    
    private fun getBackCameraId(cameraManager: CameraManager): String? {
        for (cameraId in cameraManager.cameraIdList) {
            val characteristics = cameraManager.getCameraCharacteristics(cameraId)
            val facing = characteristics.get(CameraCharacteristics.LENS_FACING)
            if (facing == CameraCharacteristics.LENS_FACING_BACK) {
                return cameraId
            }
        }
        return null
    }
    
    fun release() {
        stopStream()
        scope.cancel()
    }
}
