package com.careguard.app.ui

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.view.View
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.careguard.app.R
import com.careguard.app.data.PreferencesManager
import com.careguard.app.databinding.ActivityMainBinding
import com.careguard.app.service.GuardianService
import com.careguard.app.websocket.ConnectionState
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {
    
    companion object {
        private const val TAG = "MainActivity"
        private const val PREFS_KEY_PERMISSIONS_GRANTED = "permissions_granted"
        private const val PREFS_KEY_SCREEN_CAPTURE_GRANTED = "screen_capture_granted"
    }
    
    private lateinit var binding: ActivityMainBinding
    private lateinit var preferencesManager: PreferencesManager
    
    private var guardianService: GuardianService? = null
    private var serviceBound = false
    private var isRequestingPermissions = false
    
    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            val binder = service as GuardianService.LocalBinder
            guardianService = binder.service
            serviceBound = true
            observeConnectionState()
        }
        
        override fun onServiceDisconnected(name: ComponentName?) {
            guardianService = null
            serviceBound = false
        }
    }
    
    private val requiredPermissions = buildList {
        add(Manifest.permission.CAMERA)
        add(Manifest.permission.RECORD_AUDIO)
        add(Manifest.permission.ACCESS_FINE_LOCATION)
        add(Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            add(Manifest.permission.READ_MEDIA_IMAGES)
            add(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            add(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            add(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        }
    }
    
    private val permissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        isRequestingPermissions = false
        val allGranted = permissions.filter { !it.key.contains("BACKGROUND") }.all { it.value }
        
        if (allGranted) {
            savePermissionsGranted()
            requestScreenCapturePermission()
        } else {
            showPermissionDeniedDialog()
        }
    }
    
    private val backgroundLocationLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        requestScreenCapturePermission()
    }
    
    private val screenCaptureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK && result.data != null) {
            guardianService?.setScreenCapturePermission(result.resultCode, result.data!!)
            saveScreenCaptureGranted()
            Log.d(TAG, "Screen capture permission granted")
            proceedAfterPermissions()
        } else {
            Log.d(TAG, "Screen capture permission denied")
            proceedAfterPermissions()
        }
    }
    
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        
        preferencesManager = PreferencesManager(this)
        
        setupUI()
        
        if (!arePermissionsGranted()) {
            requestAllPermissionsUpfront()
        } else {
            handleDeepLink(intent)
        }
    }
    
    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        intent?.let { handleDeepLink(it) }
    }
    
    override fun onStart() {
        super.onStart()
        if (preferencesManager.isPaired) {
            bindService(
                Intent(this, GuardianService::class.java),
                serviceConnection,
                Context.BIND_AUTO_CREATE
            )
        }
    }
    
    override fun onStop() {
        super.onStop()
        if (serviceBound) {
            unbindService(serviceConnection)
            serviceBound = false
        }
    }
    
    private fun setupUI() {
        binding.btnScanQr.setOnClickListener {
            if (arePermissionsGranted()) {
                startActivity(Intent(this, PairingActivity::class.java))
            } else {
                requestAllPermissionsUpfront()
            }
        }
        
        binding.btnRequestPermissions.setOnClickListener {
            requestAllPermissionsUpfront()
        }
        
        binding.btnScreenCapture.setOnClickListener {
            requestScreenCapturePermission()
        }
        
        binding.btnDisconnect.setOnClickListener {
            disconnect()
        }
        
        binding.btnSos.setOnClickListener {
            sendSosAlert()
        }
        
        updateUI()
    }
    
    private fun sendSosAlert() {
        AlertDialog.Builder(this)
            .setTitle("ALERTA SOS")
            .setMessage("¿Estás seguro de que necesitas ayuda? Se enviará una alerta al administrador con tu ubicación actual.")
            .setIcon(android.R.drawable.ic_dialog_alert)
            .setPositiveButton("SÍ, NECESITO AYUDA") { _, _ ->
                guardianService?.sendSosAlert()
                Toast.makeText(this, "Alerta SOS enviada. Ayuda en camino.", Toast.LENGTH_LONG).show()
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }
    
    private fun updateUI() {
        val isPaired = preferencesManager.isPaired
        val hasPermissions = arePermissionsGranted()
        
        if (isPaired) {
            binding.layoutPairing.visibility = View.GONE
            binding.layoutStatus.visibility = View.VISIBLE
            binding.txtDeviceId.text = "Device ID: ${preferencesManager.deviceId}"
            binding.txtServerUrl.text = "Server: ${preferencesManager.serverUrl}"
        } else {
            binding.layoutPairing.visibility = View.VISIBLE
            binding.layoutStatus.visibility = View.GONE
        }
        
        binding.btnRequestPermissions.visibility = if (hasPermissions) View.GONE else View.VISIBLE
        binding.btnScreenCapture.visibility = if (isPaired && hasPermissions && !isScreenCaptureGranted()) View.VISIBLE else View.GONE
    }
    
    private fun arePermissionsGranted(): Boolean {
        val basicPermissions = requiredPermissions.filter { !it.contains("BACKGROUND") }
        return basicPermissions.all {
            ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
        }
    }
    
    private fun isScreenCaptureGranted(): Boolean {
        return getSharedPreferences("careguard_prefs", Context.MODE_PRIVATE)
            .getBoolean(PREFS_KEY_SCREEN_CAPTURE_GRANTED, false)
    }
    
    private fun savePermissionsGranted() {
        getSharedPreferences("careguard_prefs", Context.MODE_PRIVATE)
            .edit()
            .putBoolean(PREFS_KEY_PERMISSIONS_GRANTED, true)
            .apply()
    }
    
    private fun saveScreenCaptureGranted() {
        getSharedPreferences("careguard_prefs", Context.MODE_PRIVATE)
            .edit()
            .putBoolean(PREFS_KEY_SCREEN_CAPTURE_GRANTED, true)
            .apply()
    }
    
    private fun requestAllPermissionsUpfront() {
        if (isRequestingPermissions) return
        isRequestingPermissions = true
        
        val permissionsToRequest = requiredPermissions.filter { 
            !it.contains("BACKGROUND") && 
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        
        if (permissionsToRequest.isNotEmpty()) {
            permissionsLauncher.launch(permissionsToRequest.toTypedArray())
        } else {
            isRequestingPermissions = false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                requestBackgroundLocation()
            } else {
                requestScreenCapturePermission()
            }
        }
    }
    
    private fun requestBackgroundLocation() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) 
                != PackageManager.PERMISSION_GRANTED) {
                AlertDialog.Builder(this)
                    .setTitle("Background Location")
                    .setMessage("For continuous location monitoring, please allow 'All the time' location access in the next screen.")
                    .setPositiveButton("Continue") { _, _ ->
                        backgroundLocationLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                    }
                    .setNegativeButton("Skip") { _, _ ->
                        requestScreenCapturePermission()
                    }
                    .show()
            } else {
                requestScreenCapturePermission()
            }
        }
    }
    
    private fun requestScreenCapturePermission() {
        if (serviceBound || preferencesManager.isPaired) {
            val projectionManager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            AlertDialog.Builder(this)
                .setTitle("Screen Capture Permission")
                .setMessage("To enable screen viewing, please grant screen capture permission in the next screen.")
                .setPositiveButton("Continue") { _, _ ->
                    screenCaptureLauncher.launch(projectionManager.createScreenCaptureIntent())
                }
                .setNegativeButton("Skip") { _, _ ->
                    proceedAfterPermissions()
                }
                .show()
        } else {
            proceedAfterPermissions()
        }
    }
    
    private fun proceedAfterPermissions() {
        updateUI()
        requestBatteryOptimizationExemption()
        handleDeepLink(intent)
    }
    
    private fun requestBatteryOptimizationExemption() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            val packageName = packageName
            
            if (!powerManager.isIgnoringBatteryOptimizations(packageName)) {
                AlertDialog.Builder(this)
                    .setTitle("Optimización de Batería")
                    .setMessage("Para que CareGuard funcione correctamente con la pantalla apagada, necesita estar excluido de la optimización de batería. Esto permite que el servicio siga funcionando en segundo plano.")
                    .setPositiveButton("Configurar") { _, _ ->
                        try {
                            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                                data = Uri.parse("package:$packageName")
                            }
                            startActivity(intent)
                        } catch (e: Exception) {
                            Log.e(TAG, "Error opening battery optimization settings", e)
                            try {
                                val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                                startActivity(intent)
                            } catch (e2: Exception) {
                                Log.e(TAG, "Error opening battery settings", e2)
                                Toast.makeText(this, "Por favor, desactiva la optimización de batería manualmente en Ajustes", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                    .setNegativeButton("Omitir") { _, _ ->
                        Log.d(TAG, "Battery optimization exemption skipped")
                    }
                    .show()
            } else {
                Log.d(TAG, "Battery optimization already disabled for this app")
            }
        }
    }
    
    private fun showPermissionDeniedDialog() {
        AlertDialog.Builder(this)
            .setTitle("Permissions Required")
            .setMessage("This app requires all permissions to function properly. Please grant all permissions in Settings.")
            .setPositiveButton("Open Settings") { _, _ ->
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                intent.data = Uri.fromParts("package", packageName, null)
                startActivity(intent)
            }
            .setNegativeButton("Cancel", null)
            .show()
    }
    
    private fun handleDeepLink(intent: Intent) {
        try {
            val extraServerUrl = intent.getStringExtra("serverUrl")
            val extraToken = intent.getStringExtra("token")
            if (extraServerUrl != null && extraToken != null) {
                Log.d(TAG, "Pairing via Intent extras: token=$extraToken, server=$extraServerUrl")
                pairDevice(extraToken, extraServerUrl)
                return
            }
            
            val data: Uri? = intent.data
            if (data != null && data.path?.startsWith("/pair/") == true) {
                val token = data.lastPathSegment
                val scheme = data.scheme ?: "https"
                val host = data.host ?: return
                val port = if (data.port > 0 && data.port != 443 && data.port != 80) ":${data.port}" else ""
                val serverUrl = "$scheme://$host$port"
                
                if (!token.isNullOrEmpty()) {
                    Log.d(TAG, "Pairing via deep link: token=$token, server=$serverUrl")
                    pairDevice(token, serverUrl)
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error handling deep link", e)
            Toast.makeText(this, "Error al vincular: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }
    
    private fun checkPairingStatus() {
        if (preferencesManager.isPaired) {
            startService()
        }
        updateUI()
    }
    
    fun pairDevice(token: String, serverUrl: String) {
        try {
            Log.d(TAG, "Starting pairing process with token=$token, server=$serverUrl")
            preferencesManager.pairingToken = token
            preferencesManager.serverUrl = serverUrl
            preferencesManager.deviceId = java.util.UUID.randomUUID().toString()
            preferencesManager.isPaired = true
            Log.d(TAG, "Preferences saved, deviceId=${preferencesManager.deviceId}")
            
            if (arePermissionsGranted()) {
                startService()
            } else {
                requestAllPermissionsUpfront()
            }
            
            updateUI()
            Toast.makeText(this, "Dispositivo vinculado correctamente", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Log.e(TAG, "Error pairing device", e)
            Toast.makeText(this, "Error al vincular: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }
    
    private fun startService() {
        try {
            Log.d(TAG, "Starting GuardianService on Android ${Build.VERSION.SDK_INT}")
            
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) 
                    != PackageManager.PERMISSION_GRANTED) {
                    Log.w(TAG, "POST_NOTIFICATIONS permission not granted on Android 13+")
                }
            }
            
            GuardianService.start(this)
            bindService(
                Intent(this, GuardianService::class.java),
                serviceConnection,
                Context.BIND_AUTO_CREATE
            )
            Log.d(TAG, "Service binding initiated successfully")
        } catch (e: Exception) {
            Log.e(TAG, "Error starting service: ${e.javaClass.simpleName} - ${e.message}", e)
            Toast.makeText(this, "Error al iniciar servicio: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }
    
    private fun disconnect() {
        GuardianService.stop(this)
        preferencesManager.clearAll()
        getSharedPreferences("careguard_prefs", Context.MODE_PRIVATE)
            .edit()
            .putBoolean(PREFS_KEY_SCREEN_CAPTURE_GRANTED, false)
            .apply()
        updateUI()
        Toast.makeText(this, "Disconnected", Toast.LENGTH_SHORT).show()
    }
    
    private fun observeConnectionState() {
        guardianService?.let { service ->
            lifecycleScope.launch {
                service.connectionState.collectLatest { state ->
                    runOnUiThread {
                        binding.txtConnectionStatus.text = when (state) {
                            ConnectionState.CONNECTED -> getString(R.string.status_connected)
                            ConnectionState.CONNECTING -> getString(R.string.status_connecting)
                            ConnectionState.RECONNECTING -> getString(R.string.status_connecting)
                            ConnectionState.DISCONNECTED -> getString(R.string.status_disconnected)
                        }
                        
                        binding.statusIndicator.setBackgroundResource(
                            when (state) {
                                ConnectionState.CONNECTED -> R.drawable.status_connected
                                else -> R.drawable.status_disconnected
                            }
                        )
                    }
                }
            }
        }
    }
}
