package com.careguard.app.service

import android.content.Context
import android.content.Intent
import android.util.Log
import com.careguard.app.data.PreferencesManager
import com.careguard.app.lock.LockScreenManager

/**
 * Servicio de Firebase Cloud Messaging (FCM) para recibir comandos remotos del cuidador.
 *
 * IMPORTANTE: Para activarlo se necesita:
 *   1. Agregar el archivo google-services.json en android-app/app/
 *   2. Activar las dependencias de Firebase en build.gradle.kts (ver comentarios alli)
 *   3. Cambiar la herencia de "Any()" a "FirebaseMessagingService()" y descomentar imports
 *
 * Mientras tanto la clase queda inactiva pero la logica de comandos esta lista.
 *
 * Comandos esperados (clave "comando" en data del mensaje):
 *   - "bloqueo_total"      -> activa el bloqueo permanente
 *   - "desbloquear"        -> desactiva el bloqueo
 *   - "agregar_app:<pkg>"  -> agrega una app a la lista de prohibidas
 *   - "quitar_app:<pkg>"   -> remueve una app de la lista de prohibidas
 */
class CareGuardFirebaseService /* : FirebaseMessagingService() */ {

    companion object {
        private const val TAG = "CareGuardFCM"

        /**
         * Procesa un comando recibido (desde FCM, WebSocket o cualquier otra fuente).
         * Centraliza la logica para que sea reutilizable.
         */
        fun handleCommand(context: Context, comando: String) {
            val prefs = PreferencesManager(context)
            Log.d(TAG, "Procesando comando remoto: $comando")

            when {
                comando == "bloqueo_total" -> {
                    prefs.isLockActive = true
                    LockScreenManager.show(context, "Bloqueo total activado por el cuidador")
                }
                comando == "desbloquear" -> {
                    prefs.isLockActive = false
                    LockScreenManager.hide(context)
                }
                comando.startsWith("agregar_app:") -> {
                    val pkg = comando.removePrefix("agregar_app:").trim()
                    if (pkg.isNotEmpty()) {
                        val current = prefs.prohibitedPackages.toMutableSet()
                        current.add(pkg)
                        prefs.prohibitedPackages = current
                        Log.d(TAG, "App agregada a prohibidas: $pkg")
                    }
                }
                comando.startsWith("quitar_app:") -> {
                    val pkg = comando.removePrefix("quitar_app:").trim()
                    if (pkg.isNotEmpty()) {
                        val current = prefs.prohibitedPackages.toMutableSet()
                        current.remove(pkg)
                        prefs.prohibitedPackages = current
                        Log.d(TAG, "App removida de prohibidas: $pkg")
                    }
                }
                else -> {
                    Log.w(TAG, "Comando desconocido: $comando")
                }
            }
        }
    }

    /*
    // Una vez activado Firebase, descomenta este bloque:

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Log.d(TAG, "Nuevo token FCM: $token")
        PreferencesManager(applicationContext).fcmToken = token
        // TODO: enviar token al servidor via WebSocket para que pueda recibir comandos
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val data = message.data
        Log.d(TAG, "Mensaje FCM recibido: $data")

        val comando = data["comando"]
        if (!comando.isNullOrBlank()) {
            handleCommand(applicationContext, comando)
        }
    }
    */
}
