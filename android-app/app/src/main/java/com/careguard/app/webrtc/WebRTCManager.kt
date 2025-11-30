package com.careguard.app.webrtc

import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjection
import android.util.Log
import com.careguard.app.websocket.WebSocketManager
import org.webrtc.*
import java.util.UUID

class WebRTCManager(
    private val context: Context,
    private val webSocketManager: WebSocketManager
) {
    companion object {
        private const val TAG = "WebRTCManager"
        private val ICE_SERVERS = listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer()
        )
    }
    
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var peerConnection: PeerConnection? = null
    private var eglBase: EglBase? = null
    
    private var videoCapturer: VideoCapturer? = null
    private var videoSource: VideoSource? = null
    private var localVideoTrack: VideoTrack? = null
    
    private var audioSource: AudioSource? = null
    private var localAudioTrack: AudioTrack? = null
    
    private var screenCapturer: ScreenCapturerAndroid? = null
    private var mediaProjection: MediaProjection? = null
    
    private var currentSessionId: String? = null
    private var currentStreamType: String? = null
    
    fun initialize() {
        Log.d(TAG, "Initializing WebRTC")
        
        eglBase = EglBase.create()
        
        val options = PeerConnectionFactory.InitializationOptions.builder(context)
            .setEnableInternalTracer(true)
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
            .createPeerConnectionFactory()
    }
    
    fun startCameraStream(sessionId: String) {
        Log.d(TAG, "Starting camera stream for session: $sessionId")
        currentSessionId = sessionId
        currentStreamType = "camera"
        
        try {
            createPeerConnection()
            
            val surfaceTextureHelper = SurfaceTextureHelper.create(
                "CaptureThread",
                eglBase!!.eglBaseContext
            )
            
            videoCapturer = createCameraCapturer()
            videoSource = peerConnectionFactory!!.createVideoSource(videoCapturer!!.isScreencast)
            
            videoCapturer!!.initialize(
                surfaceTextureHelper,
                context,
                videoSource!!.capturerObserver
            )
            
            videoCapturer!!.startCapture(1280, 720, 30)
            
            localVideoTrack = peerConnectionFactory!!.createVideoTrack(
                "video_${UUID.randomUUID()}",
                videoSource
            )
            
            peerConnection?.addTrack(localVideoTrack, listOf("stream"))
            
            createOffer()
            
        } catch (e: Exception) {
            Log.e(TAG, "Error starting camera stream", e)
        }
    }
    
    fun startMicrophoneStream(sessionId: String) {
        Log.d(TAG, "Starting microphone stream for session: $sessionId")
        currentSessionId = sessionId
        currentStreamType = "microphone"
        
        try {
            createPeerConnection()
            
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
            
            peerConnection?.addTrack(localAudioTrack, listOf("stream"))
            
            createOffer()
            
        } catch (e: Exception) {
            Log.e(TAG, "Error starting microphone stream", e)
        }
    }
    
    fun startScreenStream(sessionId: String, mediaProjection: MediaProjection) {
        Log.d(TAG, "Starting screen stream for session: $sessionId")
        currentSessionId = sessionId
        currentStreamType = "screen"
        this.mediaProjection = mediaProjection
        
        try {
            createPeerConnection()
            
            val surfaceTextureHelper = SurfaceTextureHelper.create(
                "ScreenCaptureThread",
                eglBase!!.eglBaseContext
            )
            
            screenCapturer = ScreenCapturerAndroid(
                mediaProjection,
                object : MediaProjection.Callback() {
                    override fun onStop() {
                        Log.d(TAG, "MediaProjection stopped")
                        stopStream()
                    }
                }
            )
            
            videoSource = peerConnectionFactory!!.createVideoSource(true)
            
            screenCapturer!!.initialize(
                surfaceTextureHelper,
                context,
                videoSource!!.capturerObserver
            )
            
            screenCapturer!!.startCapture(1920, 1080, 30)
            
            localVideoTrack = peerConnectionFactory!!.createVideoTrack(
                "screen_${UUID.randomUUID()}",
                videoSource
            )
            
            peerConnection?.addTrack(localVideoTrack, listOf("stream"))
            
            createOffer()
            
        } catch (e: Exception) {
            Log.e(TAG, "Error starting screen stream", e)
        }
    }
    
    private fun createPeerConnection() {
        val rtcConfig = PeerConnection.RTCConfiguration(ICE_SERVERS).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        }
        
        peerConnection = peerConnectionFactory!!.createPeerConnection(
            rtcConfig,
            object : PeerConnection.Observer {
                override fun onSignalingChange(state: PeerConnection.SignalingState?) {
                    Log.d(TAG, "Signaling state: $state")
                }
                
                override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
                    Log.d(TAG, "ICE connection state: $state")
                }
                
                override fun onIceConnectionReceivingChange(receiving: Boolean) {}
                
                override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {
                    Log.d(TAG, "ICE gathering state: $state")
                }
                
                override fun onIceCandidate(candidate: IceCandidate?) {
                    candidate?.let {
                        Log.d(TAG, "ICE candidate: ${it.sdp}")
                        currentSessionId?.let { sessionId ->
                            val payload = """{"sdpMid":"${it.sdpMid}","sdpMLineIndex":${it.sdpMLineIndex},"candidate":"${it.sdp}"}"""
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
            }
        )
    }
    
    private fun createOffer() {
        val constraints = MediaConstraints().apply {
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "false"))
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveVideo", "false"))
        }
        
        peerConnection?.createOffer(object : SdpObserver {
            override fun onCreateSuccess(sdp: SessionDescription?) {
                sdp?.let {
                    peerConnection?.setLocalDescription(object : SdpObserver {
                        override fun onCreateSuccess(p0: SessionDescription?) {}
                        override fun onSetSuccess() {
                            Log.d(TAG, "Local description set")
                            currentSessionId?.let { sessionId ->
                                webSocketManager.sendWebRTCSignal(
                                    sessionId,
                                    "offer",
                                    """{"type":"offer","sdp":"${it.description.replace("\n", "\\n")}"}"""
                                )
                            }
                        }
                        override fun onCreateFailure(error: String?) {
                            Log.e(TAG, "Create failure: $error")
                        }
                        override fun onSetFailure(error: String?) {
                            Log.e(TAG, "Set failure: $error")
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
                    val sdpValue = sdpMatch?.groupValues?.get(1)?.replace("\\n", "\n")
                    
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
                    val sdpMidMatch = Regex(""""sdpMid"\s*:\s*"([^"]+)"""").find(payload)
                    val sdpMLineIndexMatch = Regex(""""sdpMLineIndex"\s*:\s*(\d+)""").find(payload)
                    val candidateMatch = Regex(""""candidate"\s*:\s*"([^"]+)"""").find(payload)
                    
                    val sdpMid = sdpMidMatch?.groupValues?.get(1)
                    val sdpMLineIndex = sdpMLineIndexMatch?.groupValues?.get(1)?.toIntOrNull()
                    val candidate = candidateMatch?.groupValues?.get(1)
                    
                    if (sdpMid != null && sdpMLineIndex != null && candidate != null) {
                        val iceCandidate = IceCandidate(sdpMid, sdpMLineIndex, candidate)
                        peerConnection?.addIceCandidate(iceCandidate)
                    }
                } catch (e: Exception) {
                    Log.e(TAG, "Error parsing ICE candidate", e)
                }
            }
        }
    }
    
    private fun createCameraCapturer(): VideoCapturer? {
        val enumerator = Camera2Enumerator(context)
        val deviceNames = enumerator.deviceNames
        
        for (deviceName in deviceNames) {
            if (enumerator.isFrontFacing(deviceName)) {
                val capturer = enumerator.createCapturer(deviceName, null)
                if (capturer != null) return capturer
            }
        }
        
        for (deviceName in deviceNames) {
            if (!enumerator.isFrontFacing(deviceName)) {
                val capturer = enumerator.createCapturer(deviceName, null)
                if (capturer != null) return capturer
            }
        }
        
        return null
    }
    
    fun stopStream() {
        Log.d(TAG, "Stopping stream")
        
        videoCapturer?.stopCapture()
        videoCapturer?.dispose()
        videoCapturer = null
        
        screenCapturer?.stopCapture()
        screenCapturer?.dispose()
        screenCapturer = null
        
        localVideoTrack?.dispose()
        localVideoTrack = null
        
        localAudioTrack?.dispose()
        localAudioTrack = null
        
        videoSource?.dispose()
        videoSource = null
        
        audioSource?.dispose()
        audioSource = null
        
        peerConnection?.close()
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
    }
}
