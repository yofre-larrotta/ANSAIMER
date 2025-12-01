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
import android.util.Log
import android.view.View
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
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
    }
    
    private lateinit var binding: ActivityMainBinding
    private lateinit var preferencesManager: PreferencesManager
    
    private var guardianService: GuardianService? = null
    private var serviceBound = false
    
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
    }
    
    private val permissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val allGranted = permissions.all { it.value }
        if (allGranted) {
            checkPairingStatus()
        } else {
            Toast.makeText(this, "Some permissions were denied", Toast.LENGTH_SHORT).show()
        }
    }
    
    private val screenCaptureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK && result.data != null) {
            guardianService?.setScreenCapturePermission(result.resultCode, result.data!!)
            Log.d(TAG, "Screen capture permission granted")
        }
    }
    
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        
        preferencesManager = PreferencesManager(this)
        
        setupUI()
        handleDeepLink(intent)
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
            startActivity(Intent(this, PairingActivity::class.java))
        }
        
        binding.btnRequestPermissions.setOnClickListener {
            requestPermissions()
        }
        
        binding.btnScreenCapture.setOnClickListener {
            requestScreenCapturePermission()
        }
        
        binding.btnDisconnect.setOnClickListener {
            disconnect()
        }
        
        updateUI()
    }
    
    private fun updateUI() {
        val isPaired = preferencesManager.isPaired
        val hasPermissions = hasAllPermissions()
        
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
        binding.btnScreenCapture.visibility = if (isPaired && hasPermissions) View.VISIBLE else View.GONE
    }
    
    private fun hasAllPermissions(): Boolean {
        return requiredPermissions.all {
            ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
        }
    }
    
    private fun requestPermissions() {
        val permissionsToRequest = requiredPermissions.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        
        if (permissionsToRequest.isNotEmpty()) {
            permissionsLauncher.launch(permissionsToRequest.toTypedArray())
        } else {
            checkPairingStatus()
        }
    }
    
    private fun requestScreenCapturePermission() {
        val projectionManager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        screenCaptureLauncher.launch(projectionManager.createScreenCaptureIntent())
    }
    
    private fun handleDeepLink(intent: Intent) {
        // Handle Intent extras from PairingActivity
        val extraServerUrl = intent.getStringExtra("serverUrl")
        val extraToken = intent.getStringExtra("token")
        if (extraServerUrl != null && extraToken != null) {
            Log.d(TAG, "Pairing via Intent extras: token=$extraToken, server=$extraServerUrl")
            pairDevice(extraToken, extraServerUrl)
            return
        }
        
        // Handle deep link URI
        val data: Uri? = intent.data
        if (data != null && data.path?.startsWith("/pair/") == true) {
            val token = data.lastPathSegment
            val serverUrl = "${data.scheme}://${data.host}"
            
            if (token != null) {
                Log.d(TAG, "Pairing via deep link: token=$token, server=$serverUrl")
                pairDevice(token, serverUrl)
            }
        }
    }
    
    private fun checkPairingStatus() {
        if (preferencesManager.isPaired) {
            startService()
        }
        updateUI()
    }
    
    fun pairDevice(token: String, serverUrl: String) {
        preferencesManager.pairingToken = token
        preferencesManager.serverUrl = serverUrl
        preferencesManager.deviceId = java.util.UUID.randomUUID().toString()
        preferencesManager.isPaired = true
        
        if (hasAllPermissions()) {
            startService()
        } else {
            requestPermissions()
        }
        
        updateUI()
        Toast.makeText(this, "Device paired successfully!", Toast.LENGTH_SHORT).show()
    }
    
    private fun startService() {
        GuardianService.start(this)
        bindService(
            Intent(this, GuardianService::class.java),
            serviceConnection,
            Context.BIND_AUTO_CREATE
        )
    }
    
    private fun disconnect() {
        GuardianService.stop(this)
        preferencesManager.clearAll()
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
