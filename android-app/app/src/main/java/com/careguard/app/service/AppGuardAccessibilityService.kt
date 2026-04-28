package com.careguard.app.service

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.text.TextUtils
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import com.careguard.app.data.PreferencesManager
import com.careguard.app.lock.LockScreenManager

class AppGuardAccessibilityService : AccessibilityService() {

    companion object {
        private const val TAG = "AppGuardAccessibility"

        fun isEnabled(context: Context): Boolean {
            val expectedComponent = "${context.packageName}/${AppGuardAccessibilityService::class.java.canonicalName}"
            val enabledServices = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ) ?: return false
            val splitter = TextUtils.SimpleStringSplitter(':')
            splitter.setString(enabledServices)
            while (splitter.hasNext()) {
                val component = splitter.next()
                if (component.equals(expectedComponent, ignoreCase = true)) return true
            }
            return false
        }

        fun openAccessibilitySettings(context: Context) {
            val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        }
    }

    private lateinit var preferencesManager: PreferencesManager
    private var lastBlockedPackage: String? = null
    private var lastBlockedAt: Long = 0L

    override fun onServiceConnected() {
        super.onServiceConnected()
        preferencesManager = PreferencesManager(applicationContext)

        serviceInfo = AccessibilityServiceInfo().apply {
            eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
            feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC
            notificationTimeout = 100
            flags = AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS or
                    AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
        }

        Log.d(TAG, "Servicio de accesibilidad conectado y listo")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        if (event.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return

        val packageName = event.packageName?.toString() ?: return
        if (packageName == applicationContext.packageName) return
        if (packageName.startsWith("com.android.systemui")) return

        Log.d(TAG, "Aplicacion abierta: $packageName")

        if (preferencesManager.isLockActive) {
            triggerLockScreen("Bloqueo total activo")
            return
        }

        val prohibited = preferencesManager.prohibitedPackages
        if (prohibited.contains(packageName)) {
            blockProhibitedApp(packageName)
        }
    }

    private fun blockProhibitedApp(packageName: String) {
        val now = System.currentTimeMillis()
        if (packageName == lastBlockedPackage && now - lastBlockedAt < 1500) return
        lastBlockedPackage = packageName
        lastBlockedAt = now

        Log.w(TAG, "App prohibida detectada, expulsando: $packageName")
        performGlobalAction(GLOBAL_ACTION_HOME)
    }

    private fun triggerLockScreen(reason: String) {
        try {
            LockScreenManager.show(applicationContext, reason)
        } catch (e: Exception) {
            Log.e(TAG, "No se pudo mostrar el bloqueo", e)
        }
        performGlobalAction(GLOBAL_ACTION_HOME)
    }

    override fun onInterrupt() {
        Log.d(TAG, "Servicio interrumpido")
    }
}
