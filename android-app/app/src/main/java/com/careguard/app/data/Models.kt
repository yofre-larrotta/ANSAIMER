package com.careguard.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class AppInfo(
    val packageName: String,
    val label: String,
    val category: String = "other",
    val isHidden: Boolean = false,
    val notificationsEnabled: Boolean = true
)

@Serializable
data class DeviceInfo(
    val deviceId: String,
    val deviceName: String,
    val deviceModel: String,
    val androidVersion: String,
    val batteryLevel: Int,
    val location: LocationInfo? = null
)

@Serializable
data class LocationInfo(
    val latitude: Double,
    val longitude: Double,
    val accuracy: Float? = null,
    val timestamp: Long = System.currentTimeMillis()
)

@Serializable
data class MediaItem(
    val id: String,
    val uri: String,
    val type: String,
    val name: String,
    val size: Long,
    val dateAdded: Long,
    val thumbnail: String? = null
)

@Serializable
sealed class WebSocketMessage {
    abstract val tipo: String
}

@Serializable
@SerialName("vincular")
data class VincularMessage(
    override val tipo: String = "vincular",
    val token: String,
    val deviceId: String,
    val deviceName: String,
    val deviceModel: String,
    val androidVersion: String
) : WebSocketMessage()

@Serializable
@SerialName("listaDeAplicaciones")
data class ListaDeAplicacionesMessage(
    override val tipo: String = "listaDeAplicaciones",
    val deviceId: String,
    val apps: List<AppInfo>
) : WebSocketMessage()

@Serializable
@SerialName("galeriaSync")
data class GaleriaSyncMessage(
    override val tipo: String = "galeriaSync",
    val deviceId: String,
    val items: List<MediaItem>,
    val total: Int
) : WebSocketMessage()

@Serializable
@SerialName("infoDispositivo")
data class InfoDispositivoMessage(
    override val tipo: String = "infoDispositivo",
    val deviceId: String,
    val batteryLevel: Int,
    val isCharging: Boolean,
    val location: LocationInfo? = null
) : WebSocketMessage()

@Serializable
@SerialName("webrtc_signal")
data class WebRTCSignalMessage(
    override val tipo: String = "webrtc_signal",
    val deviceId: String,
    val sessionId: String,
    val signalType: String,
    val payload: String
) : WebSocketMessage()

@Serializable
data class ServerCommand(
    val action: String,
    val packageName: String? = null,
    val sessionId: String? = null,
    val streamType: String? = null,
    val payload: String? = null
)

@Serializable
data class StreamStartCommand(
    val action: String = "START_STREAM",
    val sessionId: String,
    val streamType: String
)
