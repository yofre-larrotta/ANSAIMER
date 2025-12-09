package com.careguard.app.ui

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.careguard.app.service.GuardianService

class StreamingActivity : AppCompatActivity() {
    companion object {
        private const val TAG = "StreamingActivity"
        const val EXTRA_STREAM_TYPE = "stream_type"
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_CAMERA_FACING = "camera_facing"
        
        @Volatile
        private var instance: StreamingActivity? = null
        
        @Volatile
        var onActivityReady: (() -> Unit)? = null
        
        @Volatile
        var currentCameraFacing: String = "back"
        
        fun isActive(): Boolean = instance != null
        
        fun start(context: Context, streamType: String, sessionId: String, cameraFacing: String = "back") {
            Log.d(TAG, "Starting StreamingActivity for $streamType")
            currentCameraFacing = cameraFacing
            val intent = Intent(context, StreamingActivity::class.java).apply {
                putExtra(EXTRA_STREAM_TYPE, streamType)
                putExtra(EXTRA_SESSION_ID, sessionId)
                putExtra(EXTRA_CAMERA_FACING, cameraFacing)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
                addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION)
            }
            context.startActivity(intent)
        }
        
        fun finishStreaming() {
            instance?.let {
                Log.d(TAG, "Finishing StreamingActivity")
                it.finishAndRemoveTask()
            }
        }
        
        fun switchCamera(facing: String) {
            currentCameraFacing = facing
            instance?.updateCameraIndicator()
        }
    }
    
    private val handler = Handler(Looper.getMainLooper())
    private var guardianService: GuardianService? = null
    private var serviceBound = false
    private var statusIndicator: TextView? = null
    
    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            val binder = service as? GuardianService.LocalBinder
            guardianService = binder?.service
            serviceBound = true
            Log.d(TAG, "Service connected, starting camera from activity context")
            
            triggerCameraStart()
        }
        
        override fun onServiceDisconnected(name: ComponentName?) {
            guardianService = null
            serviceBound = false
        }
    }
    
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        instance = this
        
        Log.d(TAG, "StreamingActivity created - app is now foreground")
        
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }
        
        // Create a minimal UI with streaming status indicator
        val container = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#80000000")) // Semi-transparent dark background
        }
        
        // Status indicator at top
        statusIndicator = TextView(this).apply {
            text = "📹 Transmitiendo cámara..."
            setTextColor(Color.WHITE)
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(32, 16, 32, 16)
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#E53935"))
                cornerRadius = 24f
            }
        }
        
        val indicatorParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            topMargin = 48
        }
        container.addView(statusIndicator, indicatorParams)
        
        // Info text at center
        val infoText = TextView(this).apply {
            text = "CareGuard está transmitiendo.\nNo cierre esta pantalla."
            setTextColor(Color.WHITE)
            textSize = 16f
            gravity = Gravity.CENTER
        }
        val infoParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            gravity = Gravity.CENTER
        }
        container.addView(infoText, infoParams)
        
        setContentView(container)
        
        Intent(this, GuardianService::class.java).also { intent ->
            bindService(intent, serviceConnection, Context.BIND_AUTO_CREATE)
        }
    }
    
    private fun updateCameraIndicator() {
        handler.post {
            val cameraName = if (currentCameraFacing == "front") "frontal" else "trasera"
            statusIndicator?.text = "📹 Transmitiendo cámara $cameraName..."
        }
    }
    
    override fun onResume() {
        super.onResume()
        Log.d(TAG, "StreamingActivity onResume - camera access should now be allowed")
        onActivityReady?.invoke()
        onActivityReady = null
    }
    
    private fun triggerCameraStart() {
        val streamType = intent.getStringExtra(EXTRA_STREAM_TYPE) ?: "camera"
        val sessionId = intent.getStringExtra(EXTRA_SESSION_ID) ?: ""
        val cameraFacing = intent.getStringExtra(EXTRA_CAMERA_FACING) ?: "back"
        
        Log.d(TAG, "Triggering camera start: type=$streamType, session=$sessionId, facing=$cameraFacing")
        
        // Small delay to ensure activity is fully in foreground before starting camera
        handler.postDelayed({
            Log.d(TAG, "Now starting camera after foreground delay")
            guardianService?.startCameraStreamFromActivity(sessionId, cameraFacing)
            // NOTE: We do NOT move to background - Android 14+ requires foreground activity for camera access
            // The activity will stay in foreground with a transparent/minimal UI during streaming
            Log.d(TAG, "StreamingActivity staying in foreground for continuous camera access")
        }, 500) // Wait 500ms for activity to be fully foreground
    }
    
    override fun onDestroy() {
        super.onDestroy()
        if (serviceBound) {
            unbindService(serviceConnection)
            serviceBound = false
        }
        instance = null
        Log.d(TAG, "StreamingActivity destroyed")
    }
}
