package com.careguard.app.webrtc

import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjection
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.careguard.app.websocket.WebSocketManager
import org.webrtc.*
import java.util.UUID
import org.webrtc.Camera1Enumerator
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

class WebRTCManager(
    private val context: Context,
    private val webSocketManager: WebSocketManager
) {
    companion object {
        private const val TAG = "WebRTCManager"
        private val ICE_SERVERS = listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun2.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun3.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun4.l.google.com:19302").createIceServer()
        )
        private const val VIDEO_WIDTH = 640
        private const val VIDEO_HEIGHT = 480
        private const val VIDEO_FPS = 24
        private const val MAX_ICE_RESTART_ATTEMPTS = 3
    }
    
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var peerConnection: PeerConnection? = null
    private var eglBase: EglBase? = null
    
    private var videoCapturer: CameraVideoCapturer? = null
    private var videoSource: VideoSource? = null
    private var localVideoTrack: VideoTrack? = null
    private var surfaceTextureHelper: SurfaceTextureHelper? = null
    
    private var audioSource: AudioSource? = null
    private var localAudioTrack: AudioTrack? = null
    
    private var screenCapturer: ScreenCapturerAndroid? = null
    
    private var currentSessionId: String? = null
    private var currentStreamType: String? = null
    private var currentCameraFacing: String = "back"
    
    private val isInitialized = AtomicBoolean(false)
    private val isStreaming = AtomicBoolean(false)
    private val iceRestartCount = AtomicInteger(0)
    private val mainHandler = Handler(Looper.getMainLooper())
    
    private var camera2Enumerator: Camera2Enumerator? = null
    
    fun initialize() {
        if (isInitialized.get()) {
            Log.d(TAG, "WebRTC already initialized")
            return
        }
        
        Log.d(TAG, "Initializing WebRTC")
        
        try {
            eglBase = EglBase.create()
            
            val options = PeerConnectionFactory.InitializationOptions.builder(context)
                .setEnableInternalTracer(false)
                .createInitializationOptions()
            
            PeerConnectionFactory.initialize(options)
            
            val encoderFactory = DefaultVideoEncoderFactory(
                eglBase!!.eglBaseContext,
                true,
                true
            )
            
            val decoderFactory = DefaultVideoDecoderFactory(eglBase!!.eglBaseContext)
            
            peerConnectionFactory = PeerConnectionFactory.builder()
                .setVideoEncoderFactory(encoderFactory)
                .setVideoDecoderFactory(decoderFactory)
                .setOptions(PeerConnectionFactory.Options().apply {
                    disableEncryption = false
                    disableNetworkMonitor = false
                })
                .createPeerConnectionFactory()
            
            camera2Enumerator = Camera2Enumerator(context)
            
            isInitialized.set(true)
            Log.d(TAG, "WebRTC initialized successfully")
        } catch (e: Exception) {
            Log.e(TAG, "Failed to initialize WebRTC", e)
        }
    }
    
    fun startCameraStream(sessionId: String, cameraFacing: String = "back") {
        Log.d(TAG, "Starting camera stream for session: $sessionId, facing: $cameraFacing")
        
        if (!isInitialized.get()) {
            initialize()
        }
        
        if (isStreaming.get()) {
            Log.d(TAG, "Already streaming, stopping first")
            stopStream()
        }
        
        currentSessionId = sessionId
        currentStreamType = "camera"
        currentCameraFacing = cameraFacing
        iceRestartCount.set(0)
        
        try {
            createPeerConnection()
            startCameraCapture(cameraFacing)
            
            localVideoTrack = peerConnectionFactory!!.createVideoTrack(
                "camera_${UUID.randomUUID()}",
                videoSource
            )
            localVideoTrack?.setEnabled(true)
            
            val audioConstraints = MediaConstraints().apply {
                mandatory.add(MediaConstraints.KeyValuePair("googEchoCancellation", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("googNoiseSuppression", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("googAutoGainControl", "true"))
            }
            audioSource = peerConnectionFactory!!.createAudioSource(audioConstraints)
            localAudioTrack = peerConnectionFactory!!.createAudioTrack(
                "audio_${UUID.randomUUID()}",
                audioSource
            )
            localAudioTrack?.setEnabled(true)
            
            peerConnection?.addTrack(localVideoTrack, listOf("camera-stream"))
            peerConnection?.addTrack(localAudioTrack, listOf("camera-stream"))
            
            isStreaming.set(true)
            createOffer()
            
            Log.d(TAG, "Camera stream started successfully with audio")
        } catch (e: Exception) {
            Log.e(TAG, "Error starting camera stream", e)
            isStreaming.set(false)
            stopCameraOnly()
            webSocketManager.sendStreamError(sessionId, "Error iniciando cámara: ${e.message}")
        }
    }
    
    private fun startCameraCapture(cameraFacing: String) {
        Log.d(TAG, "Starting camera capture with facing: $cameraFacing")
        
        surfaceTextureHelper = SurfaceTextureHelper.create(
            "CameraCaptureThread",
            eglBase!!.eglBaseContext
        )
        
        videoCapturer = createCameraCapturer(cameraFacing)
        if (videoCapturer == null) {
            throw Exception("No camera available for facing: $cameraFacing")
        }
        
        videoSource = peerConnectionFactory!!.createVideoSource(false)
        
        videoCapturer!!.initialize(
            surfaceTextureHelper,
            context,
            videoSource!!.capturerObserver
        )
        
        videoCapturer!!.startCapture(VIDEO_WIDTH, VIDEO_HEIGHT, VIDEO_FPS)
        Log.d(TAG, "Camera capture started at ${VIDEO_WIDTH}x${VIDEO_HEIGHT}@${VIDEO_FPS}fps")
    }
    
    fun switchCamera(cameraFacing: String) {
        Log.d(TAG, "Switching camera to: $cameraFacing")
        
        if (!isStreaming.get() || currentStreamType != "camera") {
            Log.w(TAG, "Not streaming camera, cannot switch")
            return
        }
        
        val wantFront = cameraFacing == "front"
        val enumerator = camera2Enumerator ?: Camera2Enumerator(context)
        
        val targetDevice = enumerator.deviceNames.find { deviceName ->
            enumerator.isFrontFacing(deviceName) == wantFront
        }
        
        if (targetDevice == null) {
            Log.w(TAG, "No camera found for facing: $cameraFacing")
            webSocketManager.sendStreamError(currentSessionId ?: "", "No se encontró cámara $cameraFacing")
            return
        }
        
        currentCameraFacing = cameraFacing
        
        videoCapturer?.let { capturer ->
            try {
                capturer.switchCamera(object : CameraVideoCapturer.CameraSwitchHandler {
                    override fun onCameraSwitchDone(isFrontCamera: Boolean) {
                        val actualFacing = if (isFrontCamera) "front" else "back"
                        Log.d(TAG, "Camera switched successfully to: $actualFacing")
                        currentCameraFacing = actualFacing
                    }
                    
                    override fun onCameraSwitchError(errorDescription: String?) {
                        Log.e(TAG, "Camera switch error: $errorDescription")
                        webSocketManager.sendStreamError(currentSessionId ?: "", "Error cambiando cámara: $errorDescription")
                    }
                }, targetDevice)
            } catch (e: Exception) {
                Log.e(TAG, "Error switching camera", e)
            }
        }
    }
    
    fun startMicrophoneStream(sessionId: String) {
        Log.d(TAG, "Starting microphone stream for session: $sessionId")
        
        if (!isInitialized.get()) {
            initialize()
        }
        
        if (isStreaming.get()) {
            stopStream()
        }
        
        currentSessionId = sessionId
        currentStreamType = "microphone"
        iceRestartCount.set(0)
        isStreaming.set(true)
        
        try {
            createPeerConnection()
            
            val audioConstraints = MediaConstraints().apply {
                mandatory.add(MediaConstraints.KeyValuePair("googEchoCancellation", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("googNoiseSuppression", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("googAutoGainControl", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("googHighpassFilter", "true"))
            }
            
            audioSource = peerConnectionFactory!!.createAudioSource(audioConstraints)
            localAudioTrack = peerConnectionFactory!!.createAudioTrack(
                "audio_${UUID.randomUUID()}",
                audioSource
            )
            localAudioTrack?.setEnabled(true)
            
            peerConnection?.addTrack(localAudioTrack, listOf("audio-stream"))
            
            createOffer()
            
        } catch (e: Exception) {
            Log.e(TAG, "Error starting microphone stream", e)
            isStreaming.set(false)
        }
    }
    
    @Suppress("UNUSED_PARAMETER")
    fun startScreenStream(sessionId: String, resultCode: Int, data: Intent) {
        Log.d(TAG, "Starting screen stream for session: $sessionId")
        
        if (!isInitialized.get()) {
            initialize()
        }
        
        if (isStreaming.get()) {
            stopStream()
        }
        
        currentSessionId = sessionId
        currentStreamType = "screen"
        iceRestartCount.set(0)
        isStreaming.set(true)
        
        try {
            createPeerConnection()
            
            val screenSurfaceHelper = SurfaceTextureHelper.create(
                "ScreenCaptureThread",
                eglBase!!.eglBaseContext
            )
            
            screenCapturer = ScreenCapturerAndroid(
                data,
                object : MediaProjection.Callback() {
                    override fun onStop() {
                        Log.d(TAG, "MediaProjection stopped")
                        mainHandler.post { stopStream() }
                    }
                }
            )
            
            videoSource = peerConnectionFactory!!.createVideoSource(true)
            
            screenCapturer!!.initialize(
                screenSurfaceHelper,
                context,
                videoSource!!.capturerObserver
            )
            
            screenCapturer!!.startCapture(1280, 720, 15)
            
            localVideoTrack = peerConnectionFactory!!.createVideoTrack(
                "screen_${UUID.randomUUID()}",
                videoSource
            )
            localVideoTrack?.setEnabled(true)
            
            peerConnection?.addTrack(localVideoTrack, listOf("screen-stream"))
            
            createOffer()
            
        } catch (e: Exception) {
            Log.e(TAG, "Error starting screen stream", e)
            isStreaming.set(false)
        }
    }
    
    private fun attemptIceRestart() {
        val attempts = iceRestartCount.incrementAndGet()
        if (attempts > MAX_ICE_RESTART_ATTEMPTS) {
            Log.e(TAG, "Max ICE restart attempts reached ($MAX_ICE_RESTART_ATTEMPTS)")
            currentSessionId?.let {
                webSocketManager.sendStreamError(it, "Conexión WebRTC fallida después de $MAX_ICE_RESTART_ATTEMPTS intentos")
            }
            return
        }
        
        Log.d(TAG, "Attempting ICE restart (attempt $attempts/$MAX_ICE_RESTART_ATTEMPTS)")
        
        val constraints = MediaConstraints().apply {
            mandatory.add(MediaConstraints.KeyValuePair("IceRestart", "true"))
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "false"))
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveVideo", "false"))
        }
        
        peerConnection?.createOffer(object : SdpObserver {
            override fun onCreateSuccess(sdp: SessionDescription?) {
                sdp?.let {
                    peerConnection?.setLocalDescription(object : SdpObserver {
                        override fun onCreateSuccess(p0: SessionDescription?) {}
                        override fun onSetSuccess() {
                            Log.d(TAG, "ICE restart offer set as local description")
                            currentSessionId?.let { sessionId ->
                                val escapedSdp = it.description.replace("\r\n", "\\r\\n").replace("\n", "\\n")
                                webSocketManager.sendWebRTCSignal(
                                    sessionId,
                                    "offer",
                                    """{"type":"offer","sdp":"$escapedSdp"}"""
                                )
                            }
                        }
                        override fun onCreateFailure(error: String?) {
                            Log.e(TAG, "ICE restart: create local desc failure: $error")
                        }
                        override fun onSetFailure(error: String?) {
                            Log.e(TAG, "ICE restart: set local desc failure: $error")
                        }
                    }, it)
                }
            }
            override fun onSetSuccess() {}
            override fun onCreateFailure(error: String?) {
                Log.e(TAG, "ICE restart: create offer failure: $error")
            }
            override fun onSetFailure(error: String?) {}
        }, constraints)
    }
    
    private fun createPeerConnection() {
        peerConnection?.close()
        peerConnection = null
        
        val rtcConfig = PeerConnection.RTCConfiguration(ICE_SERVERS).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
            bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
            rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE
            tcpCandidatePolicy = PeerConnection.TcpCandidatePolicy.ENABLED
            candidateNetworkPolicy = PeerConnection.CandidateNetworkPolicy.ALL
            iceTransportsType = PeerConnection.IceTransportsType.ALL
            keyType = PeerConnection.KeyType.ECDSA
        }
        
        peerConnection = peerConnectionFactory!!.createPeerConnection(
            rtcConfig,
            object : PeerConnection.Observer {
                override fun onSignalingChange(state: PeerConnection.SignalingState?) {
                    Log.d(TAG, "Signaling state: $state")
                }
                
                override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
                    Log.d(TAG, "ICE connection state: $state")
                    when (state) {
                        PeerConnection.IceConnectionState.CONNECTED -> {
                            Log.d(TAG, "WebRTC connected successfully!")
                            iceRestartCount.set(0)
                        }
                        PeerConnection.IceConnectionState.COMPLETED -> {
                            Log.d(TAG, "WebRTC ICE completed!")
                            iceRestartCount.set(0)
                        }
                        PeerConnection.IceConnectionState.DISCONNECTED -> {
                            Log.w(TAG, "WebRTC disconnected, attempting ICE restart...")
                            mainHandler.postDelayed({
                                if (isStreaming.get() && peerConnection?.iceConnectionState() == PeerConnection.IceConnectionState.DISCONNECTED) {
                                    attemptIceRestart()
                                }
                            }, 2000)
                        }
                        PeerConnection.IceConnectionState.FAILED -> {
                            Log.e(TAG, "WebRTC connection failed, attempting ICE restart")
                            mainHandler.post {
                                if (isStreaming.get()) {
                                    attemptIceRestart()
                                }
                            }
                        }
                        PeerConnection.IceConnectionState.CLOSED -> {
                            Log.d(TAG, "WebRTC connection closed")
                        }
                        else -> {}
                    }
                }
                
                override fun onIceConnectionReceivingChange(receiving: Boolean) {
                    Log.d(TAG, "ICE receiving: $receiving")
                }
                
                override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {
                    Log.d(TAG, "ICE gathering state: $state")
                }
                
                override fun onIceCandidate(candidate: IceCandidate?) {
                    candidate?.let {
                        Log.d(TAG, "ICE candidate generated")
                        currentSessionId?.let { sessionId ->
                            val escapedSdp = it.sdp.replace("\"", "\\\"")
                            val payload = """{"sdpMid":"${it.sdpMid}","sdpMLineIndex":${it.sdpMLineIndex},"candidate":"$escapedSdp"}"""
                            webSocketManager.sendWebRTCSignal(sessionId, "ice-candidate", payload)
                        }
                    }
                }
                
                override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
                
                override fun onAddStream(stream: MediaStream?) {}
                
                override fun onRemoveStream(stream: MediaStream?) {}
                
                override fun onDataChannel(channel: DataChannel?) {}
                
                override fun onRenegotiationNeeded() {
                    Log.d(TAG, "Renegotiation needed")
                }
                
                override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {}
                
                override fun onConnectionChange(newState: PeerConnection.PeerConnectionState?) {
                    Log.d(TAG, "Connection state: $newState")
                }
            }
        )
        
        Log.d(TAG, "PeerConnection created")
    }
    
    private fun createOffer() {
        val constraints = MediaConstraints().apply {
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "false"))
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveVideo", "false"))
        }
        
        peerConnection?.createOffer(object : SdpObserver {
            override fun onCreateSuccess(sdp: SessionDescription?) {
                sdp?.let {
                    Log.d(TAG, "Offer created successfully")
                    peerConnection?.setLocalDescription(object : SdpObserver {
                        override fun onCreateSuccess(p0: SessionDescription?) {}
                        override fun onSetSuccess() {
                            Log.d(TAG, "Local description set")
                            currentSessionId?.let { sessionId ->
                                val escapedSdp = it.description.replace("\r\n", "\\r\\n").replace("\n", "\\n")
                                webSocketManager.sendWebRTCSignal(
                                    sessionId,
                                    "offer",
                                    """{"type":"offer","sdp":"$escapedSdp"}"""
                                )
                            }
                        }
                        override fun onCreateFailure(error: String?) {
                            Log.e(TAG, "Create local description failure: $error")
                        }
                        override fun onSetFailure(error: String?) {
                            Log.e(TAG, "Set local description failure: $error")
                        }
                    }, it)
                }
            }
            
            override fun onSetSuccess() {}
            
            override fun onCreateFailure(error: String?) {
                Log.e(TAG, "Create offer failure: $error")
            }
            
            override fun onSetFailure(error: String?) {
                Log.e(TAG, "Set failure: $error")
            }
        }, constraints)
    }
    
    fun handleWebRTCSignal(sessionId: String, signalType: String, payload: String) {
        Log.d(TAG, "Handling signal: $signalType for session: $sessionId")
        
        when (signalType) {
            "answer" -> {
                try {
                    val sdpMatch = Regex(""""sdp"\s*:\s*"([^"]+)"""").find(payload)
                    var sdpValue = sdpMatch?.groupValues?.get(1)
                        ?.replace("\\r\\n", "\r\n")
                        ?.replace("\\n", "\n")
                    
                    if (sdpValue != null) {
                        val answer = SessionDescription(SessionDescription.Type.ANSWER, sdpValue)
                        peerConnection?.setRemoteDescription(object : SdpObserver {
                            override fun onCreateSuccess(p0: SessionDescription?) {}
                            override fun onSetSuccess() {
                                Log.d(TAG, "Remote description set successfully")
                            }
                            override fun onCreateFailure(error: String?) {
                                Log.e(TAG, "Create failure: $error")
                            }
                            override fun onSetFailure(error: String?) {
                                Log.e(TAG, "Set remote description failure: $error")
                            }
                        }, answer)
                    }
                } catch (e: Exception) {
                    Log.e(TAG, "Error parsing answer", e)
                }
            }
            "ice-candidate" -> {
                try {
                    val sdpMidMatch = Regex(""""sdpMid"\s*:\s*"([^"]*?)"""").find(payload)
                    val sdpMLineIndexMatch = Regex(""""sdpMLineIndex"\s*:\s*(\d+)""").find(payload)
                    val candidateMatch = Regex(""""candidate"\s*:\s*"([^"]*?)"""").find(payload)
                    
                    val sdpMid = sdpMidMatch?.groupValues?.get(1) ?: ""
                    val sdpMLineIndex = sdpMLineIndexMatch?.groupValues?.get(1)?.toIntOrNull() ?: 0
                    val candidate = candidateMatch?.groupValues?.get(1) ?: ""
                    
                    if (candidate.isNotEmpty()) {
                        val iceCandidate = IceCandidate(sdpMid, sdpMLineIndex, candidate)
                        val added = peerConnection?.addIceCandidate(iceCandidate)
                        Log.d(TAG, "ICE candidate added: $added")
                    }
                } catch (e: Exception) {
                    Log.e(TAG, "Error parsing ICE candidate", e)
                }
            }
        }
    }
    
    private val cameraEventsHandler = object : CameraVideoCapturer.CameraEventsHandler {
        override fun onCameraError(errorDescription: String?) {
            Log.e(TAG, "Camera error: $errorDescription")
            mainHandler.post {
                webSocketManager.sendStreamError(currentSessionId ?: "", "Error de cámara: $errorDescription")
            }
        }
        override fun onCameraDisconnected() {
            Log.w(TAG, "Camera disconnected")
        }
        override fun onCameraFreezed(errorDescription: String?) {
            Log.e(TAG, "Camera frozen: $errorDescription")
            mainHandler.post {
                webSocketManager.sendStreamError(currentSessionId ?: "", "Cámara congelada: $errorDescription")
                mainHandler.postDelayed({
                    if (isStreaming.get() && currentStreamType == "camera") {
                        Log.d(TAG, "Attempting to restart camera after freeze")
                        try {
                            videoCapturer?.stopCapture()
                            videoCapturer?.startCapture(VIDEO_WIDTH, VIDEO_HEIGHT, VIDEO_FPS)
                        } catch (e: Exception) {
                            Log.e(TAG, "Failed to restart camera after freeze", e)
                        }
                    }
                }, 1000)
            }
        }
        override fun onCameraOpening(cameraName: String?) {
            Log.d(TAG, "Camera opening: $cameraName")
        }
        override fun onFirstFrameAvailable() {
            Log.d(TAG, "First camera frame available")
        }
        override fun onCameraClosed() {
            Log.d(TAG, "Camera closed")
        }
    }
    
    private fun createCameraCapturer(cameraFacing: String): CameraVideoCapturer? {
        val preferFront = cameraFacing == "front"
        
        val camera2Enum = Camera2Enumerator(context)
        if (camera2Enum.deviceNames.isNotEmpty()) {
            Log.d(TAG, "Using Camera2 API, devices: ${camera2Enum.deviceNames.size}")
            
            for (deviceName in camera2Enum.deviceNames) {
                val isFront = camera2Enum.isFrontFacing(deviceName)
                if (preferFront == isFront) {
                    Log.d(TAG, "Creating Camera2 capturer for $cameraFacing: $deviceName")
                    val capturer = camera2Enum.createCapturer(deviceName, cameraEventsHandler)
                    if (capturer != null) {
                        camera2Enumerator = camera2Enum
                        return capturer
                    }
                }
            }
            
            for (deviceName in camera2Enum.deviceNames) {
                Log.d(TAG, "Falling back to Camera2 device: $deviceName")
                val capturer = camera2Enum.createCapturer(deviceName, cameraEventsHandler)
                if (capturer != null) {
                    camera2Enumerator = camera2Enum
                    return capturer
                }
            }
        }
        
        Log.d(TAG, "Camera2 not available, falling back to Camera1")
        val camera1Enum = Camera1Enumerator(true)
        
        for (deviceName in camera1Enum.deviceNames) {
            val isFront = camera1Enum.isFrontFacing(deviceName)
            if (preferFront == isFront) {
                Log.d(TAG, "Creating Camera1 capturer for $cameraFacing: $deviceName")
                val capturer = camera1Enum.createCapturer(deviceName, cameraEventsHandler)
                if (capturer != null) return capturer
            }
        }
        
        for (deviceName in camera1Enum.deviceNames) {
            Log.d(TAG, "Falling back to Camera1 device: $deviceName")
            val capturer = camera1Enum.createCapturer(deviceName, cameraEventsHandler)
            if (capturer != null) return capturer
        }
        
        Log.e(TAG, "No camera available")
        return null
    }
    
    private fun stopCameraOnly() {
        Log.d(TAG, "Stopping camera only")
        
        try {
            videoCapturer?.stopCapture()
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping camera capture", e)
        }
        
        try {
            videoCapturer?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing video capturer", e)
        }
        videoCapturer = null
        
        try {
            localVideoTrack?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing video track", e)
        }
        localVideoTrack = null
        
        try {
            videoSource?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing video source", e)
        }
        videoSource = null
        
        surfaceTextureHelper?.let { helper ->
            try {
                helper.stopListening()
                helper.dispose()
            } catch (e: Exception) {
                Log.e(TAG, "Error disposing surface texture helper", e)
            }
        }
        surfaceTextureHelper = null
        
        try {
            localAudioTrack?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing audio track", e)
        }
        localAudioTrack = null
        
        try {
            audioSource?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing audio source", e)
        }
        audioSource = null
    }
    
    fun stopStream() {
        Log.d(TAG, "Stopping all streams")
        isStreaming.set(false)
        iceRestartCount.set(0)
        
        try {
            videoCapturer?.stopCapture()
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping video capture", e)
        }
        try {
            videoCapturer?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing video capturer", e)
        }
        videoCapturer = null
        
        try {
            screenCapturer?.stopCapture()
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping screen capture", e)
        }
        try {
            screenCapturer?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing screen capturer", e)
        }
        screenCapturer = null
        
        try {
            localVideoTrack?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing video track", e)
        }
        localVideoTrack = null
        
        try {
            localAudioTrack?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing audio track", e)
        }
        localAudioTrack = null
        
        try {
            videoSource?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing video source", e)
        }
        videoSource = null
        
        try {
            audioSource?.dispose()
        } catch (e: Exception) {
            Log.e(TAG, "Error disposing audio source", e)
        }
        audioSource = null
        
        surfaceTextureHelper?.let { helper ->
            try {
                helper.stopListening()
                helper.dispose()
            } catch (e: Exception) {
                Log.e(TAG, "Error disposing surface texture helper", e)
            }
        }
        surfaceTextureHelper = null
        
        try {
            peerConnection?.close()
        } catch (e: Exception) {
            Log.e(TAG, "Error closing peer connection", e)
        }
        peerConnection = null
        
        currentSessionId = null
        currentStreamType = null
    }
    
    fun release() {
        stopStream()
        peerConnectionFactory?.dispose()
        peerConnectionFactory = null
        eglBase?.release()
        eglBase = null
        camera2Enumerator = null
        isInitialized.set(false)
    }
    
    fun isCurrentlyStreaming(): Boolean = isStreaming.get()
    
    fun getCurrentSessionId(): String? = currentSessionId
}
