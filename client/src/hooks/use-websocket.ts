import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import type { Device, App, ActivityLog } from "@shared/schema";

interface DeviceApps {
  [deviceId: string]: App[];
}

interface WebSocketState {
  isConnected: boolean;
  devices: Device[];
  appsByDevice: DeviceApps;
  allLogs: ActivityLog[];
  sosAlerts: SosAlertData[];
  socketVersion: number;
}

interface SosAlertData {
  id: number;
  deviceId: string;
  status: string;
  location: string | null;
  message: string | null;
  acknowledgedAt: Date | string | null;
  createdAt: Date | string;
}

interface WebSocketMessage {
  tipo: string;
  event?: string;
  devices?: Device[];
  apps?: App[];
  logs?: ActivityLog[];
  newLogs?: ActivityLog[];
  app?: App;
  deviceId?: string;
  sessionId?: string;
  streamType?: string;
  frameData?: string;
  alert?: SosAlertData;
  device?: Device;
}

export function useWebSocket(selectedDeviceId: string | null) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [state, setState] = useState<WebSocketState>({
    isConnected: false,
    devices: [],
    appsByDevice: {},
    allLogs: [],
    sosAlerts: [],
    socketVersion: 0,
  });

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    
    // Increment socket version immediately when creating new WebSocket
    // This ensures effects resubscribe even if connection fails before onopen
    setState(prev => ({ 
      ...prev, 
      socketVersion: prev.socketVersion + 1 
    }));

    ws.onopen = () => {
      console.log("WebSocket connected");
      setState(prev => ({ 
        ...prev, 
        isConnected: true
      }));
      
      // Register as web panel
      ws.send(JSON.stringify({ tipo: "webPanel" }));
    };

    ws.onmessage = (event) => {
      try {
        const message: WebSocketMessage = JSON.parse(event.data);
        console.log("WebSocket message:", message);

        if (message.tipo === "estadoInicial") {
          setState(prev => ({
            ...prev,
            devices: message.devices || [],
            allLogs: message.logs || [],
          }));
        }

        if (message.tipo === "actualizacion") {
          setState(prev => {
            const newState = { ...prev };
            
            // Update devices list
            if (message.devices) {
              newState.devices = message.devices;
            }
            
            // Update apps for a specific device
            if (message.apps && message.deviceId) {
              newState.appsByDevice = {
                ...prev.appsByDevice,
                [message.deviceId]: message.apps,
              };
            }
            
            // Update single app
            if (message.app && message.app.deviceId) {
              const deviceApps = prev.appsByDevice[message.app.deviceId] || [];
              newState.appsByDevice = {
                ...prev.appsByDevice,
                [message.app.deviceId]: deviceApps.map(a => 
                  a.packageName === message.app!.packageName ? message.app! : a
                ),
              };
            }
            
            // Add new logs to the beginning
            if (message.newLogs && message.newLogs.length > 0) {
              newState.allLogs = [...message.newLogs, ...prev.allLogs].slice(0, 100);
            }
            
            // Handle SOS alert acknowledgement
            if (message.event === "sosAlertAcknowledged" && message.alert) {
              newState.sosAlerts = prev.sosAlerts.filter(a => a.id !== message.alert!.id);
            }
            
            return newState;
          });
        }

        // Handle SOS alert
        if (message.tipo === "sosAlert" && message.alert) {
          setState(prev => ({
            ...prev,
            sosAlerts: [message.alert!, ...prev.sosAlerts],
            allLogs: message.newLogs ? [...message.newLogs, ...prev.allLogs].slice(0, 100) : prev.allLogs,
          }));
        }
      } catch (error) {
        console.error("WebSocket message parse error:", error);
      }
    };

    ws.onclose = () => {
      console.log("WebSocket disconnected");
      setState(prev => ({ ...prev, isConnected: false }));
      
      // Attempt to reconnect after 3 seconds
      reconnectTimeoutRef.current = setTimeout(() => {
        connect();
      }, 3000);
    };

    ws.onerror = (error) => {
      console.error("WebSocket error:", error);
    };
  }, []);

  const sendCommand = useCallback((deviceId: string, action: string, packageName: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        tipo: "comando",
        deviceId,
        action,
        packageName,
      }));
    }
  }, []);

  const startStreaming = useCallback((targetDeviceId: string, streamType: 'screen' | 'camera' | 'microphone', cameraFacing?: 'front' | 'back') => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        tipo: "iniciarStreaming",
        targetDeviceId,
        streamType,
        cameraFacing: cameraFacing || "back",
      }));
    }
  }, []);

  const stopStreaming = useCallback((sessionId: string, targetDeviceId: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        tipo: "detenerStreaming",
        sessionId,
        targetDeviceId,
      }));
    }
  }, []);

  const switchCamera = useCallback((targetDeviceId: string, cameraFacing: 'front' | 'back') => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        tipo: "cambiarCamara",
        targetDeviceId,
        cameraFacing,
      }));
    }
  }, []);

  const sendReconnect = useCallback((targetDeviceId: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        tipo: "reconectar",
        targetDeviceId,
      }));
    }
  }, []);

  useEffect(() => {
    connect();
    
    return () => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [connect]);

  // Get apps for selected device
  const appsForDevice = useMemo(() => {
    if (!selectedDeviceId) return [];
    return state.appsByDevice[selectedDeviceId] || [];
  }, [selectedDeviceId, state.appsByDevice]);

  // Get logs filtered by selected device (or all if none selected)
  const logsForDevice = useMemo(() => {
    if (!selectedDeviceId) return state.allLogs;
    return state.allLogs.filter(log => 
      log.deviceId === selectedDeviceId || log.deviceId === null
    );
  }, [selectedDeviceId, state.allLogs]);

  return {
    isConnected: state.isConnected,
    devices: state.devices,
    apps: appsForDevice,
    logs: logsForDevice,
    allLogs: state.allLogs,
    sosAlerts: state.sosAlerts,
    sendCommand,
    startStreaming,
    stopStreaming,
    switchCamera,
    sendReconnect,
    wsRef,
    socketVersion: state.socketVersion,
  };
}
