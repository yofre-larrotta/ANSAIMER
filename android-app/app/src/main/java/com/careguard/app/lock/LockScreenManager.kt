package com.careguard.app.lock

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import com.careguard.app.R

/**
 * Maneja una superposicion de pantalla completa que cubre todas las apps.
 * Se usa para "tiempo agotado" o bloqueo total ordenado por el cuidador.
 *
 * Requiere el permiso SYSTEM_ALERT_WINDOW (manualmente concedido por el usuario).
 */
object LockScreenManager {

    private const val TAG = "LockScreenManager"
    private var overlayView: View? = null
    private val mainHandler = Handler(Looper.getMainLooper())

    fun canDrawOverlays(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(context)
        } else true
    }

    fun requestOverlayPermission(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${context.packageName}")
            ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            context.startActivity(intent)
        }
    }

    @SuppressLint("InflateParams")
    fun show(context: Context, message: String = "Tiempo agotado") {
        mainHandler.post {
            if (overlayView != null) {
                Log.d(TAG, "Overlay ya visible, actualizando mensaje")
                overlayView?.findViewById<android.widget.TextView>(R.id.lockMessage)?.text = message
                return@post
            }

            if (!canDrawOverlays(context)) {
                Log.e(TAG, "No hay permiso de superposicion (SYSTEM_ALERT_WINDOW)")
                return@post
            }

            try {
                val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
                val inflater = LayoutInflater.from(context)
                val view = inflater.inflate(R.layout.overlay_lock_screen, null)
                view.findViewById<android.widget.TextView>(R.id.lockMessage)?.text = message

                view.isFocusableInTouchMode = true
                view.requestFocus()
                view.setOnKeyListener { _, keyCode, event ->
                    if (event.action == KeyEvent.ACTION_DOWN &&
                        (keyCode == KeyEvent.KEYCODE_BACK ||
                                keyCode == KeyEvent.KEYCODE_HOME ||
                                keyCode == KeyEvent.KEYCODE_APP_SWITCH)
                    ) {
                        Log.d(TAG, "Tecla bloqueada: $keyCode")
                        true
                    } else false
                }

                val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                } else {
                    @Suppress("DEPRECATION")
                    WindowManager.LayoutParams.TYPE_SYSTEM_ALERT
                }

                val params = WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.MATCH_PARENT,
                    type,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv() and (
                        WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
                        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                        WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                        WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                    ),
                    PixelFormat.TRANSLUCENT
                ).apply {
                    gravity = Gravity.TOP or Gravity.START
                    x = 0
                    y = 0
                }

                windowManager.addView(view, params)
                overlayView = view
                Log.d(TAG, "Overlay mostrado: $message")
            } catch (e: Exception) {
                Log.e(TAG, "Error mostrando overlay", e)
            }
        }
    }

    fun hide(context: Context) {
        mainHandler.post {
            val view = overlayView ?: return@post
            try {
                val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
                windowManager.removeView(view)
                Log.d(TAG, "Overlay removido")
            } catch (e: Exception) {
                Log.e(TAG, "Error removiendo overlay", e)
            } finally {
                overlayView = null
            }
        }
    }

    fun isShowing(): Boolean = overlayView != null
}
