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
        private const val MAX_RECONNECT_DELAY_MS = 60000L
        private const val RECONNECT_BACKOFF_MULTIPLIER = 2.0
        private const val PING_INTERVAL_MS = 30000L
    }
    
    private val json = Json { 
        ignoreUnknownKeys = true 
        encodeDefaults = true
    }
    
    private val client = OkHttpClient.Builder()
        .pingInterval(PING_INTERVAL_MS, TimeUnit.MILLISECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .build()
    
    private var webSocket: WebSocket? = null
    private var reconnectJob: Job? = null
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private var currentReconnectDelay = INITIAL_RECONNECT_DELAY_MS
    private var reconnectAttempts = 0
    private var currentUrl: String? = null
    
    private val _connectionState = MutableStateFlow(ConnectionState.DISCONNECTED)
    val connectionState: StateFlow<ConnectionState> = _connectionState
    
    var onCommandReceived: ((ServerCommand) -> Unit)? = null
    var onStreamStartRequested: ((String, String, String) -> Unit)? = null // sessionId, streamType, cameraFacing
    var onStreamStopRequested: ((String) -> Unit)? = null
    var onCameraSwitchRequested: ((String) -> Unit)? = null // cameraFacing
    var onWebRTCSignal: ((String, String, String) -> Unit)? = null
    var onPairingSuccess: (() -> Unit)? = null
    
    fun connect(serverUrl: String) {
        if (_connectionState.value == ConnectionState.CONNECTING || 
            _connectionState.value == ConnectionState.CONNECTED) {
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
            .build()
        
        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                Log.d(TAG, "WebSocket connected after $reconnectAttempts attempts")
                _connectionState.value = ConnectionState.CONNECTED
                
                currentReconnectDelay = INITIAL_RECONNECT_DELAY_MS
                reconnectAttempts = 0
                
                val deviceId = preferencesManager.deviceId
                val token = preferencesManager.pairingToken
                
                if (deviceId != null && token != null) {
                    sendPairingMessage(token)
                }
                
                sendReconnectionConfirmation()
            }
            
            override fun onMessage(webSocket: WebSocket, text: String) {
                Log.d(TAG, "Received: $text")
                handleMessage(text)
            }
            
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                Log.d(TAG, "WebSocket closing: $code $reason")
                webSocket.close(1000, null)
            }
            
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                Log.d(TAG, "WebSocket closed: $code $reason")
                _connectionState.value = ConnectionState.DISCONNECTED
                scheduleReconnect()
            }
            
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                Log.e(TAG, "WebSocket error", t)
                _connectionState.value = ConnectionState.DISCONNECTED
                scheduleReconnect()
            }
        })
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
                        command.sessionId?.let { sessionId ->
                            command.streamType?.let { streamType ->
                                val facing = command.cameraFacing ?: "back"
                                onStreamStartRequested?.invoke(sessionId, streamType, facing)
                            }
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
            Log.e(TAG, "Failed to parse message: $text", e)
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
        webSocket?.close(1000, "Force reconnect")
        webSocket = null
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
        webSocket?.close(1000, "Client disconnect")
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
        
        val message = GaleriaSyncMessage(
            deviceId = deviceId,
            items = items,
            total = total
        )
        
        send(json.encodeToString(message))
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
        
        send(json.encodeToString(message))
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
            // Trigger reconnection
            scope.launch {
                delay(1000)
                connect(currentUrl ?: return@launch)
            }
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
    }
    
    private fun send(message: String): Boolean {
        return try {
            val result = webSocket?.send(message) ?: false
            // Don't log large messages (frames) to avoid performance issues
            if (message.length < 500) {
                Log.d(TAG, "Sent message: $message, success: $result")
            } else {
                Log.d(TAG, "Sent large message (${message.length} chars), success: $result")
            }
            if (!result) {
                Log.w(TAG, "WebSocket send returned false - connection may be closed")
            }
            result
        } catch (e: Exception) {
            Log.e(TAG, "Failed to send message", e)
            false
        }
    }
}
