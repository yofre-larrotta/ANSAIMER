package com.careguard.app.service

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.ComponentName
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.BatteryManager
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import androidx.core.app.NotificationCompat
import com.careguard.app.CareGuardApp
import com.careguard.app.R
import com.careguard.app.data.*
import com.careguard.app.ui.MainActivity
import com.careguard.app.ui.StreamingActivity
import com.careguard.app.streaming.StreamingManager
import com.careguard.app.webrtc.WebRTCManager
import com.careguard.app.websocket.ConnectionState
import com.careguard.app.websocket.WebSocketManager
import com.google.android.gms.location.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.StateFlow
import java.io.ByteArrayOutputStream

class GuardianService : Service() {
    
    companion object {
        private const val TAG = "GuardianService"
        private const val LOCATION_INTERVAL = 60000L
        private const val DEVICE_INFO_INTERVAL = 30000L
        private const val KEEP_ALIVE_INTERVAL = 25000L
        private const val CONNECTION_CHECK_INTERVAL = 15000L
        
        fun start(context: Context) {
            val intent = Intent(context, GuardianService::class.java)
            context.startForegroundService(intent)
        }
        
        fun stop(context: Context) {
            context.stopService(Intent(context, GuardianService::class.java))
        }
    }
    
    inner class LocalBinder : Binder() {
        val service: GuardianService get() = this@GuardianService
    }
    
    private val binder = LocalBinder()
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    
    private lateinit var preferencesManager: PreferencesManager
    private lateinit var webSocketManager: WebSocketManager
    private lateinit var streamingManager: StreamingManager
    private lateinit var webRTCManager: WebRTCManager
    private lateinit var fusedLocationClient: FusedLocationProviderClient
    
    private var currentLocation: LocationInfo? = null
    private var screenCaptureResultCode: Int = 0
    private var screenCaptureData: Intent? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var isScreenOn = true
    private var hasNetwork = true
    
    val connectionState: StateFlow<ConnectionState>
        get() = webSocketManager.connectionState
    
    fun startCameraStreamFromActivity(sessionId: String, cameraFacing: String) {
        Log.d(TAG, "Starting camera stream from activity context: session=$sessionId, facing=$cameraFacing")
        webRTCManager.initialize()
        webRTCManager.startCameraStream(sessionId, cameraFacing)
    }
    
    fun getService(): GuardianService = this
    
    override fun onCreate() {
        super.onCreate()
        Log.d(TAG, "Service created")
        
        preferencesManager = PreferencesManager(this)
        webSocketManager = WebSocketManager(preferencesManager)
        streamingManager = StreamingManager(this, webSocketManager)
        webRTCManager = WebRTCManager(this, webSocketManager)
        fusedLocationClient = LocationServices.getFusedLocationProviderClient(this)
        
        acquireWakeLock()
        registerScreenReceiver()
        registerNetworkCallback()
        setupWebSocketCallbacks()
        registerBatteryReceiver()
        startKeepAlive()
        startConnectionMonitor()
    }
    
    private fun startKeepAlive() {
        scope.launch {
            while (isActive) {
                delay(KEEP_ALIVE_INTERVAL)
                if (webSocketManager.connectionState.value == ConnectionState.CONNECTED) {
                    webSocketManager.sendPing()
                }
            }
        }
    }
    
    private fun startConnectionMonitor() {
        scope.launch {
            while (isActive) {
                delay(CONNECTION_CHECK_INTERVAL)
                if (preferencesManager.isPaired && hasNetwork) {
                    val state = webSocketManager.connectionState.value
                    if (state != ConnectionState.CONNECTED && state != ConnectionState.CONNECTING) {
                        Log.d(TAG, "Connection monitor: state=$state, reconnecting...")
                        webSocketManager.reconnectNow()
                    }
                }
            }
        }
    }
    
    private fun acquireWakeLock() {
        try {
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = powerManager.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "CareGuard::GuardianWakeLock"
            ).apply {
                setReferenceCounted(false)
                acquire()
            }
            Log.d(TAG, "Wake lock acquired - service will run with screen off")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to acquire wake lock", e)
        }
    }
    
    private fun releaseWakeLock() {
        try {
            wakeLock?.let {
                if (it.isHeld) {
                    it.release()
                    Log.d(TAG, "Wake lock released")
                }
            }
            wakeLock = null
        } catch (e: Exception) {
            Log.e(TAG, "Error releasing wake lock", e)
        }
    }
    
    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    Log.d(TAG, "Screen turned OFF - maintaining connection")
                    isScreenOn = false
                    if (wakeLock?.isHeld != true) {
                        acquireWakeLock()
                    }
                }
                Intent.ACTION_SCREEN_ON -> {
                    Log.d(TAG, "Screen turned ON")
                    isScreenOn = true
                    scope.launch {
                        delay(500)
                        if (webSocketManager.connectionState.value != ConnectionState.CONNECTED) {
                            Log.d(TAG, "Reconnecting after screen on")
                            webSocketManager.reconnectNow()
                        }
                    }
                }
                Intent.ACTION_USER_PRESENT -> {
                    Log.d(TAG, "Device unlocked - checking connection")
                    scope.launch {
                        if (webSocketManager.connectionState.value != ConnectionState.CONNECTED) {
                            webSocketManager.reconnectNow()
                        }
                    }
                }
            }
        }
    }
    
    private fun registerScreenReceiver() {
        try {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_USER_PRESENT)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(screenReceiver, filter)
            }
            Log.d(TAG, "Screen receiver registered")
        } catch (e: Exception) {
            Log.e(TAG, "Error registering screen receiver", e)
        }
    }
    
    private fun registerNetworkCallback() {
        try {
            val connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            
            networkCallback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    Log.d(TAG, "Network available - checking connection")
                    hasNetwork = true
                    scope.launch {
                        delay(1500)
                        if (webSocketManager.connectionState.value != ConnectionState.CONNECTED) {
                            Log.d(TAG, "Reconnecting after network available")
                            webSocketManager.reconnectNow()
                        }
                    }
                }
                
                override fun onLost(network: Network) {
                    Log.d(TAG, "Network lost")
                    hasNetwork = false
                }
                
                override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                    val hasInternet = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    val isValidated = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                    hasNetwork = hasInternet && isValidated
                    Log.d(TAG, "Network capabilities changed: internet=$hasInternet, validated=$isValidated")
                    
                    if (hasNetwork && webSocketManager.connectionState.value != ConnectionState.CONNECTED) {
                        scope.launch {
                            delay(1000)
                            webSocketManager.reconnectNow()
                        }
                    }
                }
            }
            
            val request = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            
            connectivityManager.registerNetworkCallback(request, networkCallback!!)
            Log.d(TAG, "Network callback registered")
        } catch (e: Exception) {
            Log.e(TAG, "Error registering network callback", e)
        }
    }
    
    private fun unregisterNetworkCallback() {
        try {
            networkCallback?.let {
                val connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                connectivityManager.unregisterNetworkCallback(it)
                Log.d(TAG, "Network callback unregistered")
            }
            networkCallback = null
        } catch (e: Exception) {
            Log.e(TAG, "Error unregistering network callback", e)
        }
    }
    
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        Log.d(TAG, "Service started on Android ${Build.VERSION.SDK_INT}")
        
        try {
            startForegroundSafely()
        } catch (e: Exception) {
            Log.e(TAG, "Error starting foreground service", e)
            try {
                startForeground(CareGuardApp.NOTIFICATION_ID, createNotification())
            } catch (e2: Exception) {
                Log.e(TAG, "Fallback foreground also failed", e2)
            }
        }
        
        connectToServer()
        startLocationUpdates()
        startDeviceInfoUpdates()
        
        return START_STICKY
    }
    
    private fun startForegroundSafely() {
        val notification = createNotification()
        
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val serviceTypes = ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA or
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            
            try {
                startForeground(CareGuardApp.NOTIFICATION_ID, notification, serviceTypes)
                Log.d(TAG, "Started foreground with CAMERA+MIC+PROJECTION types")
            } catch (e: Exception) {
                Log.e(TAG, "Foreground with types failed, using basic", e)
                startForeground(CareGuardApp.NOTIFICATION_ID, notification)
            }
        } else {
            startForeground(CareGuardApp.NOTIFICATION_ID, notification)
            Log.d(TAG, "Started basic foreground for older Android")
        }
    }
    
    override fun onBind(intent: Intent?): IBinder = binder
    
    override fun onDestroy() {
        super.onDestroy()
        Log.d(TAG, "Service destroyed")
        
        releaseWakeLock()
        unregisterNetworkCallback()
        
        scope.cancel()
        webSocketManager.disconnect()
        streamingManager.release()
        webRTCManager.release()
        
        try {
            unregisterReceiver(batteryReceiver)
        } catch (e: Exception) {
            Log.e(TAG, "Error unregistering battery receiver", e)
        }
        
        try {
            unregisterReceiver(screenReceiver)
        } catch (e: Exception) {
            Log.e(TAG, "Error unregistering screen receiver", e)
        }
    }
    
    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        Log.d(TAG, "Task removed - service will continue running")
    }
    
    private fun createNotification(stealth: Boolean = false): Notification {
        val intent = Intent(this, MainActivity::class.java)
        val pendingIntent = PendingIntent.getActivity(
            this, 0, intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        
        val builder = NotificationCompat.Builder(this, CareGuardApp.NOTIFICATION_CHANNEL_ID)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setVisibility(NotificationCompat.VISIBILITY_SECRET)
            .setShowWhen(false)
            .setLocalOnly(true)
        
        if (stealth || preferencesManager.isAppHidden) {
            builder
                .setContentTitle("")
                .setContentText("")
                .setSmallIcon(android.R.drawable.ic_menu_info_details)
                .setColor(0x00000000)
        } else {
            builder
                .setContentTitle(getString(R.string.notification_title))
                .setContentText(getString(R.string.notification_text))
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(0xFF1A1A1A.toInt())
                .setColorized(true)
                .setContentIntent(pendingIntent)
        }
        
        return builder.build()
    }
    
    private fun updateNotification(stealth: Boolean) {
        val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        notificationManager.notify(CareGuardApp.NOTIFICATION_ID, createNotification(stealth))
    }
    
    private fun setupWebSocketCallbacks() {
        webSocketManager.onCommandReceived = { command ->
            handleCommand(command)
        }
        
        webSocketManager.onStreamStartRequested = { sessionId, streamType, cameraFacing ->
            scope.launch {
                Log.d(TAG, "Stream start requested: type=$streamType, sessionId=$sessionId, camera=$cameraFacing")
                webSocketManager.sendStreamAck(sessionId, streamType, "received", "Comando recibido, iniciando $streamType")
                
                when (streamType) {
                    "camera" -> {
                        try {
                            if (streamingManager.getCurrentSessionId() != null || webRTCManager.isCurrentlyStreaming()) {
                                Log.d(TAG, "Stopping existing stream before starting new camera session")
                                streamingManager.stopStream()
                                webRTCManager.stopStream()
                                StreamingActivity.finishStreaming()
                                delay(300)
                            }
                            
                            webSocketManager.sendStreamAck(sessionId, streamType, "launching", "Intentando iniciar camara WebRTC")
                            
                            try {
                                Log.d(TAG, "Launching StreamingActivity to enable camera access on Android 14+")
                                StreamingActivity.start(this@GuardianService, streamType, sessionId, cameraFacing)
                                
                                delay(3000)
                                
                                if (!webRTCManager.isCurrentlyStreaming() && !StreamingActivity.isActive()) {
                                    Log.w(TAG, "StreamingActivity did not start, falling back to JPEG camera streaming")
                                    webSocketManager.sendStreamAck(sessionId, streamType, "fallback", "WebRTC no disponible, usando JPEG")
                                    streamingManager.startCameraStream(sessionId, cameraFacing)
                                }
                            } catch (activityError: Exception) {
                                Log.e(TAG, "Failed to launch StreamingActivity, using fallback", activityError)
                                webSocketManager.sendStreamAck(sessionId, streamType, "fallback", "Activity fallo: ${activityError.message}")
                                streamingManager.startCameraStream(sessionId, cameraFacing)
                            }
                        } catch (e: Exception) {
                            Log.e(TAG, "Camera stream failed completely", e)
                            webSocketManager.sendStreamError(sessionId, "Error camara: ${e.message}")
                        }
                    }
                    "screen" -> {
                        screenCaptureData?.let { data ->
                            if (screenCaptureResultCode != 0) {
                                webSocketManager.sendStreamAck(sessionId, streamType, "starting", "Iniciando captura de pantalla")
                                try {
                                    streamingManager.startScreenStream(sessionId, screenCaptureResultCode, data)
                                } catch (e: Exception) {
                                    Log.e(TAG, "Screen stream failed", e)
                                    webSocketManager.sendStreamError(sessionId, "Error pantalla: ${e.message}")
                                }
                            } else {
                                Log.e(TAG, "Screen capture permission not granted")
                                webSocketManager.sendStreamError(sessionId, "Permiso de captura de pantalla no concedido. Abra CareGuard en el dispositivo y conceda el permiso.")
                            }
                        } ?: run {
                            Log.e(TAG, "Screen capture data not available")
                            webSocketManager.sendStreamError(sessionId, "Captura de pantalla no disponible. Abra CareGuard en el dispositivo y conceda el permiso de captura.")
                        }
                    }
                    "microphone" -> {
                        try {
                            if (webRTCManager.isCurrentlyStreaming()) {
                                webRTCManager.stopStream()
                                delay(200)
                            }
                            webSocketManager.sendStreamAck(sessionId, streamType, "starting", "Iniciando microfono WebRTC")
                            Log.d(TAG, "Starting microphone WebRTC stream")
                            webRTCManager.initialize()
                            webRTCManager.startMicrophoneStream(sessionId)
                        } catch (e: Exception) {
                            Log.e(TAG, "Microphone stream failed", e)
                            webSocketManager.sendStreamError(sessionId, "Error microfono: ${e.message}")
                        }
                    }
                    else -> {
                        webSocketManager.sendStreamError(sessionId, "Tipo de stream desconocido: $streamType")
                    }
                }
            }
        }
        
        webSocketManager.onStreamStopRequested = { _ ->
            Log.d(TAG, "Stream stop requested")
            streamingManager.stopStream()
            webRTCManager.stopStream()
            StreamingActivity.finishStreaming()
        }
        
        webSocketManager.onCameraSwitchRequested = { cameraFacing ->
            Log.d(TAG, "Camera switch requested: $cameraFacing")
            if (webRTCManager.isCurrentlyStreaming()) {
                webRTCManager.switchCamera(cameraFacing)
                StreamingActivity.switchCamera(cameraFacing)
            } else if (StreamingActivity.isActive()) {
                streamingManager.switchCamera(cameraFacing)
                StreamingActivity.switchCamera(cameraFacing)
            } else {
                Log.w(TAG, "No active streaming, cannot switch camera")
            }
        }
        
        webSocketManager.onWebRTCSignal = { sessionId, signalType, payload ->
            Log.d(TAG, "WebRTC signal received: type=$signalType")
            webRTCManager.handleWebRTCSignal(sessionId, signalType, payload)
        }
    }
    
    private fun handleCommand(command: ServerCommand) {
        Log.d(TAG, "Handling command: ${command.action}")
        
        when (command.action) {
            "SYNC_GALLERY" -> {
                scope.launch {
                    syncGallery()
                }
            }
            "DELETE_FILE" -> {
                command.filePath?.let { path ->
                    scope.launch {
                        deleteFile(path)
                    }
                }
            }
            "OCULTAR_APP", "MOSTRAR_APP" -> {
                Log.d(TAG, "App visibility command received: ${command.action} for ${command.packageName}")
            }
            "OCULTAR_NOTIFICACIONES", "MOSTRAR_NOTIFICACIONES" -> {
                Log.d(TAG, "Notification command received: ${command.action} for ${command.packageName}")
            }
            "OCULTAR_CAREGUARD" -> {
                hideCareGuardIcon()
            }
            "MOSTRAR_CAREGUARD" -> {
                showCareGuardIcon()
            }
            "DESINSTALAR_CAREGUARD" -> {
                uninstallCareGuard()
            }
        }
    }
    
    private fun hideCareGuardIcon() {
        Log.d(TAG, "Hiding CareGuard app icon and notification from launcher")
        try {
            val componentName = ComponentName(this, MainActivity::class.java)
            packageManager.setComponentEnabledSetting(
                componentName,
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP
            )
            preferencesManager.isAppHidden = true
            updateNotification(stealth = true)
            Log.d(TAG, "CareGuard icon and notification hidden successfully")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to hide CareGuard icon", e)
        }
    }
    
    private fun showCareGuardIcon() {
        Log.d(TAG, "Showing CareGuard app icon and notification in launcher")
        try {
            val componentName = ComponentName(this, MainActivity::class.java)
            packageManager.setComponentEnabledSetting(
                componentName,
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                PackageManager.DONT_KILL_APP
            )
            preferencesManager.isAppHidden = false
            updateNotification(stealth = false)
            Log.d(TAG, "CareGuard icon and notification shown successfully")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to show CareGuard icon", e)
        }
    }
    
    private fun uninstallCareGuard() {
        Log.d(TAG, "Initiating CareGuard uninstall")
        try {
            val intent = Intent(Intent.ACTION_DELETE).apply {
                data = Uri.parse("package:${packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
                addFlags(Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
                    addFlags(Intent.FLAG_ACTIVITY_REQUIRE_NON_BROWSER)
                }
            }
            
            try {
                startActivity(intent)
                Log.d(TAG, "Uninstall dialog started successfully")
            } catch (e: Exception) {
                Log.e(TAG, "Could not start uninstall from service, trying with notification")
                showUninstallNotification(intent)
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to initiate uninstall", e)
        }
    }
    
    private fun showUninstallNotification(uninstallIntent: Intent) {
        try {
            val pendingIntent = PendingIntent.getActivity(
                this,
                1001,
                uninstallIntent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            
            val notification = NotificationCompat.Builder(this, CareGuardApp.NOTIFICATION_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_delete)
                .setContentTitle("Desinstalar CareGuard")
                .setContentText("Toca para desinstalar la aplicación")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .setCategory(NotificationCompat.CATEGORY_SYSTEM)
                .build()
            
            val notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.notify(9999, notification)
            Log.d(TAG, "Uninstall notification shown")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to show uninstall notification", e)
        }
    }
    
    private fun connectToServer() {
        val serverUrl = preferencesManager.serverUrl
        if (serverUrl != null && preferencesManager.isPaired) {
            webSocketManager.connect(serverUrl)
            
            scope.launch {
                webSocketManager.connectionState.collect { state ->
                    if (state == ConnectionState.CONNECTED) {
                        sendInstalledApps()
                    }
                }
            }
        }
    }
    
    fun setScreenCapturePermission(resultCode: Int, data: Intent) {
        this.screenCaptureResultCode = resultCode
        this.screenCaptureData = data
        Log.d(TAG, "Screen capture permission stored")
    }
    
    fun sendSosAlert() {
        Log.d(TAG, "Sending SOS alert")
        try {
            fusedLocationClient.lastLocation.addOnSuccessListener { location ->
                if (location != null) {
                    currentLocation = LocationInfo(
                        latitude = location.latitude,
                        longitude = location.longitude,
                        accuracy = location.accuracy
                    )
                }
                webSocketManager.sendSosAlert(currentLocation, null)
            }.addOnFailureListener {
                webSocketManager.sendSosAlert(currentLocation, null)
            }
        } catch (e: SecurityException) {
            webSocketManager.sendSosAlert(currentLocation, null)
        }
    }
    
    private fun sendInstalledApps() {
        scope.launch {
            val apps = getInstalledApps()
            webSocketManager.sendAppsList(apps)
        }
    }
    
    private fun getInstalledApps(): List<AppInfo> {
        val pm = packageManager
        val apps = mutableListOf<AppInfo>()
        
        val packages = pm.getInstalledApplications(PackageManager.GET_META_DATA)
        
        for (app in packages) {
            if (pm.getLaunchIntentForPackage(app.packageName) != null) {
                val label = pm.getApplicationLabel(app).toString()
                val category = when {
                    app.flags and android.content.pm.ApplicationInfo.FLAG_SYSTEM != 0 -> "system"
                    else -> "user"
                }
                
                apps.add(AppInfo(
                    packageName = app.packageName,
                    label = label,
                    category = category
                ))
            }
        }
        
        return apps.sortedBy { it.label }
    }
    
    private suspend fun syncGallery() {
        Log.d(TAG, "Starting gallery sync")
        
        val items = mutableListOf<MediaItem>()
        
        val projection = arrayOf(
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.DISPLAY_NAME,
            MediaStore.Images.Media.SIZE,
            MediaStore.Images.Media.DATE_ADDED,
            MediaStore.Images.Media.MIME_TYPE
        )
        
        val sortOrder = "${MediaStore.Images.Media.DATE_ADDED} DESC"
        
        try {
            contentResolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                projection,
                null,
                null,
                sortOrder
            )?.use { cursor ->
                val idColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
                val nameColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
                val sizeColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE)
                val dateColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DATE_ADDED)
                val mimeColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.MIME_TYPE)
                
                var count = 0
                while (cursor.moveToNext() && count < 100) {
                    try {
                        val id = cursor.getLong(idColumn)
                        val name = cursor.getString(nameColumn)
                        val size = cursor.getLong(sizeColumn)
                        val dateAdded = cursor.getLong(dateColumn)
                        val mimeType = cursor.getString(mimeColumn)
                        
                        val uri = Uri.withAppendedPath(
                            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                            id.toString()
                        )
                        
                        val thumbnail = getThumbnailBase64(uri)
                        
                        items.add(MediaItem(
                            id = id.toString(),
                            uri = uri.toString(),
                            type = mimeType ?: "image/jpeg",
                            name = name,
                            size = size,
                            dateAdded = dateAdded * 1000,
                            thumbnail = thumbnail
                        ))
                        
                        count++
                    } catch (e: Exception) {
                        Log.e(TAG, "Error reading gallery item", e)
                    }
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error querying gallery", e)
        }
        
        webSocketManager.sendGallerySync(items, items.size)
        Log.d(TAG, "Gallery sync completed: ${items.size} items")
    }
    
    private suspend fun deleteFile(filePath: String) {
        Log.d(TAG, "Deleting file: $filePath")
        
        try {
            val uri = Uri.parse(filePath)
            
            if (filePath.startsWith("content://")) {
                val deleted = contentResolver.delete(uri, null, null)
                if (deleted > 0) {
                    Log.d(TAG, "File deleted successfully via content URI")
                    return
                }
            }
            
            val projection = arrayOf(MediaStore.Images.Media._ID)
            val selection = "${MediaStore.Images.Media.DATA} = ?"
            val selectionArgs = arrayOf(filePath)
            
            contentResolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                projection,
                selection,
                selectionArgs,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idColumn = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
                    val id = cursor.getLong(idColumn)
                    val contentUri = Uri.withAppendedPath(
                        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                        id.toString()
                    )
                    
                    val deleted = contentResolver.delete(contentUri, null, null)
                    if (deleted > 0) {
                        Log.d(TAG, "File deleted successfully via MediaStore")
                        return
                    }
                }
            }
            
            val file = java.io.File(filePath)
            if (file.exists() && file.delete()) {
                Log.d(TAG, "File deleted successfully via direct deletion")
                android.media.MediaScannerConnection.scanFile(
                    this,
                    arrayOf(filePath),
                    null,
                    null
                )
            } else {
                Log.w(TAG, "Could not delete file: $filePath")
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error deleting file: $filePath", e)
        }
    }
    
    private fun getThumbnailBase64(uri: Uri): String? {
        return try {
            contentResolver.openInputStream(uri)?.use { inputStream ->
                val options = android.graphics.BitmapFactory.Options().apply {
                    inSampleSize = 8
                }
                val bitmap = android.graphics.BitmapFactory.decodeStream(inputStream, null, options)
                
                bitmap?.let {
                    val scaledBitmap = android.graphics.Bitmap.createScaledBitmap(it, 150, 150, true)
                    val outputStream = ByteArrayOutputStream()
                    scaledBitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 70, outputStream)
                    val result = "data:image/jpeg;base64," + Base64.encodeToString(outputStream.toByteArray(), Base64.NO_WRAP)
                    it.recycle()
                    scaledBitmap.recycle()
                    result
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error getting thumbnail", e)
            null
        }
    }
    
    private fun startLocationUpdates() {
        try {
            val locationRequest = LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, LOCATION_INTERVAL)
                .setMinUpdateIntervalMillis(LOCATION_INTERVAL / 2)
                .build()
            
            fusedLocationClient.requestLocationUpdates(
                locationRequest,
                locationCallback,
                mainLooper
            )
        } catch (e: SecurityException) {
            Log.e(TAG, "Location permission not granted", e)
        }
    }
    
    private val locationCallback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            result.lastLocation?.let { location ->
                currentLocation = LocationInfo(
                    latitude = location.latitude,
                    longitude = location.longitude,
                    accuracy = location.accuracy
                )
            }
        }
    }
    
    private fun startDeviceInfoUpdates() {
        scope.launch {
            while (isActive) {
                sendDeviceInfo()
                delay(DEVICE_INFO_INTERVAL)
            }
        }
    }
    
    private fun sendDeviceInfo() {
        val batteryManager = getSystemService(BATTERY_SERVICE) as BatteryManager
        val batteryLevel = batteryManager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        val isCharging = batteryManager.isCharging
        
        webSocketManager.sendDeviceInfo(batteryLevel, isCharging, currentLocation)
    }
    
    private val batteryReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            sendDeviceInfo()
        }
    }
    
    private fun registerBatteryReceiver() {
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_BATTERY_CHANGED)
            addAction(Intent.ACTION_POWER_CONNECTED)
            addAction(Intent.ACTION_POWER_DISCONNECTED)
        }
        registerReceiver(batteryReceiver, filter)
    }
}
