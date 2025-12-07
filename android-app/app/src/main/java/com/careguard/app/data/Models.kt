package com.careguard.app.data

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
data class VincularMessage(
    val tipo: String = "vincular",
    val token: String,
    val deviceId: String,
    val deviceName: String,
    val deviceModel: String,
    val androidVersion: String
)

@Serializable
data class ListaDeAplicacionesMessage(
    val tipo: String = "listaDeAplicaciones",
    val deviceId: String,
    val apps: List<AppInfo>
)

@Serializable
data class GaleriaSyncMessage(
    val tipo: String = "galeriaSync",
    val deviceId: String,
    val items: List<MediaItem>,
    val total: Int
)

@Serializable
data class InfoDispositivoMessage(
    val tipo: String = "infoDispositivo",
    val deviceId: String,
    val batteryLevel: Int,
    val isCharging: Boolean,
    val location: LocationInfo? = null
)

@Serializable
data class WebRTCSignalMessage(
    val tipo: String = "webrtc_signal",
    val deviceId: String,
    val sessionId: String,
    val signalType: String,
    val payload: String
)

@Serializable
data class ServerCommand(
    val action: String,
    val packageName: String? = null,
    val sessionId: String? = null,
    val streamType: String? = null,
    val payload: String? = null,
    val cameraFacing: String? = null,
    val filePath: String? = null
)

@Serializable
data class StreamStartCommand(
    val action: String = "START_STREAM",
    val sessionId: String,
    val streamType: String
)

@Serializable
data class StreamFrameMessage(
    val tipo: String = "streamFrame",
    val deviceId: String,
    val sessionId: String,
    val frameData: String,
    val streamType: String
)

@Serializable
data class SosAlertMessage(
    val tipo: String = "sosAlert",
    val deviceId: String,
    val location: LocationInfo? = null,
    val message: String? = null
)
