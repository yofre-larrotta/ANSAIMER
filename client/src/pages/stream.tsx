import React, { useState, useEffect, useRef } from "react";
import { useParams, Link } from "wouter";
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
  AlertCircle
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Slider } from "@/components/ui/slider";
import { useToast } from "@/hooks/use-toast";
import { fetchDevices } from "@/lib/api";
import { useWebSocket } from "@/hooks/use-websocket";
import type { Device } from "@shared/schema";

type StreamType = 'screen' | 'camera' | 'microphone';

export default function StreamPage() {
  const params = useParams<{ deviceId: string }>();
  const deviceId = params.deviceId;
  const [activeStream, setActiveStream] = useState<StreamType | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState([80]);
  const [connectionStatus, setConnectionStatus] = useState<'connecting' | 'connected' | 'disconnected'>('disconnected');
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const { toast } = useToast();
  
  const { isConnected: wsConnected, sendCommand } = useWebSocket(deviceId);

  const { data: devices = [] } = useQuery<Device[]>({
    queryKey: ["devices"],
    queryFn: fetchDevices,
  });

  const currentDevice = devices.find(d => d.deviceId === deviceId);
  const isDeviceOnline = currentDevice?.isConnected || false;

  const startStream = async (type: StreamType) => {
    if (!isDeviceOnline) {
      toast({
        title: "Device Offline",
        description: "The device must be online to start streaming.",
        variant: "destructive",
      });
      return;
    }

    setActiveStream(type);
    setConnectionStatus('connecting');
    
    toast({
      title: "Connecting...",
      description: `Starting ${type} stream from device.`,
    });

    setTimeout(() => {
      setIsStreaming(true);
      setConnectionStatus('connected');
      toast({
        title: "Stream Started",
        description: `${type.charAt(0).toUpperCase() + type.slice(1)} stream is now active.`,
      });
    }, 2000);
  };

  const stopStream = () => {
    setIsStreaming(false);
    setActiveStream(null);
    setConnectionStatus('disconnected');
    
    toast({
      title: "Stream Ended",
      description: "The streaming session has been closed.",
    });
  };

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

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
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

      {/* Main Content */}
      <main className="container mx-auto px-4 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Video/Audio Stream Area */}
          <div className="lg:col-span-2">
            <Card className="overflow-hidden bg-black aspect-video relative">
              {isStreaming ? (
                <>
                  {activeStream === 'microphone' ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-primary/20 to-primary/5">
                      <div className="relative">
                        <div className="absolute inset-0 bg-primary/20 rounded-full animate-ping" style={{ animationDuration: '1.5s' }} />
                        <div className="relative h-24 w-24 rounded-full bg-primary/30 flex items-center justify-center">
                          <Mic className="h-12 w-12 text-primary" />
                        </div>
                      </div>
                      <p className="text-white mt-6 text-lg font-medium">Listening to Device Audio</p>
                      <p className="text-white/60 text-sm mt-2">Audio stream is active</p>
                      <audio ref={audioRef} className="hidden" />
                    </div>
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-gray-900 to-black">
                      <div className="text-center">
                        {activeStream === 'screen' ? (
                          <Monitor className="h-16 w-16 text-white/50 mx-auto mb-4" />
                        ) : (
                          <Camera className="h-16 w-16 text-white/50 mx-auto mb-4" />
                        )}
                        <p className="text-white/70">
                          {connectionStatus === 'connecting' 
                            ? 'Connecting to device...' 
                            : `${activeStream === 'screen' ? 'Screen' : 'Camera'} stream ready`}
                        </p>
                        <p className="text-white/40 text-sm mt-2">
                          Waiting for video data from Android device
                        </p>
                      </div>
                      <video ref={videoRef} className="hidden w-full h-full object-contain" />
                    </div>
                  )}
                  
                  {/* Stream Controls Overlay */}
                  <div className="absolute bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-black/80 to-transparent">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-4">
                        <Button 
                          variant="destructive" 
                          size="sm" 
                          onClick={stopStream}
                          className="gap-2"
                          data-testid="button-stop-stream"
                        >
                          <PhoneOff className="h-4 w-4" />
                          End Stream
                        </Button>
                        
                        {activeStream === 'microphone' && (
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
                          </div>
                        )}
                      </div>
                      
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

            {/* Stream Connection Status */}
            {isStreaming && (
              <div className="mt-4 flex items-center gap-4 text-sm text-muted-foreground">
                <span className="flex items-center gap-2">
                  <div className={`w-2 h-2 rounded-full ${connectionStatus === 'connected' ? 'bg-green-500' : 'bg-yellow-500 animate-pulse'}`} />
                  {connectionStatus === 'connecting' ? 'Establishing connection...' : 'Connected'}
                </span>
                <span>•</span>
                <span>Stream: {activeStream?.toUpperCase()}</span>
              </div>
            )}
          </div>

          {/* Control Panel */}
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
                  {/* Screen Sharing */}
                  <Button
                    variant={activeStream === 'screen' ? "default" : "outline"}
                    className="w-full justify-start gap-3 h-14"
                    onClick={() => startStream('screen')}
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

                  {/* Camera */}
                  <Button
                    variant={activeStream === 'camera' ? "default" : "outline"}
                    className="w-full justify-start gap-3 h-14"
                    onClick={() => startStream('camera')}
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

                  {/* Microphone */}
                  <Button
                    variant={activeStream === 'microphone' ? "default" : "outline"}
                    className="w-full justify-start gap-3 h-14"
                    onClick={() => startStream('microphone')}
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

            {/* Device Info */}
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
                    <dd className="font-medium">{currentDevice?.deviceModel || 'N/A'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Android</dt>
                    <dd className="font-medium">{currentDevice?.androidVersion || 'N/A'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Battery</dt>
                    <dd className="font-medium">{currentDevice?.batteryLevel ? `${currentDevice.batteryLevel}%` : 'N/A'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Status</dt>
                    <dd className={isDeviceOnline ? 'text-green-600 font-medium' : 'text-red-600 font-medium'}>
                      {isDeviceOnline ? 'Online' : 'Offline'}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>

            {/* Important Notice */}
            <Card className="bg-amber-500/10 border-amber-500/20">
              <CardContent className="p-4">
                <p className="text-sm text-amber-800 dark:text-amber-200">
                  <strong>Note:</strong> Real-time streaming requires a stable internet connection on both devices. 
                  The Android device must have the CareGuard app running with required permissions.
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
