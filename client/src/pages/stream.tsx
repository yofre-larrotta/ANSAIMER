import React, { useState, useEffect, useRef, useCallback } from "react";
import { useParams, useSearch, Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { 
  ArrowLeft, 
  Monitor, 
  Camera, 
  Mic, 
  MicOff,
  Video,
  VideoOff,
  Phone,
  PhoneOff,
  Maximize,
  Volume2,
  VolumeX,
  RefreshCw,
  Signal,
  SignalHigh,
  AlertCircle,
  Loader2,
  SwitchCamera,
  User
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import { useToast } from "@/hooks/use-toast";
import { fetchDevices } from "@/lib/api";
import { useWebSocket } from "@/hooks/use-websocket";
import type { Device } from "@shared/schema";

type StreamType = 'screen' | 'camera' | 'microphone';

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export default function StreamPage() {
  const params = useParams<{ deviceId: string }>();
  const deviceId = params.deviceId;
  const searchString = useSearch();
  const searchParams = new URLSearchParams(searchString);
  const initialType = searchParams.get('type') as StreamType | null;
  
  const [activeStream, setActiveStream] = useState<StreamType | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState([80]);
  const [connectionStatus, setConnectionStatus] = useState<'connecting' | 'connected' | 'disconnected'>('disconnected');
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [frameData, setFrameData] = useState<string | null>(null);
  const [lastFrameTime, setLastFrameTime] = useState<number>(0);
  const [cameraFacing, setCameraFacing] = useState<'front' | 'back'>('back');
  const [audioActive, setAudioActive] = useState(false);
  const [webrtcVideoActive, setWebrtcVideoActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const connectionStatusRef = useRef<'connecting' | 'connected' | 'disconnected'>('disconnected');
  const connectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const frameBufferRef = useRef<string | null>(null);
  const activeStreamRef = useRef<StreamType | null>(null);
  const { toast } = useToast();
  
  // Keep refs in sync with state
  useEffect(() => {
    connectionStatusRef.current = connectionStatus;
  }, [connectionStatus]);
  
  useEffect(() => {
    activeStreamRef.current = activeStream;
  }, [activeStream]);
  
  const { isConnected: wsConnected, startStreaming, stopStreaming, switchCamera, wsRef, socketVersion } = useWebSocket(deviceId);

  const { data: devices = [] } = useQuery<Device[]>({
    queryKey: ["devices"],
    queryFn: fetchDevices,
  });

  const currentDevice = devices.find(d => d.deviceId === deviceId);
  const isDeviceOnline = currentDevice?.isConnected || false;

  // Store currentSessionId in a ref so the message handler always has the latest value
  const currentSessionIdRef = useRef<string | null>(null);
  useEffect(() => {
    currentSessionIdRef.current = currentSessionId;
  }, [currentSessionId]);

  const createPeerConnection = useCallback(() => {
    if (peerConnectionRef.current) {
      peerConnectionRef.current.close();
    }
    
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    peerConnectionRef.current = pc;
    
    pc.ontrack = (event) => {
      console.log("Received remote track:", event.track.kind, "activeStream:", activeStreamRef.current);
      
      if (event.track.kind === 'video' && videoRef.current) {
        console.log("Setting up video track for WebRTC stream");
        const stream = new MediaStream([event.track]);
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(err => console.error("Video play error:", err));
        setConnectionStatus('connected');
        setIsStreaming(true);
        setWebrtcVideoActive(true);
      }
      
      if (event.track.kind === 'audio' && audioRef.current) {
        console.log("Setting up audio track for WebRTC stream");
        const stream = new MediaStream([event.track]);
        audioRef.current.srcObject = stream;
        audioRef.current.play().catch(err => console.error("Audio play error:", err));
        setAudioActive(true);
        setConnectionStatus('connected');
      }
    };
    
    pc.onicecandidate = (event) => {
      if (event.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          tipo: "webrtc_signal",
          targetType: "device",
          targetDeviceId: deviceId,
          sessionId: currentSessionIdRef.current,
          signalType: "ice-candidate",
          payload: JSON.stringify({
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex,
            candidate: event.candidate.candidate,
          }),
        }));
      }
    };
    
    pc.oniceconnectionstatechange = () => {
      console.log("ICE connection state:", pc.iceConnectionState);
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        setConnectionStatus('connected');
      } else if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
        setConnectionStatus('disconnected');
      }
    };
    
    return pc;
  }, [deviceId]);
  
  const handleWebRTCOffer = useCallback(async (offer: RTCSessionDescriptionInit, sessionId: string) => {
    console.log("Handling WebRTC offer for session:", sessionId);
    
    const pc = createPeerConnection();
    
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      
      // Flush any buffered ICE candidates
      for (const candidate of pendingIceCandidatesRef.current) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate({
            sdpMid: candidate.sdpMid,
            sdpMLineIndex: candidate.sdpMLineIndex,
            candidate: candidate.candidate,
          }));
        } catch (e) {
          console.error("Error adding buffered ICE candidate:", e);
        }
      }
      pendingIceCandidatesRef.current = [];
      
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          tipo: "webrtc_signal",
          targetType: "device",
          targetDeviceId: deviceId,
          sessionId: sessionId,
          signalType: "answer",
          payload: JSON.stringify({
            type: "answer",
            sdp: answer.sdp,
          }),
        }));
      }
    } catch (error) {
      console.error("Error handling WebRTC offer:", error);
    }
  }, [deviceId, createPeerConnection]);
  
  const pendingIceCandidatesRef = useRef<Array<{ sdpMid: string; sdpMLineIndex: number; candidate: string }>>([]);
  
  const handleWebRTCIceCandidate = useCallback(async (candidateData: { sdpMid: string; sdpMLineIndex: number; candidate: string }) => {
    if (peerConnectionRef.current && peerConnectionRef.current.remoteDescription) {
      try {
        await peerConnectionRef.current.addIceCandidate(new RTCIceCandidate({
          sdpMid: candidateData.sdpMid,
          sdpMLineIndex: candidateData.sdpMLineIndex,
          candidate: candidateData.candidate,
        }));
      } catch (error) {
        console.error("Error adding ICE candidate:", error);
      }
    } else {
      // Buffer ICE candidates that arrive before remote description is set
      pendingIceCandidatesRef.current.push(candidateData);
    }
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      try {
        const message = JSON.parse(event.data);
        
        if (message.tipo === "actualizacion") {
          if (message.event === "streamStarted" && message.deviceId === deviceId) {
            if (connectTimeoutRef.current) {
              clearTimeout(connectTimeoutRef.current);
              connectTimeoutRef.current = null;
            }
            setCurrentSessionId(message.sessionId);
            setIsStreaming(true);
            if (message.streamType !== 'microphone') {
              setConnectionStatus('connected');
            }
            if (message.cameraFacing) {
              setCameraFacing(message.cameraFacing as 'front' | 'back');
            }
            toast({
              title: "Stream Started",
              description: `${message.streamType} stream is now active.`,
            });
          }
          
          if (message.event === "streamEnded" && message.deviceId === deviceId) {
            setIsStreaming(false);
            setActiveStream(null);
            setConnectionStatus('disconnected');
            setCurrentSessionId(null);
            setFrameData(null);
            setAudioActive(false);
            setWebrtcVideoActive(false);
            if (videoRef.current) {
              videoRef.current.srcObject = null;
            }
            if (peerConnectionRef.current) {
              peerConnectionRef.current.close();
              peerConnectionRef.current = null;
            }
          }
          
          if (message.event === "cameraSwitched" && message.deviceId === deviceId && message.cameraFacing) {
            setCameraFacing(message.cameraFacing as 'front' | 'back');
            toast({
              title: "Camera Switched",
              description: `Now using ${message.cameraFacing} camera.`,
            });
          }
        }
        
        if (message.tipo === "streamFrame") {
          // Accept frames if sessionId matches OR if device matches and we're in streaming mode
          const deviceMatch = message.deviceId === deviceId;
          const sessionMatch = message.sessionId === currentSessionIdRef.current;
          
          if (deviceMatch && (sessionMatch || activeStreamRef.current !== null)) {
            // Update sessionId if we receive frames with a different sessionId
            if (!sessionMatch && message.sessionId) {
              currentSessionIdRef.current = message.sessionId;
              setCurrentSessionId(message.sessionId);
            }
            
            // Direct DOM update for better performance (skip React render cycle)
            if (imageRef.current) {
              imageRef.current.src = `data:image/jpeg;base64,${message.frameData}`;
            }
            frameBufferRef.current = message.frameData;
            setFrameData(message.frameData);
            setLastFrameTime(Date.now());
            
            // Mark as connected if we're receiving frames
            if (connectionStatusRef.current !== 'connected') {
              setConnectionStatus('connected');
            }
          }
        }
        
        if (message.tipo === "streamAck" && message.deviceId === deviceId) {
          console.log("Stream ACK:", message.status, message.detail);
          if (message.status === "fallback") {
            toast({
              title: "Modo Alternativo",
              description: message.detail || "Usando transmisión JPEG",
            });
          }
        }

        if (message.tipo === "streamError" && message.deviceId === deviceId) {
          console.error("Stream error from device:", message.error);
          if (connectTimeoutRef.current) {
            clearTimeout(connectTimeoutRef.current);
            connectTimeoutRef.current = null;
          }
          setConnectionStatus('disconnected');
          setActiveStream(null);
          setIsStreaming(false);
          toast({
            title: "Error de Stream",
            description: message.error || "Error en el dispositivo",
            variant: "destructive",
          });
        }

        if (message.tipo === "webrtc_signal" && message.from === deviceId) {
          const { signalType, payload, sessionId } = message;
          
          if (signalType === "offer" && payload) {
            try {
              const offerData = JSON.parse(payload);
              const sdp = offerData.sdp?.replace(/\\n/g, '\n');
              if (sdp) {
                handleWebRTCOffer({ type: 'offer', sdp }, sessionId);
              }
            } catch (e) {
              console.error("Error parsing WebRTC offer:", e);
            }
          }
          
          if (signalType === "ice-candidate" && payload) {
            try {
              const candidateData = JSON.parse(payload);
              handleWebRTCIceCandidate(candidateData);
            } catch (e) {
              console.error("Error parsing ICE candidate:", e);
            }
          }
        }
      } catch (error) {
        console.error("Error parsing stream message:", error);
      }
    };

    const ws = wsRef.current;
    if (ws) {
      ws.addEventListener("message", handleMessage);
    }
    
    return () => {
      if (ws) {
        ws.removeEventListener("message", handleMessage);
      }
    };
  }, [socketVersion, deviceId, toast, handleWebRTCOffer, handleWebRTCIceCandidate]);

  // Reset streaming state when WebSocket disconnects - but with a delay to handle brief disconnections
  const wsDisconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  
  useEffect(() => {
    if (!wsConnected && isStreaming) {
      // Only reset after a brief delay to handle momentary disconnections
      wsDisconnectTimeoutRef.current = setTimeout(() => {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          setIsStreaming(false);
          setConnectionStatus('disconnected');
          setCurrentSessionId(null);
          setFrameData(null);
          // Keep activeStream so user can easily retry
        }
      }, 3000); // 3 second delay before considering truly disconnected
    } else if (wsConnected && wsDisconnectTimeoutRef.current) {
      clearTimeout(wsDisconnectTimeoutRef.current);
      wsDisconnectTimeoutRef.current = null;
    }
    
    return () => {
      if (wsDisconnectTimeoutRef.current) {
        clearTimeout(wsDisconnectTimeoutRef.current);
      }
    };
  }, [wsConnected, isStreaming]);

  // Auto-start streaming from URL parameter - but only once
  const hasAutoStartedRef = useRef(false);
  
  useEffect(() => {
    if (initialType && isDeviceOnline && wsConnected && !isStreaming && !hasAutoStartedRef.current) {
      hasAutoStartedRef.current = true;
      // Small delay to ensure WebSocket is fully ready
      const timer = setTimeout(() => {
        handleStartStream(initialType);
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [initialType, isDeviceOnline, wsConnected]);
  
  // Reset autostart flag when device or stream type changes
  useEffect(() => {
    hasAutoStartedRef.current = false;
  }, [deviceId, initialType]);

  const handleStartStream = async (type: StreamType, facing?: 'front' | 'back') => {
    if (!wsConnected) {
      toast({
        title: "Not Connected",
        description: "Waiting for server connection. Please try again in a moment.",
        variant: "destructive",
      });
      return;
    }
    
    if (!isDeviceOnline) {
      toast({
        title: "Device Offline",
        description: "The device must be online to start streaming.",
        variant: "destructive",
      });
      return;
    }

    if (!deviceId) return;

    // Clear any existing connection timeout
    if (connectTimeoutRef.current) {
      clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }

    // Reset state before starting new stream
    setFrameData(null);
    setCurrentSessionId(null);
    setAudioActive(false);
    setWebrtcVideoActive(false);
    
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    
    if (peerConnectionRef.current) {
      peerConnectionRef.current.close();
      peerConnectionRef.current = null;
    }
    
    const selectedFacing = facing || cameraFacing;
    setActiveStream(type);
    setConnectionStatus('connecting');
    if (type === 'camera') {
      setCameraFacing(selectedFacing);
    }
    
    toast({
      title: "Connecting...",
      description: `Starting ${type} stream from device.`,
    });

    startStreaming(deviceId, type, type === 'camera' ? selectedFacing : undefined);

    // Timeout to show error if no response received
    connectTimeoutRef.current = setTimeout(() => {
      if (connectionStatusRef.current === 'connecting') {
        setConnectionStatus('disconnected');
        setActiveStream(null);
        setIsStreaming(false);
        toast({
          title: "Connection Failed",
          description: "No response from device. Please make sure the device is connected and try again.",
          variant: "destructive",
        });
      }
    }, 10000);
  };

  const handleSwitchCamera = () => {
    if (!deviceId || activeStream !== 'camera') return;
    
    const newFacing = cameraFacing === 'back' ? 'front' : 'back';
    switchCamera(deviceId, newFacing);
    
    toast({
      title: "Switching Camera",
      description: `Requesting ${newFacing} camera...`,
    });
  };

  const handleStopStream = () => {
    if (connectTimeoutRef.current) {
      clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
    
    if (currentSessionId && deviceId) {
      stopStreaming(currentSessionId, deviceId);
    }
    
    if (peerConnectionRef.current) {
      peerConnectionRef.current.close();
      peerConnectionRef.current = null;
    }
    
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
    
    setIsStreaming(false);
    setActiveStream(null);
    setConnectionStatus('disconnected');
    setCurrentSessionId(null);
    setFrameData(null);
    setAudioActive(false);
    
    toast({
      title: "Stream Ended",
      description: "The streaming session has been closed.",
    });
  };
  
  useEffect(() => {
    return () => {
      if (connectTimeoutRef.current) {
        clearTimeout(connectTimeoutRef.current);
      }
      if (peerConnectionRef.current) {
        peerConnectionRef.current.close();
      }
    };
  }, []);

  // Watchdog: detect when frames stop coming and auto-restart stream
  const watchdogIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  
  useEffect(() => {
    lastFrameTimeRef.current = lastFrameTime;
  }, [lastFrameTime]);
  
  useEffect(() => {
    if (isStreaming && activeStream && activeStream !== 'microphone' && wsConnected && isDeviceOnline) {
      // Check every 5 seconds if we're receiving frames
      watchdogIntervalRef.current = setInterval(() => {
        const timeSinceLastFrame = Date.now() - lastFrameTimeRef.current;
        
        // If we haven't received a frame in 8 seconds but we're supposed to be streaming
        if (timeSinceLastFrame > 8000 && lastFrameTimeRef.current > 0) {
          console.log("Watchdog: No frames received for 8s, attempting restart...");
          
          // Auto-restart the stream
          if (deviceId && activeStreamRef.current) {
            const streamType = activeStreamRef.current;
            const facing = streamType === 'camera' ? cameraFacing : undefined;
            
            // Clear state and restart
            setFrameData(null);
            setCurrentSessionId(null);
            setConnectionStatus('connecting');
            
            startStreaming(deviceId, streamType, facing);
            lastFrameTimeRef.current = Date.now(); // Reset to prevent spam
          }
        }
      }, 5000);
      
      return () => {
        if (watchdogIntervalRef.current) {
          clearInterval(watchdogIntervalRef.current);
          watchdogIntervalRef.current = null;
        }
      };
    }
  }, [isStreaming, activeStream, wsConnected, isDeviceOnline, deviceId, cameraFacing, startStreaming]);

  const toggleMute = () => {
    setIsMuted(!isMuted);
    if (audioRef.current) {
      audioRef.current.muted = !isMuted;
    }
  };

  const handleVolumeChange = (value: number[]) => {
    setVolume(value);
    if (audioRef.current) {
      audioRef.current.volume = value[0] / 100;
    }
  };

  const getStreamTypeLabel = (type: StreamType) => {
    switch (type) {
      case 'screen': return 'Screen';
      case 'camera': return 'Camera';
      case 'microphone': return 'Microphone';
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-50 bg-card/95 backdrop-blur border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Link href="/">
                <Button variant="ghost" size="icon" data-testid="button-back">
                  <ArrowLeft className="h-5 w-5" />
                </Button>
              </Link>
              <div>
                <h1 className="text-xl font-bold flex items-center gap-2">
                  <Video className="h-5 w-5 text-primary" />
                  Live Monitoring
                </h1>
                <p className="text-sm text-muted-foreground">
                  {currentDevice?.deviceName || deviceId}
                </p>
              </div>
            </div>
            
            <div className="flex items-center gap-2">
              {isDeviceOnline ? (
                <Badge variant="secondary" className="gap-1 bg-green-500/10 text-green-700">
                  <SignalHigh className="h-3 w-3" />
                  Online
                </Badge>
              ) : (
                <Badge variant="destructive" className="gap-1">
                  <Signal className="h-3 w-3" />
                  Offline
                </Badge>
              )}
              {isStreaming && (
                <Badge variant="default" className="gap-1 animate-pulse">
                  <div className="w-2 h-2 bg-white rounded-full" />
                  LIVE
                </Badge>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2">
            <Card className="overflow-hidden bg-black aspect-video relative">
              {isStreaming ? (
                <>
                  {activeStream === 'microphone' ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-primary/20 to-primary/5">
                      <div className="relative">
                        {audioActive ? (
                          <div className="absolute inset-0 bg-green-500/30 rounded-full animate-ping" style={{ animationDuration: '1.5s' }} />
                        ) : (
                          <div className="absolute inset-0 bg-primary/20 rounded-full animate-pulse" />
                        )}
                        <div className={`relative h-24 w-24 rounded-full flex items-center justify-center ${audioActive ? 'bg-green-500/30' : 'bg-primary/30'}`}>
                          {connectionStatus === 'connecting' ? (
                            <Loader2 className="h-12 w-12 text-primary animate-spin" />
                          ) : (
                            <Mic className={`h-12 w-12 ${audioActive ? 'text-green-500' : 'text-primary'}`} />
                          )}
                        </div>
                      </div>
                      <p className="text-white mt-6 text-lg font-medium">
                        {connectionStatus === 'connecting' 
                          ? 'Connecting to device...'
                          : audioActive 
                            ? 'Listening to Device Audio' 
                            : 'Waiting for audio stream...'}
                      </p>
                      <p className="text-white/60 text-sm mt-2">
                        {connectionStatus === 'connecting' 
                          ? 'Establishing WebRTC connection'
                          : audioActive 
                            ? 'Audio stream is active - adjust volume below' 
                            : 'Waiting for Android to send audio'}
                      </p>
                      <audio ref={audioRef} autoPlay playsInline />
                    </div>
                  ) : webrtcVideoActive ? (
                    <>
                      <video 
                        ref={videoRef}
                        autoPlay 
                        playsInline
                        muted={false}
                        className="w-full h-full object-contain"
                      />
                      {activeStream === 'camera' && (
                        <audio ref={audioRef} autoPlay playsInline className="hidden" />
                      )}
                    </>
                  ) : frameData ? (
                    <>
                      <img 
                        ref={imageRef}
                        src={`data:image/jpeg;base64,${frameData}`}
                        alt="Stream"
                        className="w-full h-full object-contain"
                        style={{ imageRendering: 'auto' }}
                      />
                      {activeStream === 'camera' && (
                        <audio ref={audioRef} autoPlay playsInline className="hidden" />
                      )}
                    </>
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-gray-900 to-black">
                      <div className="text-center">
                        {connectionStatus === 'connecting' ? (
                          <Loader2 className="h-16 w-16 text-primary mx-auto mb-4 animate-spin" />
                        ) : activeStream === 'screen' ? (
                          <Monitor className="h-16 w-16 text-white/50 mx-auto mb-4" />
                        ) : (
                          <Camera className="h-16 w-16 text-white/50 mx-auto mb-4" />
                        )}
                        <p className="text-white/70">
                          {connectionStatus === 'connecting' 
                            ? 'Connecting to device...' 
                            : `Waiting for ${activeStream} data from device`}
                        </p>
                        <p className="text-white/40 text-sm mt-2">
                          {connectionStatus === 'connecting' 
                            ? 'Please wait while we establish the connection'
                            : 'The Android app needs to grant screen/camera permission'}
                        </p>
                      </div>
                    </div>
                  )}
                  
                  <div className="absolute bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-black/80 to-transparent">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-4">
                        <Button 
                          variant="destructive" 
                          size="sm" 
                          onClick={handleStopStream}
                          className="gap-2"
                          data-testid="button-stop-stream"
                        >
                          <PhoneOff className="h-4 w-4" />
                          End Stream
                        </Button>
                        
                        {activeStream === 'camera' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="gap-2"
                            onClick={handleSwitchCamera}
                            data-testid="button-switch-camera"
                          >
                            <SwitchCamera className="h-4 w-4" />
                            {cameraFacing === 'back' ? 'Front Camera' : 'Back Camera'}
                          </Button>
                        )}
                        
                        {(activeStream === 'microphone' || activeStream === 'camera') && (
                          <div className="flex items-center gap-2">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-white hover:bg-white/20"
                              onClick={toggleMute}
                              data-testid="button-toggle-mute"
                            >
                              {isMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                            </Button>
                            <Slider
                              value={volume}
                              onValueChange={handleVolumeChange}
                              max={100}
                              step={1}
                              className="w-24"
                            />
                            {audioActive && (
                              <Badge variant="outline" className="text-xs text-green-400 border-green-400">
                                <Mic className="h-3 w-3 mr-1" />
                                Audio
                              </Badge>
                            )}
                          </div>
                        )}
                      </div>
                      
                      <div className="flex items-center gap-2">
                        {activeStream === 'camera' && (
                          <Badge variant="secondary" className="text-xs">
                            {cameraFacing === 'back' ? 'Back' : 'Front'} Camera
                          </Badge>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-white hover:bg-white/20"
                          data-testid="button-fullscreen"
                        >
                          <Maximize className="h-5 w-5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-gray-900 to-gray-800">
                  <div className="text-center">
                    <Video className="h-20 w-20 text-white/30 mx-auto mb-6" />
                    <h3 className="text-white text-xl font-semibold mb-2">No Active Stream</h3>
                    <p className="text-white/50 max-w-md">
                      Select a streaming mode below to start viewing the device in real-time.
                    </p>
                  </div>
                </div>
              )}
            </Card>

            {isStreaming && (
              <div className="mt-4 flex items-center gap-4 text-sm text-muted-foreground">
                <span className="flex items-center gap-2">
                  <div className={`w-2 h-2 rounded-full ${connectionStatus === 'connected' ? 'bg-green-500' : 'bg-yellow-500 animate-pulse'}`} />
                  {connectionStatus === 'connecting' ? 'Establishing connection...' : 'Connected'}
                </span>
                <span>|</span>
                <span>Stream: {activeStream?.toUpperCase()}</span>
                {currentSessionId && (
                  <>
                    <span>|</span>
                    <span className="text-xs">Session: {currentSessionId.slice(0, 12)}...</span>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="space-y-6">
            <Card>
              <CardContent className="p-6">
                <h3 className="font-semibold text-lg mb-4">Stream Controls</h3>
                
                {!isDeviceOnline && (
                  <div className="mb-4 p-4 bg-destructive/10 rounded-lg flex items-start gap-3">
                    <AlertCircle className="h-5 w-5 text-destructive mt-0.5" />
                    <div>
                      <p className="font-medium text-destructive">Device Offline</p>
                      <p className="text-sm text-muted-foreground">
                        The device must be connected to start streaming.
                      </p>
                    </div>
                  </div>
                )}

                <div className="space-y-3">
                  <Button
                    variant={activeStream === 'screen' ? "default" : "outline"}
                    className="w-full justify-start gap-3 h-14"
                    onClick={() => handleStartStream('screen')}
                    disabled={!isDeviceOnline || (isStreaming && activeStream !== 'screen')}
                    data-testid="button-stream-screen"
                  >
                    <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
                      <Monitor className="h-5 w-5 text-primary" />
                    </div>
                    <div className="text-left">
                      <p className="font-medium">Screen View</p>
                      <p className="text-xs text-muted-foreground">See device screen in real-time</p>
                    </div>
                  </Button>

                  <Button
                    variant={activeStream === 'camera' ? "default" : "outline"}
                    className="w-full justify-start gap-3 h-14"
                    onClick={() => handleStartStream('camera')}
                    disabled={!isDeviceOnline || (isStreaming && activeStream !== 'camera')}
                    data-testid="button-stream-camera"
                  >
                    <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
                      <Camera className="h-5 w-5 text-primary" />
                    </div>
                    <div className="text-left">
                      <p className="font-medium">Camera View</p>
                      <p className="text-xs text-muted-foreground">View through device camera</p>
                    </div>
                  </Button>

                  <Button
                    variant={activeStream === 'microphone' ? "default" : "outline"}
                    className="w-full justify-start gap-3 h-14"
                    onClick={() => handleStartStream('microphone')}
                    disabled={!isDeviceOnline || (isStreaming && activeStream !== 'microphone')}
                    data-testid="button-stream-microphone"
                  >
                    <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
                      <Mic className="h-5 w-5 text-primary" />
                    </div>
                    <div className="text-left">
                      <p className="font-medium">Listen</p>
                      <p className="text-xs text-muted-foreground">Hear device surroundings</p>
                    </div>
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6">
                <h3 className="font-semibold text-lg mb-4">Device Info</h3>
                <dl className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Device</dt>
                    <dd className="font-medium">{currentDevice?.deviceName || 'Unknown'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Model</dt>
                    <dd className="font-medium">{currentDevice?.deviceModel || 'Unknown'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Android</dt>
                    <dd className="font-medium">{currentDevice?.androidVersion || 'Unknown'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Battery</dt>
                    <dd className="font-medium">{currentDevice?.batteryLevel ? `${currentDevice.batteryLevel}%` : 'Unknown'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Status</dt>
                    <dd className={`font-medium ${isDeviceOnline ? 'text-green-600' : 'text-red-600'}`}>
                      {isDeviceOnline ? 'Online' : 'Offline'}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6">
                <h3 className="font-semibold text-lg mb-4">Important Notes</h3>
                <ul className="space-y-2 text-sm text-muted-foreground">
                  <li className="flex gap-2">
                    <span className="text-primary">1.</span>
                    The Android app must grant screen capture permission
                  </li>
                  <li className="flex gap-2">
                    <span className="text-primary">2.</span>
                    Camera streaming requires camera permission on the device
                  </li>
                  <li className="flex gap-2">
                    <span className="text-primary">3.</span>
                    Microphone streaming requires audio permission
                  </li>
                  <li className="flex gap-2">
                    <span className="text-primary">4.</span>
                    Streaming uses data connection - WiFi recommended
                  </li>
                </ul>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
