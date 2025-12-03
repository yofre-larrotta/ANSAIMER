package com.careguard.app.ui

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.careguard.app.databinding.ActivityPairingBinding
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanIntentResult
import com.journeyapps.barcodescanner.ScanOptions
import java.net.URI

class PairingActivity : AppCompatActivity() {
    
    private lateinit var binding: ActivityPairingBinding
    
    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            launchQrScanner()
        } else {
            Toast.makeText(this, "Camera permission required for QR scanning", Toast.LENGTH_SHORT).show()
        }
    }
    
    private val qrScannerLauncher = registerForActivityResult(ScanContract()) { result: ScanIntentResult ->
        if (result.contents != null) {
            handleScannedUrl(result.contents)
        }
    }
    
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityPairingBinding.inflate(layoutInflater)
        setContentView(binding.root)
        
        setupUI()
    }
    
    private fun setupUI() {
        binding.btnScanQr.setOnClickListener {
            checkCameraPermissionAndScan()
        }
        
        binding.btnConnect.setOnClickListener {
            val serverUrl = binding.editServerUrl.text.toString().trim()
            val token = binding.editPairingCode.text.toString().trim()
            
            if (serverUrl.isNotEmpty() && token.isNotEmpty()) {
                pairWithToken(serverUrl, token)
            } else {
                Toast.makeText(this, "Please enter server URL and pairing code", Toast.LENGTH_SHORT).show()
            }
        }
        
        binding.btnBack.setOnClickListener {
            finish()
        }
    }
    
    private fun checkCameraPermissionAndScan() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) 
            == PackageManager.PERMISSION_GRANTED) {
            launchQrScanner()
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }
    
    private fun launchQrScanner() {
        val options = ScanOptions().apply {
            setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            setPrompt("Scan the QR code from the web panel")
            setCameraId(0)
            setBeepEnabled(true)
            setBarcodeImageEnabled(false)
            setOrientationLocked(true)
        }
        qrScannerLauncher.launch(options)
    }
    
    private fun handleScannedUrl(url: String) {
        try {
            val uri = URI(url)
            val path = uri.path ?: ""
            
            if (path.startsWith("/pair/")) {
                val token = path.substringAfterLast("/")
                
                val scheme = uri.scheme ?: "https"
                val host = uri.host ?: ""
                val port = uri.port
                
                val serverUrl = if (port > 0 && port != 443 && port != 80) {
                    "$scheme://$host:$port"
                } else {
                    "$scheme://$host"
                }
                
                if (host.isNotEmpty() && token.isNotEmpty()) {
                    pairWithToken(serverUrl, token)
                } else {
                    Toast.makeText(this, "Código QR inválido", Toast.LENGTH_SHORT).show()
                }
            } else {
                Toast.makeText(this, "Formato de código QR inválido", Toast.LENGTH_SHORT).show()
            }
        } catch (e: Exception) {
            android.util.Log.e("PairingActivity", "Error parsing QR code: $url", e)
            Toast.makeText(this, "Error al leer el código QR", Toast.LENGTH_SHORT).show()
        }
    }
    
    private fun pairWithToken(serverUrl: String, token: String) {
        (applicationContext as? android.app.Application)?.let {
            val intent = android.content.Intent(this, MainActivity::class.java).apply {
                putExtra("serverUrl", serverUrl)
                putExtra("token", token)
                flags = android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP or 
                        android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            
            startActivity(intent)
            finish()
        }
    }
}
