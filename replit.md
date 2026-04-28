# CareGuard - Alzheimer Care Panel

## Overview

CareGuard is a comprehensive parental control system designed to monitor and manage Android devices for elderly care, specifically for persons with Alzheimer's. The system provides real-time monitoring capabilities including:

1. **Web Panel (React/TypeScript)** - A modern web dashboard for real-time device monitoring
2. **Node.js WebSocket Server (Express)** - Backend managing bidirectional communication
3. **Android Application (Kotlin)** - Client agent running on monitored devices

## Key Features

### Device Management
- **QR Code Pairing** - Connect devices by scanning a QR code or opening a link
- **Real-time Status** - View device connection status, battery level, and location
- **App Control** - Hide/show apps and control notifications
- **Device Reconnection** - Request device to reconnect from admin panel
- **Device Deletion** - Remove disconnected devices with cascading data cleanup
- **Health Indicators** - Battery level with color-coded icons, last seen time

### Connection Reliability
- **Exponential Backoff** - Android app uses exponential backoff for reconnections (1s to 30s max, 1.5x multiplier)
- **Auto-Reconnection** - Devices automatically reconnect when connection is lost
- **Reconnection Confirmation** - Device sends confirmation when successfully reconnected
- **Force Reconnect** - Admin can force connected devices to reconnect; offline devices will auto-reconnect when internet is available
- **Health Check Watchdog** - Monitors connection liveness via ping/pong; auto-reconnects if no activity detected
- **Connection Monitor** - Background task every 15s checks connection state and forces reconnect if needed
- **Network State Tracking** - Monitors Android network capabilities for immediate reconnection on network change
- **ICE Restart** - WebRTC automatically attempts ICE restart on disconnection (up to 3 attempts)
- **ICE Candidate Buffering** - Web panel buffers ICE candidates arriving before remote description is set
- **Chunked Gallery Sync** - Gallery items sent in chunks of 10 to avoid WebSocket payload limits
- **SOS Retry** - SOS alerts retry automatically if initial send fails
- **Camera Freeze Recovery** - Camera automatically restarts capture if frozen

### Real-time Monitoring
- **Screen Viewing** - See the device screen in real-time (JPEG-over-WebSocket)
- **Camera Access** - View through the device camera using WebRTC (with audio)
  - Supports front/back camera switching
  - Uses Camera2 API with Camera1 fallback
  - Includes automatic audio track for environment listening
- **Microphone Access** - Listen to the device surroundings via WebRTC
- **Gallery Access** - View photos stored on the device

### Streaming Architecture
- **Stream Acknowledgments**: Device sends `streamAck` messages at each step (parsed → received → starting/launching/fallback) for diagnostics
- **Camera Fallback**: If WebRTC/StreamingActivity fails within 3s, automatically falls back to JPEG-over-WebSocket via StreamingManager
- **Server Timeout**: If no streamAck received within 15s, server broadcasts error to web panel
- **Camera Streaming**: Uses WebRTC with org.webrtc library for stability
  - Automatic bandwidth adaptation and congestion control
  - Built-in reconnection handling via ICE
  - Combined video + audio stream
- **Screen Streaming**: Uses JPEG-over-WebSocket (Android MediaProjection limitation)
- **Microphone Streaming**: Uses WebRTC audio-only stream

### Activity Logging
- All actions are logged with timestamps
- Filter logs by type (info, warning, success, error)
- Real-time log streaming via WebSocket

## User Preferences

Preferred communication style: Simple, everyday language (Spanish).

## System Architecture

### Frontend Architecture

**Technology Stack:**
- **Framework:** React 18 with TypeScript and Vite
- **UI Library:** Shadcn/ui components built on Radix UI primitives
- **Styling:** Tailwind CSS
- **State Management:** TanStack Query (React Query)
- **Routing:** Wouter
- **Real-time Communication:** Native WebSocket API

**Pages:**
- `/` - Dashboard with quick actions and device management
- `/pairing` - QR code generation for device pairing
- `/gallery/:deviceId` - Photo gallery from device
- `/stream/:deviceId` - Live streaming (screen, camera, microphone)

### Backend Architecture

**Technology Stack:**
- **Runtime:** Node.js with TypeScript
- **Framework:** Express.js
- **WebSocket:** `ws` library
- **Database:** PostgreSQL with Drizzle ORM
- **QR Code:** `qrcode` library

**API Endpoints:**

Pairing:
- `POST /api/pairing/generate` - Generate QR code and pairing token
- `GET /api/pairing/validate/:token` - Validate pairing token

Devices:
- `GET /api/devices` - List all devices
- `GET /api/devices/:deviceId/apps` - Get apps for device
- `PATCH /api/devices/:deviceId/apps/:packageName` - Update app settings

Gallery:
- `GET /api/devices/:deviceId/gallery` - Get media assets
- `POST /api/devices/:deviceId/gallery/sync` - Request gallery sync

Logs:
- `GET /api/logs` - Get activity logs

**WebSocket Message Types:**

From Android Device:
- `listaDeAplicaciones` - Send installed apps list
- `vincular` - Pair device with token
- `galeriaSync` - Send gallery items
- `infoDispositivo` - Update device info (battery, location)
- `webrtc_signal` - WebRTC signaling for streaming

From Web Panel:
- `webPanel` - Register as web panel client
- `comando` - Send command to device
- `iniciarStreaming` - Start streaming session
- `detenerStreaming` - Stop streaming session
- `reconectar` - Request device reconnection
- `cambiarCamara` - Switch between front/back camera

Commands to Android:
- `OCULTAR_APP` - Hide app from launcher
- `MOSTRAR_APP` - Show app in launcher
- `OCULTAR_NOTIFICACIONES` - Disable app notifications
- `MOSTRAR_NOTIFICACIONES` - Enable app notifications
- `SYNC_GALLERY` - Request gallery sync

### Database Schema

1. **users** - User authentication
2. **devices** - Connected Android devices (deviceId, deviceName, deviceModel, androidVersion, batteryLevel, location)
3. **apps** - Installed applications per device
4. **activityLogs** - Activity history
5. **pairingTokens** - Device pairing tokens (single-use, expires in 15 min)
6. **mediaAssets** - Gallery items from devices
7. **streamSessions** - Streaming session management

## Android App Integration

The Android app must implement:

1. **WebSocket Connection** - Connect to `/ws` endpoint
2. **Device Registration** - Send `vincular` or `listaDeAplicaciones` on connect
3. **Command Handler** - Listen for app control commands
4. **Gallery Sync** - Respond to `SYNC_GALLERY` command
5. **Streaming** - Implement WebRTC for screen/camera/mic sharing
6. **Device Info** - Send battery and location updates

### Required Android Permissions
- INTERNET
- FOREGROUND_SERVICE (+ DATA_SYNC, SPECIAL_USE)
- RECEIVE_BOOT_COMPLETED
- RECORD_AUDIO
- CAMERA
- READ_MEDIA_IMAGES
- ACCESS_FINE_LOCATION
- SYSTEM_ALERT_WINDOW (pantalla de bloqueo)
- REQUEST_IGNORE_BATTERY_OPTIMIZATIONS (mantener app activa)
- BIND_ACCESSIBILITY_SERVICE (concedido por el usuario en Ajustes)

### Advanced Control Modules

**1. App Spy (AccessibilityService)** - `service/AppGuardAccessibilityService.kt`
- Listens to `TYPE_WINDOW_STATE_CHANGED` to detect every app the user opens
- Logs the opened package name to Logcat
- Compares against `prohibitedPackages` stored in `PreferencesManager`
- If prohibited, executes `performGlobalAction(GLOBAL_ACTION_HOME)` to expel the user
- Also enforces `isLockActive` flag (kicks back to home if lock is active)
- User must enable in: Ajustes → Accesibilidad → CareGuard

**2. Remote Control (Firebase Cloud Messaging)** - `service/CareGuardFirebaseService.kt`
- Receives data messages with key `"comando"` from the caregiver's panel
- Saves state to `PreferencesManager` (lock active, prohibited apps, etc.)
- Supported commands: `bloqueo_total`, `desbloquear`, `agregar_app:<pkg>`, `quitar_app:<pkg>`
- Requires `google-services.json` in `android-app/app/` and Firebase deps enabled in `build.gradle.kts`
- Until Firebase is configured, `handleCommand()` can still be invoked from WebSocket flow

**3. Lock Screen Overlay** - `lock/LockScreenManager.kt`
- Uses `WindowManager` + `TYPE_APPLICATION_OVERLAY` to draw a full-screen view above all apps
- Shows "Tiempo agotado" message and instructions to contact caregiver
- Blocks BACK, HOME, and APP_SWITCH key events
- Requires `SYSTEM_ALERT_WINDOW` permission (manually granted)
- Layout: `res/layout/overlay_lock_screen.xml`

**4. Battery Optimization Bypass** - `util/BatteryOptimizationHelper.kt`
- `isIgnoringBatteryOptimizations()` checks if CareGuard is in the battery whitelist
- `requestIgnoreBatteryOptimizations()` opens the system dialog to whitelist the app
- Falls back to general battery settings if direct dialog is unavailable
- Critical for keeping WebSocket and Accessibility services alive on Doze mode

## External Dependencies

### Core
- @neondatabase/serverless - PostgreSQL driver
- drizzle-orm - Type-safe ORM
- express - Web server
- ws - WebSocket
- qrcode - QR code generation
- nanoid - Token generation

### UI
- @radix-ui/react-* - Accessible UI primitives
- tailwindcss - Styling
- lucide-react - Icons
- framer-motion - Animations

### State & Data
- @tanstack/react-query - Data fetching
- zod - Validation
- drizzle-zod - Schema generation
