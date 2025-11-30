# CareGuard Android App

Android companion app for the CareGuard Alzheimer Care Panel.

## Features

- **QR Code Pairing**: Easily connect to the web panel by scanning a QR code
- **Real-time Monitoring**: Stream camera, microphone, and screen to the web panel
- **Gallery Sync**: Share photos from the device with the caregiver
- **Location Tracking**: Send location updates for safety monitoring
- **Battery Status**: Monitor device battery level remotely
- **Background Service**: Maintains connection even when app is closed

## Requirements

- Android 8.0 (API 26) or higher
- Camera permission for video streaming
- Microphone permission for audio streaming
- Location permission for tracking
- Storage permission for gallery access
- Notification permission for background service

## Building

1. Open the `android-app` folder in Android Studio
2. Sync Gradle files
3. Build and run on your device

## Setup

1. Open the web panel and go to "Add Device"
2. A QR code will be displayed
3. Open CareGuard app on the Android device
4. Tap "Scan QR Code" and scan the code from the web panel
5. Grant all required permissions when prompted
6. The device will connect automatically

## Permissions

The app requires the following permissions:

| Permission | Purpose |
|------------|---------|
| CAMERA | Video streaming to web panel |
| RECORD_AUDIO | Audio streaming to web panel |
| ACCESS_FINE_LOCATION | Location tracking for safety |
| READ_MEDIA_IMAGES | Gallery sync feature |
| POST_NOTIFICATIONS | Background service notification |
| FOREGROUND_SERVICE | Keep connection active |

## Architecture

- **WebSocketManager**: Handles connection to the web panel server
- **WebRTCManager**: Manages video/audio streaming via WebRTC
- **GuardianService**: Foreground service that maintains connection
- **PreferencesManager**: Secure storage for pairing credentials

## WebSocket Messages

### Sent to Server
- `vincular`: Initial pairing with token
- `listaDeAplicaciones`: List of installed apps
- `galeriaSync`: Gallery items sync
- `infoDispositivo`: Battery and location updates
- `webrtc_signal`: WebRTC signaling

### Received from Server
- `SYNC_GALLERY`: Request gallery sync
- `START_STREAM`: Start camera/mic/screen stream
- `STOP_STREAM`: Stop active stream
- `OCULTAR_APP` / `MOSTRAR_APP`: App visibility control
- `webrtc_signal`: WebRTC signaling (answer, ICE candidates)

## Security

- Pairing tokens are stored in encrypted shared preferences
- WebSocket connection uses WSS (secure WebSocket)
- Screen capture requires explicit user consent via MediaProjection API
