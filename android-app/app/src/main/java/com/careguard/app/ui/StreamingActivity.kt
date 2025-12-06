package com.careguard.app.ui

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.WindowManager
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
        
        fun isActive(): Boolean = instance != null
        
        fun start(context: Context, streamType: String, sessionId: String, cameraFacing: String = "back") {
            Log.d(TAG, "Starting StreamingActivity for $streamType")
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
    }
    
    private val handler = Handler(Looper.getMainLooper())
    private var guardianService: GuardianService? = null
    private var serviceBound = false
    
    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            val binder = service as? GuardianService.LocalBinder
            guardianService = binder?.getService()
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
        
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_FULLSCREEN or
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        )
        
        val view = View(this).apply {
            setBackgroundColor(0x00000000)
        }
        setContentView(view)
        
        Intent(this, GuardianService::class.java).also { intent ->
            bindService(intent, serviceConnection, Context.BIND_AUTO_CREATE)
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
            
            // Move to background after camera has time to initialize and start sending frames
            handler.postDelayed({
                Log.d(TAG, "Moving activity to background after camera started")
                moveTaskToBack(true)
            }, 3000) // Wait 3 seconds for camera to initialize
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
