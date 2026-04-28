package com.careguard.app.data

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

class PreferencesManager(context: Context) {
    
    companion object {
        private const val TAG = "PreferencesManager"
        private const val PREFS_NAME = "careguard_prefs"
        private const val FALLBACK_PREFS_NAME = "careguard_prefs_fallback"
        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_PAIRED = "is_paired"
        private const val KEY_PAIRING_TOKEN = "pairing_token"
        private const val KEY_APP_HIDDEN = "is_app_hidden"
        private const val KEY_PROHIBITED_PACKAGES = "prohibited_packages"
        private const val KEY_LOCK_ACTIVE = "lock_active"
        private const val KEY_FCM_TOKEN = "fcm_token"
    }
    
    private val prefs: SharedPreferences = try {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        
        EncryptedSharedPreferences.create(
            context,
            PREFS_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    } catch (e: Exception) {
        Log.e(TAG, "Failed to create encrypted prefs, using fallback", e)
        context.getSharedPreferences(FALLBACK_PREFS_NAME, Context.MODE_PRIVATE)
    }
    
    var deviceId: String?
        get() = prefs.getString(KEY_DEVICE_ID, null)
        set(value) = prefs.edit().putString(KEY_DEVICE_ID, value).apply()
    
    var serverUrl: String?
        get() = prefs.getString(KEY_SERVER_URL, null)
        set(value) = prefs.edit().putString(KEY_SERVER_URL, value).apply()
    
    var isPaired: Boolean
        get() = prefs.getBoolean(KEY_PAIRED, false)
        set(value) = prefs.edit().putBoolean(KEY_PAIRED, value).apply()
    
    var pairingToken: String?
        get() = prefs.getString(KEY_PAIRING_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_PAIRING_TOKEN, value).apply()
    
    var isAppHidden: Boolean
        get() = prefs.getBoolean(KEY_APP_HIDDEN, false)
        set(value) = prefs.edit().putBoolean(KEY_APP_HIDDEN, value).apply()

    /** Lista de paquetes que el AccessibilityService debe bloquear (forzar HOME). */
    var prohibitedPackages: Set<String>
        get() = prefs.getStringSet(KEY_PROHIBITED_PACKAGES, emptySet()) ?: emptySet()
        set(value) = prefs.edit().putStringSet(KEY_PROHIBITED_PACKAGES, value).apply()

    /** Si esta activo, la app debe mantener la pantalla de bloqueo encima de todo. */
    var isLockActive: Boolean
        get() = prefs.getBoolean(KEY_LOCK_ACTIVE, false)
        set(value) = prefs.edit().putBoolean(KEY_LOCK_ACTIVE, value).apply()

    /** Token de Firebase Cloud Messaging para recibir comandos remotos. */
    var fcmToken: String?
        get() = prefs.getString(KEY_FCM_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_FCM_TOKEN, value).apply()
    
    fun clearAll() {
        prefs.edit().clear().apply()
    }
}
