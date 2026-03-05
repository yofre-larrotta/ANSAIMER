package com.careguard.app.websocket

import android.util.Log
import com.careguard.app.data.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.*
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

enum class ConnectionState {
    DISCONNECTED,
    CONNECTING,
    CONNECTED,
    RECONNECTING
}

class WebSocketManager(
    private val preferencesManager: PreferencesManager
) {
    companion object {
        private const val TAG = "WebSocketManager"
        private const val INITIAL_RECONNECT_DELAY_MS = 1000L
        private const val MAX_RECONNECT_DELAY_MS = 30000L
        private const val RECONNECT_BACKOFF_MULTIPLIER = 1.5
        private const val PING_INTERVAL_MS = 20000L
        private const val PONG_TIMEOUT_MS = 10000L
        private const val MAX_MESSAGE_SIZE = 5 * 1024 * 1024L
    }
    
    private val json = Json { 
        ignoreUnknownKeys = true 
        encodeDefaults = true
    }
    
    private val client = OkHttpClient.Builder()
        .pingInterval(PING_INTERVAL_MS, TimeUnit.MILLISECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()
    
    private var webSocket: WebSocket? = null
    private var reconnectJob: Job? = null
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private var currentReconnectDelay = INITIAL_RECONNECT_DELAY_MS
    private var reconnectAttempts = 0
    private var currentUrl: String? = null
    
    private val _connectionState = MutableStateFlow(ConnectionState.DISCONNECTED)
    val connectionState: StateFlow<ConnectionState> = _connectionState
    
    private val isConnecting = AtomicBoolean(false)
    private val lastPongReceived = AtomicLong(System.currentTimeMillis())
    private val lastMessageSent = AtomicLong(0)
    private var healthCheckJob: Job? = null
    
    var onCommandReceived: ((ServerCommand) -> Unit)? = null
    var onStreamStartRequested: ((String, String, String) -> Unit)? = null
    var onStreamStopRequested: ((String) -> Unit)? = null
    var onCameraSwitchRequested: ((String) -> Unit)? = null
    var onWebRTCSignal: ((String, String, String) -> Unit)? = null
    var onPairingSuccess: (() -> Unit)? = null
    
    fun connect(serverUrl: String) {
        if (isConnecting.getAndSet(true)) {
            Log.d(TAG, "Already connecting, skipping")
            return
        }
        
        if (_connectionState.value == ConnectionState.CONNECTED) {
            isConnecting.set(false)
            return
        }
        
        currentUrl = serverUrl
        _connectionState.value = ConnectionState.CONNECTING
        
        val wsUrl = serverUrl
            .replace("https://", "wss://")
            .replace("http://", "ws://")
            .trimEnd('/') + "/ws"
        
        Log.d(TAG, "Connecting to: $wsUrl")
        
        val request = Request.Builder()
            .url(wsUrl)
            .header("Connection", "Upgrade")
            .header("Upgrade", "websocket")
            .build()
        
        try {
            webSocket?.cancel()
            webSocket = null
        } catch (e: Exception) {
            Log.e(TAG, "Error cancelling old WebSocket", e)
        }
        
        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                Log.d(TAG, "WebSocket connected after $reconnectAttempts attempts")
                _connectionState.value = ConnectionState.CONNECTED
                isConnecting.set(false)
                
                currentReconnectDelay = INITIAL_RECONNECT_DELAY_MS
                reconnectAttempts = 0
                lastPongReceived.set(System.currentTimeMillis())
                
                val deviceId = preferencesManager.deviceId
                val token = preferencesManager.pairingToken
                
                if (deviceId != null && token != null) {
                    sendPairingMessage(token)
                }
                
                sendReconnectionConfirmation()
                startHealthCheck()
            }
            
            override fun onMessage(webSocket: WebSocket, text: String) {
                lastPongReceived.set(System.currentTimeMillis())
                
                if (text.length < 1000) {
                    Log.d(TAG, "Received: $text")
                } else {
                    Log.d(TAG, "Received large message: ${text.length} chars")
                }
                handleMessage(text)
            }
            
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                Log.d(TAG, "WebSocket closing: $code $reason")
                webSocket.close(1000, null)
            }
            
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                Log.d(TAG, "WebSocket closed: $code $reason")
                isConnecting.set(false)
                _connectionState.value = ConnectionState.DISCONNECTED
                stopHealthCheck()
                scheduleReconnect()
            }
            
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                Log.e(TAG, "WebSocket error: ${t.message}")
                isConnecting.set(false)
                _connectionState.value = ConnectionState.DISCONNECTED
                stopHealthCheck()
                scheduleReconnect()
            }
        })
    }
    
    private fun startHealthCheck() {
        stopHealthCheck()
        healthCheckJob = scope.launch {
            while (isActive) {
                delay(PONG_TIMEOUT_MS)
                val timeSinceLastPong = System.currentTimeMillis() - lastPongReceived.get()
                if (timeSinceLastPong > PING_INTERVAL_MS + PONG_TIMEOUT_MS) {
                    Log.w(TAG, "Health check failed: no activity for ${timeSinceLastPong}ms")
                    _connectionState.value = ConnectionState.DISCONNECTED
                    try {
                        webSocket?.cancel()
                    } catch (e: Exception) {
                        Log.e(TAG, "Error cancelling unhealthy WebSocket", e)
                    }
                    webSocket = null
                    stopHealthCheck()
                    scheduleReconnect()
                    break
                }
            }
        }
    }
    
    private fun stopHealthCheck() {
        healthCheckJob?.cancel()
        healthCheckJob = null
    }
    
    private fun handleMessage(text: String) {
        try {
            val jsonObject = json.decodeFromString<JsonObject>(text)
            
            val status = jsonObject["status"]?.jsonPrimitive?.content
            if (status == "ok") {
                val deviceId = jsonObject["deviceId"]?.jsonPrimitive?.content
                if (deviceId != null) {
                    Log.d(TAG, "Pairing confirmed with deviceId: $deviceId")
                    preferencesManager.deviceId = deviceId
                    onPairingSuccess?.invoke()
                }
                return
            }
            
            if (status == "error") {
                val code = jsonObject["code"]?.jsonPrimitive?.content
                if (code == "DEVICE_NOT_FOUND") {
                    Log.w(TAG, "Device not found on server - may need re-pairing")
                }
                return
            }
            
            val tipo = jsonObject["tipo"]?.jsonPrimitive?.content
            if (tipo != null) {
                when (tipo) {
                    "estadoInicial" -> {
                        Log.d(TAG, "Received initial state from server")
                        return
                    }
                    "actualizacion" -> {
                        Log.d(TAG, "Received update from server")
                        return
                    }
                    "pong" -> {
                        lastPongReceived.set(System.currentTimeMillis())
                        return
                    }
                }
            }
            
            val action = jsonObject["action"]?.jsonPrimitive?.content
            if (action != null) {
                val command = json.decodeFromString<ServerCommand>(text)
                Log.d(TAG, "Parsed command: ${command.action}")
                
                when (command.action) {
                    "OCULTAR_APP", "MOSTRAR_APP", 
                    "OCULTAR_NOTIFICACIONES", "MOSTRAR_NOTIFICACIONES",
                    "SYNC_GALLERY", "DELETE_FILE",
                    "OCULTAR_CAREGUARD", "MOSTRAR_CAREGUARD", "DESINSTALAR_CAREGUARD" -> {
                        onCommandReceived?.invoke(command)
                    }
                    "FORCE_RECONNECT" -> {
                        Log.d(TAG, "Force reconnect command received from server")
                        forceReconnect()
                    }
                    "START_STREAM", "iniciarStreaming" -> {
                        Log.d(TAG, "START_STREAM command dispatching: sessionId=${command.sessionId}, streamType=${command.streamType}, cameraFacing=${command.cameraFacing}")
                        command.sessionId?.let { sessionId ->
                            command.streamType?.let { streamType ->
                                val facing = command.cameraFacing ?: "back"
                                sendStreamAck(sessionId, streamType, "parsed", "Comando parseado en WebSocketManager")
                                Log.d(TAG, "Invoking onStreamStartRequested callback: isNull=${onStreamStartRequested == null}")
                                onStreamStartRequested?.invoke(sessionId, streamType, facing)
                                    ?: Log.e(TAG, "onStreamStartRequested callback is null! Stream will not start.")
                            } ?: run {
                                Log.e(TAG, "START_STREAM missing streamType field")
                                sendStreamError(command.sessionId ?: "", "streamType faltante en comando")
                            }
                        } ?: run {
                            Log.e(TAG, "START_STREAM missing sessionId field")
                            sendStreamError("", "sessionId faltante en comando")
                        }
                    }
                    "STOP_STREAM", "detenerStreaming" -> {
                        command.sessionId?.let { sessionId ->
                            onStreamStopRequested?.invoke(sessionId)
                        }
                    }
                    "SWITCH_CAMERA" -> {
                        val facing = command.cameraFacing ?: "back"
                        onCameraSwitchRequested?.invoke(facing)
                    }
                    "webrtc_signal" -> {
                        command.sessionId?.let { sessionId ->
                            command.payload?.let { payload ->
                                val signalType = command.streamType ?: "unknown"
                                onWebRTCSignal?.invoke(sessionId, signalType, payload)
                            }
                        }
                    }
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to parse message: ${text.take(200)}", e)
        }
    }
    
    private fun scheduleReconnect() {
        if (_connectionState.value == ConnectionState.RECONNECTING) return
        
        _connectionState.value = ConnectionState.RECONNECTING
        reconnectAttempts++
        
        reconnectJob?.cancel()
        reconnectJob = scope.launch {
            Log.d(TAG, "Scheduling reconnect attempt #$reconnectAttempts in ${currentReconnectDelay}ms")
            delay(currentReconnectDelay)
            
            currentReconnectDelay = (currentReconnectDelay * RECONNECT_BACKOFF_MULTIPLIER)
                .toLong()
                .coerceAtMost(MAX_RECONNECT_DELAY_MS)
            
            isConnecting.set(false)
            val serverUrl = preferencesManager.serverUrl
            if (serverUrl != null) {
                _connectionState.value = ConnectionState.DISCONNECTED
                connect(serverUrl)
            }
        }
    }
    
    fun forceReconnect() {
        Log.d(TAG, "Force reconnect requested")
        reconnectJob?.cancel()
        stopHealthCheck()
        try {
            webSocket?.cancel()
        } catch (e: Exception) {
            Log.e(TAG, "Error cancelling WebSocket during force reconnect", e)
        }
        webSocket = null
        currentReconnectDelay = INITIAL_RECONNECT_DELAY_MS
        reconnectAttempts = 0
        isConnecting.set(false)
        _connectionState.value = ConnectionState.DISCONNECTED
        
        val serverUrl = preferencesManager.serverUrl
        if (serverUrl != null) {
            scope.launch {
                delay(500)
                connect(serverUrl)
            }
        }
    }
    
    fun reconnectNow() {
        if (_connectionState.value == ConnectionState.CONNECTED) return
        Log.d(TAG, "Immediate reconnect requested")
        reconnectJob?.cancel()
        isConnecting.set(false)
        currentReconnectDelay = INITIAL_RECONNECT_DELAY_MS
        reconnectAttempts = 0
        _connectionState.value = ConnectionState.DISCONNECTED
        
        val serverUrl = preferencesManager.serverUrl
        if (serverUrl != null) {
            connect(serverUrl)
        }
    }
    
    private fun sendReconnectionConfirmation() {
        val deviceId = preferencesManager.deviceId ?: return
        
        val message = buildString {
            append("{")
            append("\"tipo\":\"reconexionConfirmada\",")
            append("\"deviceId\":\"$deviceId\"")
            append("}")
        }
        
        send(message)
    }
    
    fun disconnect() {
        reconnectJob?.cancel()
        stopHealthCheck()
        isConnecting.set(false)
        try {
            webSocket?.close(1000, "Client disconnect")
        } catch (e: Exception) {
            Log.e(TAG, "Error closing WebSocket", e)
        }
        webSocket = null
        _connectionState.value = ConnectionState.DISCONNECTED
    }
    
    private fun sendPairingMessage(token: String) {
        val deviceId = preferencesManager.deviceId ?: return
        
        val message = VincularMessage(
            token = token,
            deviceId = deviceId,
            deviceName = android.os.Build.DEVICE,
            deviceModel = "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}",
            androidVersion = android.os.Build.VERSION.RELEASE
        )
        
        send(json.encodeToString(message))
    }
    
    fun sendAppsList(apps: List<AppInfo>) {
        val deviceId = preferencesManager.deviceId ?: return
        
        val message = ListaDeAplicacionesMessage(
            deviceId = deviceId,
            apps = apps
        )
        
        send(json.encodeToString(message))
    }
    
    fun sendGallerySync(items: List<MediaItem>, total: Int) {
        val deviceId = preferencesManager.deviceId ?: return
        
        val chunkSize = 10
        val chunks = items.chunked(chunkSize)
        
        if (chunks.isEmpty()) {
            val message = GaleriaSyncMessage(
                deviceId = deviceId,
                items = emptyList(),
                total = 0
            )
            send(json.encodeToString(message))
            return
        }
        
        for ((index, chunk) in chunks.withIndex()) {
            val message = GaleriaSyncMessage(
                deviceId = deviceId,
                items = chunk,
                total = total
            )
            
            val success = send(json.encodeToString(message))
            if (!success) {
                Log.w(TAG, "Gallery sync chunk $index failed, stopping")
                break
            }
            
            if (index < chunks.size - 1) {
                try {
                    Thread.sleep(100)
                } catch (e: InterruptedException) {
                    break
                }
            }
        }
        
        Log.d(TAG, "Gallery sync sent: ${items.size} items in ${chunks.size} chunks")
    }
    
    fun sendDeviceInfo(batteryLevel: Int, isCharging: Boolean, location: LocationInfo?) {
        val deviceId = preferencesManager.deviceId ?: return
        
        val message = InfoDispositivoMessage(
            deviceId = deviceId,
            batteryLevel = batteryLevel,
            isCharging = isCharging,
            location = location
        )
        
        send(json.encodeToString(message))
    }
    
    fun sendWebRTCSignal(sessionId: String, signalType: String, payload: String) {
        val deviceId = preferencesManager.deviceId ?: return
        
        val message = WebRTCSignalMessage(
            deviceId = deviceId,
            sessionId = sessionId,
            signalType = signalType,
            payload = payload
        )
        
        val success = send(json.encodeToString(message))
        if (!success) {
            Log.e(TAG, "Failed to send WebRTC signal: $signalType")
        }
    }
    
    fun sendStreamFrame(sessionId: String, frameData: String, streamType: String) {
        val deviceId = preferencesManager.deviceId ?: return
        
        val message = StreamFrameMessage(
            deviceId = deviceId,
            sessionId = sessionId,
            frameData = frameData,
            streamType = streamType
        )
        
        send(json.encodeToString(message))
    }
    
    fun sendStreamAck(sessionId: String, streamType: String, status: String, detail: String = "") {
        val deviceId = preferencesManager.deviceId ?: return
        
        val message = buildString {
            append("{")
            append("\"tipo\":\"streamAck\",")
            append("\"deviceId\":\"$deviceId\",")
            append("\"sessionId\":\"$sessionId\",")
            append("\"streamType\":\"$streamType\",")
            append("\"status\":\"$status\",")
            append("\"detail\":\"$detail\"")
            append("}")
        }
        
        send(message)
        Log.d(TAG, "Stream ack sent: status=$status, detail=$detail")
    }
    
    fun sendStreamError(sessionId: String, errorMessage: String) {
        val deviceId = preferencesManager.deviceId ?: return
        
        val message = buildString {
            append("{")
            append("\"tipo\":\"streamError\",")
            append("\"deviceId\":\"$deviceId\",")
            append("\"sessionId\":\"$sessionId\",")
            append("\"error\":\"$errorMessage\"")
            append("}")
        }
        
        send(message)
        Log.e(TAG, "Stream error sent: $errorMessage")
    }
    
    fun sendPing() {
        val deviceId = preferencesManager.deviceId ?: return
        
        val message = buildString {
            append("{")
            append("\"tipo\":\"ping\",")
            append("\"deviceId\":\"$deviceId\",")
            append("\"timestamp\":${System.currentTimeMillis()}")
            append("}")
        }
        
        val success = send(message)
        if (!success) {
            Log.w(TAG, "Ping failed - connection may be dead")
            _connectionState.value = ConnectionState.DISCONNECTED
            stopHealthCheck()
            scheduleReconnect()
        }
    }
    
    fun sendSosAlert(location: LocationInfo?, message: String? = null) {
        val deviceId = preferencesManager.deviceId ?: return
        
        val sosMessage = SosAlertMessage(
            deviceId = deviceId,
            location = location,
            message = message
        )
        
        val success = send(json.encodeToString(sosMessage))
        Log.d(TAG, "SOS Alert sent: success=$success")
        
        if (!success) {
            scope.launch {
                delay(2000)
                if (_connectionState.value == ConnectionState.CONNECTED) {
                    val retry = send(json.encodeToString(sosMessage))
                    Log.d(TAG, "SOS Alert retry: success=$retry")
                }
            }
        }
    }
    
    fun isConnected(): Boolean {
        return _connectionState.value == ConnectionState.CONNECTED && 
               webSocket != null
    }
    
    private fun send(message: String): Boolean {
        return try {
            val ws = webSocket
            if (ws == null) {
                Log.w(TAG, "WebSocket is null, cannot send")
                return false
            }
            
            if (message.length > MAX_MESSAGE_SIZE) {
                Log.w(TAG, "Message too large (${message.length} bytes), skipping")
                return false
            }
            
            val result = ws.send(message)
            if (message.length < 500) {
                Log.d(TAG, "Sent message: $message, success: $result")
            } else {
                Log.d(TAG, "Sent large message (${message.length} chars), success: $result")
            }
            if (!result) {
                Log.w(TAG, "WebSocket send returned false - connection may be closed")
            }
            lastMessageSent.set(System.currentTimeMillis())
            result
        } catch (e: Exception) {
            Log.e(TAG, "Failed to send message", e)
            false
        }
    }
}
