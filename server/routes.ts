import type { Express } from "express";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { storage } from "./storage";
import { z } from "zod";
import { log } from "./index";
import QRCode from "qrcode";
import { nanoid } from "nanoid";
import { ObjectStorageService } from "./objectStorage";
import multer from "multer";

// WebSocket client maps
const deviceConnections = new Map<string, WebSocket>(); // Android devices
const webPanelConnections = new Set<WebSocket>(); // Web panel clients

// Ping interval for keeping connections alive
const PING_INTERVAL = 25000; // 25 seconds
const pingIntervals = new Map<WebSocket, ReturnType<typeof setInterval>>();
const streamAcksReceived = new Set<string>();

function setupPingPong(ws: WebSocket) {
  const interval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.ping();
    } else {
      clearInterval(interval);
      pingIntervals.delete(ws);
    }
  }, PING_INTERVAL);
  pingIntervals.set(ws, interval);
}

function cleanupPingPong(ws: WebSocket) {
  const interval = pingIntervals.get(ws);
  if (interval) {
    clearInterval(interval);
    pingIntervals.delete(ws);
  }
}

// Broadcast to all web panels
function broadcastToWebPanels(message: object) {
  const payload = JSON.stringify(message);
  webPanelConnections.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  });
}

function sendToDevice(deviceId: string, message: object): boolean {
  const deviceWs = deviceConnections.get(deviceId);
  if (deviceWs && deviceWs.readyState === WebSocket.OPEN) {
    try {
      const msgStr = JSON.stringify(message);
      deviceWs.send(msgStr);
      log(`Sent to device ${deviceId}: ${msgStr.substring(0, 200)}`, "websocket");
      return true;
    } catch (e: any) {
      log(`Error sending to device ${deviceId}: ${e.message}`, "websocket");
      return false;
    }
  }
  log(`Cannot send to device ${deviceId}: ws=${deviceWs ? 'exists' : 'missing'}, readyState=${deviceWs?.readyState}`, "websocket");
  return false;
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // WebSocket server for all connections with increased payload size
  const wss = new WebSocketServer({ 
    server: httpServer, 
    path: "/ws",
    maxPayload: 10 * 1024 * 1024, // 10MB max payload for gallery data
    perMessageDeflate: false, // Disable compression for lower latency
  });

  wss.on("connection", async (ws: WebSocket, req) => {
    let deviceId: string | null = null;
    let isWebPanel = false;

    const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    log(`New WebSocket connection from ${clientIp}, path: ${req.url}`, "websocket");
    
    setupPingPong(ws);
    
    ws.on("pong", () => {
      // Connection is alive
    });

    ws.on("message", async (data: Buffer) => {
      try {
        const message = JSON.parse(data.toString());
        log(`Received: ${JSON.stringify(message)}`, "websocket");

        // Web Panel registration
        if (message.tipo === "webPanel") {
          isWebPanel = true;
          webPanelConnections.add(ws);
          log("Web Panel connected", "websocket");
          
          // Send current state to web panel
          const devices = await storage.getDevices();
          const logs = await storage.getActivityLogs(undefined, 50);
          
          ws.send(JSON.stringify({
            tipo: "estadoInicial",
            devices,
            logs,
          }));
          return;
        }

        // Device pairing via token
        if (message.tipo === "vincular") {
          const token = message.token;
          const pairingToken = await storage.getPairingToken(token);
          
          if (!pairingToken) {
            // Token is used/expired - but check if the device already exists (reconnection)
            const existingDeviceId = message.deviceId;
            if (existingDeviceId) {
              const existingDevice = await storage.getDevice(existingDeviceId);
              if (existingDevice) {
                log(`Device ${existingDeviceId} reconnecting with used token - accepting as reconnect`, "websocket");
                deviceId = existingDeviceId;
                deviceConnections.set(existingDeviceId, ws);
                await storage.updateDeviceConnection(existingDeviceId, true);
                await storage.updateDeviceInfo(existingDeviceId, {
                  deviceName: message.deviceName || existingDevice.deviceName,
                  deviceModel: message.deviceModel || existingDevice.deviceModel,
                  androidVersion: message.androidVersion || existingDevice.androidVersion,
                });
                
                const devices = await storage.getDevices();
                const connectLog = await storage.createActivityLog({
                  deviceId: existingDeviceId,
                  type: "success",
                  message: `Device connected: ${existingDeviceId}`,
                });
                broadcastToWebPanels({
                  tipo: "actualizacion",
                  event: "deviceConnected",
                  deviceId: existingDeviceId,
                  devices,
                  newLogs: [connectLog],
                });
                ws.send(JSON.stringify({ 
                  status: "ok", 
                  message: "Device reconnected successfully",
                  deviceId: existingDeviceId
                }));
                return;
              }
            }
            ws.send(JSON.stringify({ 
              status: "error", 
              message: "Invalid or expired pairing token" 
            }));
            return;
          }
          
          // Use existing device ID if provided, otherwise generate new one
          let useDeviceId = message.deviceId;
          let isNewDevice = false;
          
          if (useDeviceId) {
            // Check if this device already exists
            const existingDevice = await storage.getDevice(useDeviceId);
            if (!existingDevice) {
              // Device ID provided but not found - generate new one
              useDeviceId = `device_${nanoid(10)}`;
              isNewDevice = true;
            }
          } else {
            // No device ID - generate new one
            useDeviceId = `device_${nanoid(10)}`;
            isNewDevice = true;
          }
          
          deviceId = useDeviceId;
          
          if (isNewDevice) {
            // Create new device
            await storage.createDevice({
              deviceId: useDeviceId,
              deviceName: message.deviceName || "Android Device",
              deviceModel: message.deviceModel,
              androidVersion: message.androidVersion,
            });
          } else {
            // Update existing device info
            await storage.updateDeviceInfo(useDeviceId, {
              deviceName: message.deviceName,
              deviceModel: message.deviceModel,
              androidVersion: message.androidVersion,
            });
          }
          
          // Mark token as used
          await storage.usePairingToken(token, useDeviceId);
          
          // Store connection
          deviceConnections.set(useDeviceId, ws);
          await storage.updateDeviceConnection(useDeviceId, true);
          
          // Log pairing
          const pairLog = await storage.createActivityLog({
            deviceId: useDeviceId,
            type: "success",
            message: isNewDevice 
              ? `Device paired successfully: ${message.deviceName || useDeviceId}`
              : `Device reconnected: ${message.deviceName || useDeviceId}`,
          });
          
          // Notify web panels
          const devices = await storage.getDevices();
          broadcastToWebPanels({
            tipo: "actualizacion",
            event: "devicePaired",
            deviceId: useDeviceId,
            devices,
            newLogs: [pairLog],
          });
          
          ws.send(JSON.stringify({ 
            status: "ok", 
            message: "Device paired successfully",
            deviceId: useDeviceId
          }));
          return;
        }

        // Android device sending app list
        if (message.tipo === "listaDeAplicaciones") {
          // Support both Spanish format (aplicaciones) and English format (apps)
          const aplicaciones = message.aplicaciones || message.apps || [];
          
          // Use provided deviceId or generate new one
          const currentDeviceId = message.deviceId || deviceId || `device_${nanoid(10)}`;
          deviceId = currentDeviceId;
          
          // Store connection
          deviceConnections.set(currentDeviceId, ws);
          
          // Update or create device
          const existingDevice = await storage.getDevice(currentDeviceId);
          if (!existingDevice) {
            await storage.createDevice({
              deviceId: currentDeviceId,
              deviceName: message.deviceName || "Unknown Device",
              deviceModel: message.deviceModel,
              androidVersion: message.androidVersion,
            });
          } else {
            await storage.updateDeviceInfo(currentDeviceId, {
              deviceName: message.deviceName || existingDevice.deviceName,
              deviceModel: message.deviceModel || existingDevice.deviceModel,
              androidVersion: message.androidVersion || existingDevice.androidVersion,
              batteryLevel: message.batteryLevel,
              location: message.location,
            });
          }
          
          await storage.updateDeviceConnection(currentDeviceId, true);
          
          // Log connection
          const connectionLog = await storage.createActivityLog({
            deviceId: currentDeviceId,
            type: "success",
            message: `Device connected: ${message.deviceName || currentDeviceId}`,
          });
          
          // Upsert apps - support both Spanish (paquete/nombre) and English (packageName/label) fields
          const appsToInsert = aplicaciones.map((app: any) => ({
            deviceId: currentDeviceId,
            packageName: app.paquete || app.packageName,
            label: app.nombre || app.label,
            category: app.category || app.categoria || null,
          }));
          
          await storage.upsertApps(appsToInsert);
          
          // Log successful sync
          const syncLog = await storage.createActivityLog({
            deviceId: currentDeviceId,
            type: "info",
            message: `Synced ${aplicaciones.length} applications`,
          });

          // Notify web panels
          const updatedApps = await storage.getAppsByDevice(currentDeviceId);
          const devices = await storage.getDevices();
          
          broadcastToWebPanels({
            tipo: "actualizacion",
            event: "deviceConnected",
            deviceId: currentDeviceId,
            devices,
            apps: updatedApps,
            newLogs: [connectionLog, syncLog],
          });

          ws.send(JSON.stringify({ 
            status: "ok", 
            message: "Apps received and stored" 
          }));
        }

        // Gallery/media sync from device
        if (message.tipo === "galeriaSync") {
          // Use deviceId from message if available (Android app sends it)
          const currentDeviceId = message.deviceId || deviceId;
          if (!currentDeviceId) {
            ws.send(JSON.stringify({ status: "error", message: "Device not registered" }));
            return;
          }
          
          // Store deviceId for future messages if not already set
          if (!deviceId) deviceId = currentDeviceId;
          
          const mediaItems = message.items || [];
          for (const item of mediaItems) {
            await storage.createMediaAsset({
              deviceId: currentDeviceId,
              fileName: item.fileName || item.name,
              filePath: item.filePath || item.uri,
              mimeType: item.mimeType || item.type,
              fileSize: item.fileSize || item.size,
              thumbnailUrl: item.thumbnailUrl || item.thumbnail,
              capturedAt: item.capturedAt || item.dateAdded ? new Date(item.capturedAt || item.dateAdded) : null,
            });
          }
          
          const galleryLog = await storage.createActivityLog({
            deviceId: currentDeviceId,
            type: "info",
            message: `Gallery synced: ${mediaItems.length} items`,
          });
          
          broadcastToWebPanels({
            tipo: "actualizacion",
            event: "gallerySynced",
            deviceId: currentDeviceId,
            newLogs: [galleryLog],
          });
          
          ws.send(JSON.stringify({ status: "ok", message: "Gallery synced" }));
        }

        // WebRTC signaling for streaming
        if (message.tipo === "webrtc_signal") {
          // Use deviceId from message if available (Android app sends it)
          const currentDeviceId = message.deviceId || deviceId;
          const { targetType, signal, sessionId, signalType, payload } = message;
          
          log(`WebRTC signal: type=${signalType}, from=${currentDeviceId}, targetType=${targetType}, sessionId=${sessionId}`, "websocket");
          
          // Handle Android app format (signalType + payload)
          const signalData = signal || { type: signalType, payload };
          
          if (targetType === "panel" || currentDeviceId) {
            // Signal from device to web panel
            broadcastToWebPanels({
              tipo: "webrtc_signal",
              from: currentDeviceId,
              signal: signalData,
              signalType: signalType,
              payload: payload,
              sessionId,
            });
          } else if (targetType === "device" && message.targetDeviceId) {
            // Signal from web panel to device
            sendToDevice(message.targetDeviceId, {
              tipo: "webrtc_signal",
              action: "webrtc_signal",
              signal: signalData,
              signalType: signalType,
              payload: payload,
              sessionId,
            });
          }
        }

        // Stream frame from device (image-based streaming)
        if (message.tipo === "streamFrame") {
          const currentDeviceId = message.deviceId || deviceId;
          const { sessionId, frameData, streamType } = message;
          
          log(`Stream frame received: device=${currentDeviceId}, session=${sessionId}, type=${streamType}, dataLen=${frameData?.length || 0}`, "websocket");
          
          if (sessionId && frameData) {
            broadcastToWebPanels({
              tipo: "streamFrame",
              deviceId: currentDeviceId,
              sessionId,
              frameData,
              streamType,
            });
          }
        }

        // Device info update (battery, location, etc.)
        if (message.tipo === "infoDispositivo") {
          // Use deviceId from message if available (Android app sends it)
          const currentDeviceId = message.deviceId || deviceId;
          if (!currentDeviceId) return;
          
          // Check if device exists in database
          const existingDevice = await storage.getDevice(currentDeviceId);
          if (!existingDevice) {
            // Device was deleted or doesn't exist - tell app to re-pair
            ws.send(JSON.stringify({
              tipo: "error",
              code: "DEVICE_NOT_FOUND",
              message: "Dispositivo no registrado. Por favor, vincule de nuevo."
            }));
            return;
          }
          
          // Store deviceId for future messages if not already set
          if (!deviceId) {
            deviceId = currentDeviceId;
            deviceConnections.set(currentDeviceId, ws);
          }
          
          await storage.updateDeviceInfo(currentDeviceId, {
            batteryLevel: message.batteryLevel,
            location: message.location,
          });
          
          await storage.updateDeviceConnection(currentDeviceId, true);
          
          const devices = await storage.getDevices();
          broadcastToWebPanels({
            tipo: "actualizacion",
            event: "deviceInfoUpdated",
            devices,
          });
        }

        // Ping from device - respond with pong to keep connection alive
        if (message.tipo === "ping") {
          const currentDeviceId = message.deviceId || deviceId;
          if (currentDeviceId) {
            // Update device connection mapping
            if (!deviceId) {
              deviceId = currentDeviceId;
              deviceConnections.set(currentDeviceId, ws);
            }
            // Update last seen
            await storage.updateDeviceConnection(currentDeviceId, true);
          }
          ws.send(JSON.stringify({ tipo: "pong", timestamp: Date.now() }));
          return;
        }

        if (message.tipo === "streamAck") {
          const currentDeviceId = message.deviceId || deviceId;
          if (message.sessionId) {
            streamAcksReceived.add(message.sessionId);
            setTimeout(() => streamAcksReceived.delete(message.sessionId), 60000);
          }
          log(`Stream ACK from device ${currentDeviceId}: status=${message.status}, detail=${message.detail}, session=${message.sessionId}`, "websocket");
          broadcastToWebPanels({
            tipo: "streamAck",
            deviceId: currentDeviceId,
            sessionId: message.sessionId,
            streamType: message.streamType,
            status: message.status,
            detail: message.detail,
          });
          return;
        }

        if (message.tipo === "streamError") {
          const currentDeviceId = message.deviceId || deviceId;
          log(`Stream error from device ${currentDeviceId}: ${message.error}`, "websocket");
          broadcastToWebPanels({
            tipo: "streamError",
            deviceId: currentDeviceId,
            sessionId: message.sessionId,
            error: message.error,
          });
          return;
        }

        // SOS alert from device
        if (message.tipo === "sosAlert") {
          const currentDeviceId = message.deviceId || deviceId;
          if (!currentDeviceId) return;
          
          const sosAlert = await storage.createSosAlert({
            deviceId: currentDeviceId,
            location: message.location ? JSON.stringify(message.location) : null,
            message: message.message || null,
          });
          
          const sosLog = await storage.createActivityLog({
            deviceId: currentDeviceId,
            type: "error",
            message: "SOS ALERT! The user is requesting assistance",
          });
          
          // Broadcast SOS alert to all web panels immediately
          broadcastToWebPanels({
            tipo: "sosAlert",
            alert: sosAlert,
            device: await storage.getDevice(currentDeviceId),
            newLogs: [sosLog],
          });
          
          ws.send(JSON.stringify({ status: "ok", message: "SOS alert sent" }));
        }

        // Web panel sending command
        if (message.tipo === "comando") {
          const { deviceId: targetDeviceId, action, packageName } = message;
          const deviceWs = deviceConnections.get(targetDeviceId);
          
          if (deviceWs && deviceWs.readyState === WebSocket.OPEN) {
            deviceWs.send(JSON.stringify({
              action,
              packageName: packageName,
            }));
            
            const commandLog = await storage.createActivityLog({
              deviceId: targetDeviceId,
              type: "info",
              message: `Command sent: ${action} -> ${packageName}`,
            });
            
            broadcastToWebPanels({
              tipo: "actualizacion",
              event: "commandSent",
              newLogs: [commandLog],
            });
          } else {
            const errorLog = await storage.createActivityLog({
              deviceId: targetDeviceId,
              type: "warning",
              message: `Device offline - command queued: ${action}`,
            });
            
            broadcastToWebPanels({
              tipo: "actualizacion",
              event: "commandQueued",
              newLogs: [errorLog],
            });
          }
        }

        // Start streaming session
        if (message.tipo === "iniciarStreaming") {
          const { targetDeviceId, streamType, cameraFacing } = message; // streamType: 'screen', 'camera', 'microphone'
          
          log(`Stream request: type=${streamType}, device=${targetDeviceId}, camera=${cameraFacing || 'back'}, deviceConnected=${deviceConnections.has(targetDeviceId)}`, "websocket");
          
          const sessionId = `stream_${nanoid(12)}`;
          await storage.createStreamSession({
            deviceId: targetDeviceId,
            sessionId,
            type: streamType,
          });
          
          const streamCommand = {
            tipo: "iniciarStreaming",
            action: "START_STREAM",
            sessionId,
            streamType,
            cameraFacing: cameraFacing || "back",
          };
          log(`Sending stream command to device: ${JSON.stringify(streamCommand)}`, "websocket");
          const sent = sendToDevice(targetDeviceId, streamCommand);
          
          if (sent) {
            await storage.updateStreamSessionStatus(sessionId, "active");
            const streamLog = await storage.createActivityLog({
              deviceId: targetDeviceId,
              type: "info",
              message: `Started ${streamType} streaming session${streamType === 'camera' ? ` (${cameraFacing || 'back'} camera)` : ''}`,
            });
            
            broadcastToWebPanels({
              tipo: "actualizacion",
              event: "streamStarted",
              sessionId,
              streamType,
              cameraFacing: cameraFacing || "back",
              deviceId: targetDeviceId,
              newLogs: [streamLog],
            });
            
            setTimeout(() => {
              if (!streamAcksReceived.has(sessionId)) {
                log(`Stream timeout: no ACK received for session ${sessionId} after 15s`, "websocket");
                broadcastToWebPanels({
                  tipo: "streamError",
                  deviceId: targetDeviceId,
                  sessionId,
                  error: "El dispositivo no respondió al comando de streaming. La app puede necesitar ser recompilada o el dispositivo reiniciado.",
                });
              }
            }, 15000);
          } else {
            await storage.updateStreamSessionStatus(sessionId, "failed");
            ws.send(JSON.stringify({ 
              status: "error", 
              message: "Device offline" 
            }));
          }
        }

        // Stop streaming session
        if (message.tipo === "detenerStreaming") {
          const { sessionId, targetDeviceId } = message;
          
          await storage.endStreamSession(sessionId);
          sendToDevice(targetDeviceId, {
            tipo: "detenerStreaming",
            action: "STOP_STREAM",
            sessionId,
          });
          
          const stopLog = await storage.createActivityLog({
            deviceId: targetDeviceId,
            type: "info",
            message: "Streaming session ended",
          });
          
          broadcastToWebPanels({
            tipo: "actualizacion",
            event: "streamEnded",
            sessionId,
            deviceId: targetDeviceId,
            newLogs: [stopLog],
          });
        }

        // Switch camera (front/back)
        if (message.tipo === "cambiarCamara") {
          const { targetDeviceId, cameraFacing } = message;
          
          if (!targetDeviceId || !cameraFacing) {
            ws.send(JSON.stringify({ status: "error", message: "Missing targetDeviceId or cameraFacing" }));
            return;
          }
          
          const sent = sendToDevice(targetDeviceId, {
            action: "SWITCH_CAMERA",
            cameraFacing: cameraFacing,
          });
          
          if (sent) {
            const switchLog = await storage.createActivityLog({
              deviceId: targetDeviceId,
              type: "info",
              message: `Camera switched to ${cameraFacing}`,
            });
            
            broadcastToWebPanels({
              tipo: "actualizacion",
              event: "cameraSwitched",
              deviceId: targetDeviceId,
              cameraFacing: cameraFacing,
              newLogs: [switchLog],
            });
          } else {
            ws.send(JSON.stringify({ status: "error", message: "Device offline" }));
          }
        }

        // Reconnect command - request device to reconnect
        if (message.tipo === "reconectar") {
          const { targetDeviceId } = message;
          
          if (!targetDeviceId) {
            ws.send(JSON.stringify({ status: "error", message: "Missing targetDeviceId" }));
            return;
          }
          
          const deviceWs = deviceConnections.get(targetDeviceId);
          
          if (deviceWs && deviceWs.readyState === WebSocket.OPEN) {
            // Device is connected - send force reconnect command
            deviceWs.send(JSON.stringify({
              action: "FORCE_RECONNECT",
              tipo: "comando"
            }));
            
            ws.send(JSON.stringify({ 
              status: "ok", 
              message: "Reconnection command sent",
              deviceId: targetDeviceId,
              connected: true
            }));
            
            const reconnectLog = await storage.createActivityLog({
              deviceId: targetDeviceId,
              type: "info",
              message: "Force reconnection command sent to device",
            });
            
            broadcastToWebPanels({
              tipo: "actualizacion",
              event: "reconnectStatus",
              deviceId: targetDeviceId,
              status: "sent",
              newLogs: [reconnectLog],
            });
          } else {
            // Device is offline - log the reconnect request
            // The device will reconnect automatically when it comes back online
            const reconnectLog = await storage.createActivityLog({
              deviceId: targetDeviceId,
              type: "warning",
              message: "Reconnection requested - waiting for device to come online",
            });
            
            broadcastToWebPanels({
              tipo: "actualizacion",
              event: "reconnectStatus",
              deviceId: targetDeviceId,
              status: "waiting",
              newLogs: [reconnectLog],
            });
            
            ws.send(JSON.stringify({ 
              status: "pending", 
              message: "Device is offline - will reconnect when available",
              deviceId: targetDeviceId,
              connected: false
            }));
          }
        }

        // Device acknowledges reconnection
        if (message.tipo === "reconexionConfirmada") {
          const currentDeviceId = message.deviceId || deviceId;
          if (!currentDeviceId) return;
          
          const reconnectLog = await storage.createActivityLog({
            deviceId: currentDeviceId,
            type: "success",
            message: "Device reconnected successfully",
          });
          
          const devices = await storage.getDevices();
          broadcastToWebPanels({
            tipo: "actualizacion",
            event: "deviceReconnected",
            deviceId: currentDeviceId,
            devices,
            newLogs: [reconnectLog],
          });
        }

      } catch (error: any) {
        const errMsg = error instanceof Error ? error.message : JSON.stringify(error);
        log(`WebSocket message handler error: ${errMsg}`, "websocket");
        try {
          ws.send(JSON.stringify({ status: "error", message: "Server error processing message" }));
        } catch (_) {}
      }
    });

    ws.on("close", async (code: number, reason: Buffer) => {
      const reasonStr = reason?.toString() || "no reason";
      log(`WebSocket close: code=${code}, reason=${reasonStr}, deviceId=${deviceId}, isWebPanel=${isWebPanel}`, "websocket");
      cleanupPingPong(ws);
      
      if (isWebPanel) {
        webPanelConnections.delete(ws);
        log("Web Panel disconnected", "websocket");
        return;
      }
      
      if (deviceId) {
        deviceConnections.delete(deviceId);
        
        try {
          // Check if device still exists before trying to update/log
          const device = await storage.getDevice(deviceId);
          if (device) {
            await storage.updateDeviceConnection(deviceId, false);
            const disconnectLog = await storage.createActivityLog({
              deviceId,
              type: "error",
              message: `Device disconnected: ${deviceId}`,
            });
            
            // Notify web panels
            const devices = await storage.getDevices();
            broadcastToWebPanels({
              tipo: "actualizacion",
              event: "deviceDisconnected",
              deviceId,
              devices,
              newLogs: [disconnectLog],
            });
          }
        } catch (error) {
          // Device may have been deleted, ignore the error
          log(`Could not log disconnect for ${deviceId}: device may have been deleted`, "websocket");
        }
        
        log(`Device disconnected: ${deviceId}`, "websocket");
      }
    });

    ws.on("error", (error: any) => {
      const errMsg = error instanceof Error ? error.message : JSON.stringify(error);
      log(`WebSocket connection error: ${errMsg}`, "websocket");
    });
  });

  // REST API routes

  // Health check endpoint for deployment
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: Date.now() });
  });
  
  // Generate pairing token and QR code
  app.post("/api/pairing/generate", async (_req, res) => {
    try {
      const token = nanoid(16);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
      
      await storage.createPairingToken(token, expiresAt);
      
      // Generate pairing URL
      const protocol = _req.headers['x-forwarded-proto'] || _req.protocol;
      const host = _req.headers.host;
      const pairingUrl = `${protocol}://${host}/pair/${token}`;
      
      // Generate QR code
      const qrCode = await QRCode.toDataURL(pairingUrl, {
        width: 300,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
      });
      
      await storage.createActivityLog({
        deviceId: null,
        type: "info",
        message: "Pairing QR code generated",
      });
      
      res.json({
        token,
        pairingUrl,
        qrCode,
        expiresAt: expiresAt.toISOString(),
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to generate pairing code" });
    }
  });

  // Validate pairing token
  app.get("/api/pairing/validate/:token", async (req, res) => {
    try {
      const { token } = req.params;
      const pairingToken = await storage.getPairingToken(token);
      
      if (!pairingToken) {
        return res.status(404).json({ valid: false, message: "Invalid or expired token" });
      }
      
      res.json({ 
        valid: true, 
        expiresAt: pairingToken.expiresAt.toISOString() 
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to validate token" });
    }
  });

  // Get all devices
  app.get("/api/devices", async (_req, res) => {
    try {
      const devices = await storage.getDevices();
      res.json(devices);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch devices" });
    }
  });

  // Update device name
  app.patch("/api/devices/:deviceId", async (req, res) => {
    try {
      const { deviceId } = req.params;
      const { deviceName } = req.body;
      
      if (!deviceName || typeof deviceName !== 'string' || deviceName.trim().length === 0) {
        return res.status(400).json({ message: "Device name is required" });
      }
      
      const device = await storage.getDevice(deviceId);
      if (!device) {
        return res.status(404).json({ message: "Device not found" });
      }
      
      const oldName = device.deviceName;
      const newName = deviceName.trim();
      
      await storage.updateDeviceInfo(deviceId, { deviceName: newName });
      
      await storage.createActivityLog({
        deviceId,
        type: "info",
        message: `Device renamed: "${oldName}" → "${newName}"`,
      });
      
      const updatedDevices = await storage.getDevices();
      const logs = await storage.getActivityLogs(undefined, 50);
      
      broadcastToWebPanels({
        tipo: "actualizacion",
        event: "deviceRenamed",
        deviceId,
        devices: updatedDevices,
        newLogs: logs.slice(0, 1),
      });
      
      res.json({ success: true, deviceName: newName });
    } catch (error) {
      console.error("Error renaming device:", error);
      res.status(500).json({ message: "Failed to rename device" });
    }
  });

  // Delete a device
  app.delete("/api/devices/:deviceId", async (req, res) => {
    try {
      const { deviceId } = req.params;
      
      // Get device info before deleting for the log message
      const device = await storage.getDevice(deviceId);
      const deviceName = device?.deviceName || deviceId;
      
      // Create log entry BEFORE deleting (use null deviceId to avoid FK issues)
      await storage.createActivityLog({
        deviceId: null,
        type: "warning",
        message: `Device deleted: ${deviceName}`,
      });
      
      // Delete the device and all related data
      await storage.deleteDevice(deviceId);
      
      // Get updated devices list
      const updatedDevices = await storage.getDevices();
      
      // Broadcast update to web panels with updated devices list
      broadcastToWebPanels({
        tipo: "actualizacion",
        event: "deviceDeleted",
        deviceId,
        devices: updatedDevices,
      });
      
      res.json({ success: true, message: "Device deleted successfully" });
    } catch (error) {
      console.error("Error deleting device:", error);
      res.status(500).json({ message: "Failed to delete device" });
    }
  });

  // Get apps for a specific device
  app.get("/api/devices/:deviceId/apps", async (req, res) => {
    try {
      const { deviceId } = req.params;
      const apps = await storage.getAppsByDevice(deviceId);
      res.json(apps);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch apps" });
    }
  });

  // Get gallery for a specific device
  app.get("/api/devices/:deviceId/gallery", async (req, res) => {
    try {
      const { deviceId } = req.params;
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      const gallery = await storage.getMediaAssets(deviceId, limit);
      res.json(gallery);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch gallery" });
    }
  });

  // Request gallery sync from device
  app.post("/api/devices/:deviceId/gallery/sync", async (req, res) => {
    try {
      const { deviceId } = req.params;
      const deviceWs = deviceConnections.get(deviceId);
      
      if (!deviceWs || deviceWs.readyState !== WebSocket.OPEN) {
        return res.status(400).json({ message: "Device is offline" });
      }
      
      deviceWs.send(JSON.stringify({ action: "SYNC_GALLERY" }));
      
      await storage.createActivityLog({
        deviceId,
        type: "info",
        message: "Gallery sync requested",
      });
      
      res.json({ message: "Gallery sync requested" });
    } catch (error) {
      res.status(500).json({ message: "Failed to request gallery sync" });
    }
  });

  // Delete image from gallery (also sends command to device to delete file)
  app.delete("/api/devices/:deviceId/gallery/:imageId", async (req, res) => {
    try {
      const { deviceId, imageId } = req.params;
      const { filePath } = req.body;
      
      // Delete from database
      await storage.deleteMediaAsset(parseInt(imageId));
      
      // Send command to device to delete the actual file
      const deviceWs = deviceConnections.get(deviceId);
      if (deviceWs && deviceWs.readyState === WebSocket.OPEN) {
        deviceWs.send(JSON.stringify({ 
          action: "DELETE_FILE", 
          filePath: filePath 
        }));
      }
      
      const deleteLog = await storage.createActivityLog({
        deviceId,
        type: "warning",
        message: `Image deleted: ${filePath?.split('/').pop() || 'unknown'}`,
      });
      
      broadcastToWebPanels({
        tipo: "actualizacion",
        event: "galleryImageDeleted",
        imageId: parseInt(imageId),
        deviceId,
        newLogs: [deleteLog],
      });
      
      res.json({ message: "Image deleted" });
    } catch (error) {
      res.status(500).json({ message: "Failed to delete image" });
    }
  });

  // Update app settings (hide/show, enable/disable notifications)
  app.patch("/api/devices/:deviceId/apps/:packageName", async (req, res) => {
    try {
      const { deviceId, packageName } = req.params;
      const updates = req.body;

      // Validate updates
      const updateSchema = z.object({
        isHidden: z.boolean().optional(),
        notificationsEnabled: z.boolean().optional(),
      });

      const validatedUpdates = updateSchema.parse(updates);
      
      // Update in database
      const updatedApp = await storage.updateApp(deviceId, packageName, validatedUpdates);

      if (!updatedApp) {
        return res.status(404).json({ message: "App not found" });
      }

      // Send command to Android device via WebSocket
      const deviceWs = deviceConnections.get(deviceId);
      if (deviceWs && deviceWs.readyState === WebSocket.OPEN) {
        if (validatedUpdates.isHidden !== undefined) {
          const action = validatedUpdates.isHidden ? "OCULTAR_APP" : "MOSTRAR_APP";
          deviceWs.send(JSON.stringify({ action, paquete: packageName }));
          
          const cmdLog = await storage.createActivityLog({
            deviceId,
            type: "info",
            message: `Sending command: ${action} -> ${updatedApp.label}`,
          });
          
          broadcastToWebPanels({
            tipo: "actualizacion",
            event: "appUpdated",
            app: updatedApp,
            newLogs: [cmdLog],
          });
        }

        if (validatedUpdates.notificationsEnabled !== undefined) {
          const action = validatedUpdates.notificationsEnabled ? "MOSTRAR_NOTIFICACIONES" : "OCULTAR_NOTIFICACIONES";
          deviceWs.send(JSON.stringify({ action, paquete: packageName }));
          
          const cmdLog = await storage.createActivityLog({
            deviceId,
            type: "info",
            message: `Sending command: ${action} -> ${updatedApp.label}`,
          });
          
          broadcastToWebPanels({
            tipo: "actualizacion",
            event: "appUpdated",
            app: updatedApp,
            newLogs: [cmdLog],
          });
        }
      } else {
        const warnLog = await storage.createActivityLog({
          deviceId,
          type: "warning",
          message: `Device offline - command queued for ${updatedApp.label}`,
        });
        
        broadcastToWebPanels({
          tipo: "actualizacion",
          event: "commandQueued",
          newLogs: [warnLog],
        });
      }

      res.json(updatedApp);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid update data", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to update app" });
    }
  });

  // Get activity logs
  app.get("/api/logs", async (req, res) => {
    try {
      const deviceId = req.query.deviceId as string | undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      
      const logs = await storage.getActivityLogs(deviceId, limit);
      res.json(logs);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch logs" });
    }
  });

  // Clear all activity logs
  app.delete("/api/logs", async (_req, res) => {
    try {
      await storage.clearActivityLogs();
      
      // Broadcast to web panels
      broadcastToWebPanels({
        tipo: "actualizacion",
        event: "logsCleared",
        logs: [],
      });
      
      res.json({ success: true, message: "Logs cleared successfully" });
    } catch (error) {
      console.error("Error clearing logs:", error);
      res.status(500).json({ message: "Failed to clear logs" });
    }
  });

  // Get active SOS alerts
  app.get("/api/sos-alerts", async (_req, res) => {
    try {
      const alerts = await storage.getActiveSosAlerts();
      res.json(alerts);
    } catch (error) {
      console.error("Error fetching SOS alerts:", error);
      res.status(500).json({ message: "Failed to fetch SOS alerts" });
    }
  });

  // Acknowledge SOS alert
  app.post("/api/sos-alerts/:id/acknowledge", async (req, res) => {
    try {
      const { id } = req.params;
      const alert = await storage.acknowledgeSosAlert(parseInt(id));
      
      if (!alert) {
        return res.status(404).json({ message: "Alert not found" });
      }
      
      const ackLog = await storage.createActivityLog({
        deviceId: alert.deviceId,
        type: "success",
        message: "SOS alert acknowledged by administrator",
      });
      
      broadcastToWebPanels({
        tipo: "actualizacion",
        event: "sosAlertAcknowledged",
        alert,
        newLogs: [ackLog],
      });
      
      res.json(alert);
    } catch (error) {
      console.error("Error acknowledging SOS alert:", error);
      res.status(500).json({ message: "Failed to acknowledge SOS alert" });
    }
  });

  // Get app download info and QR code
  app.get("/api/app/download-info", async (req, res) => {
    try {
      const protocol = req.headers['x-forwarded-proto'] || req.protocol;
      const host = req.headers.host;
      const downloadUrl = `${protocol}://${host}/api/app/download`;
      
      let apkExists = false;
      let fileSize = 0;
      
      // Try Object Storage first (for production)
      try {
        const objectStorage = new ObjectStorageService();
        const apkInfo = await objectStorage.getAPKInfo('careguard.apk');
        apkExists = apkInfo.exists;
        fileSize = apkInfo.size;
      } catch (objError) {
        // Object Storage not available
      }
      
      // If not found in Object Storage, check filesystem
      if (!apkExists) {
        try {
          const fs = await import('fs');
          const path = await import('path');
          const apkPath = path.join(process.cwd(), 'public', 'downloads', 'careguard.apk');
          apkExists = fs.existsSync(apkPath);
          if (apkExists) {
            const stats = fs.statSync(apkPath);
            fileSize = stats.size;
          }
        } catch (fsError) {
          console.log("Filesystem check failed:", fsError);
        }
      }
      
      // Generate QR code for download
      const qrCode = await QRCode.toDataURL(downloadUrl, {
        width: 300,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#ffffff',
        },
      });
      
      res.json({
        downloadUrl,
        qrCode,
        apkExists,
        fileSize,
        fileName: 'careguard.apk',
        version: '1.0.0'
      });
    } catch (error) {
      console.error("Error getting download info:", error);
      res.status(500).json({ message: "Failed to get download info" });
    }
  });

  // Download APK file
  app.get("/api/app/download", async (req, res) => {
    try {
      // Try Object Storage first (for production)
      try {
        const objectStorage = new ObjectStorageService();
        const apkFile = await objectStorage.getAPKFile('careguard.apk');
        if (apkFile) {
          res.setHeader('Content-Disposition', 'attachment; filename=careguard.apk');
          await objectStorage.downloadObject(apkFile, res);
          return;
        }
      } catch (objError) {
        console.log("Object Storage not available, trying filesystem...");
      }
      
      // Fallback to filesystem (for development)
      const fs = await import('fs');
      const path = await import('path');
      const apkPath = path.join(process.cwd(), 'public', 'downloads', 'careguard.apk');
      
      if (!fs.existsSync(apkPath)) {
        return res.status(404).json({ 
          message: "APK file not found. Please upload careguard.apk" 
        });
      }
      
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment; filename=careguard.apk');
      
      const fileStream = fs.createReadStream(apkPath);
      fileStream.pipe(res);
    } catch (error) {
      console.error("Error downloading APK:", error);
      res.status(500).json({ message: "Failed to download APK" });
    }
  });

  // Chunked APK upload system
  const chunkUpload = multer({ 
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }
  });

  const pendingUploads = new Map<string, { chunks: Map<number, Buffer>; totalChunks: number; fileName: string; fileSize: number; createdAt: number }>();

  // Cleanup stale uploads every 10 minutes
  setInterval(() => {
    const now = Date.now();
    for (const [id, upload] of pendingUploads) {
      if (now - upload.createdAt > 30 * 60 * 1000) {
        pendingUploads.delete(id);
        console.log(`Cleaned up stale upload: ${id}`);
      }
    }
  }, 10 * 60 * 1000);

  app.post("/api/app/upload/init", async (req, res) => {
    try {
      const { fileName, fileSize, totalChunks } = req.body;
      if (!fileName || !fileSize || !totalChunks) {
        res.status(400).json({ message: "Faltan parámetros" });
        return;
      }
      const uploadId = nanoid(16);
      pendingUploads.set(uploadId, { 
        chunks: new Map(), 
        totalChunks, 
        fileName, 
        fileSize, 
        createdAt: Date.now() 
      });
      console.log(`Upload iniciado: ${uploadId} - ${fileName} (${fileSize} bytes, ${totalChunks} chunks)`);
      res.json({ uploadId });
    } catch (error) {
      console.error("Error iniciando upload:", error);
      res.status(500).json({ message: "Error al iniciar subida" });
    }
  });

  app.post("/api/app/upload/chunk", chunkUpload.single('chunk'), async (req, res) => {
    try {
      const chunkIndex = parseInt(req.body.chunkIndex);
      const uploadId = req.body.uploadId;

      if (!uploadId || isNaN(chunkIndex)) {
        res.status(400).json({ message: "Faltan parámetros del chunk" });
        return;
      }

      const uploadSession = pendingUploads.get(uploadId);
      if (!uploadSession) {
        res.status(404).json({ message: "Sesión de subida no encontrada" });
        return;
      }

      const chunkBuffer = req.file?.buffer;
      if (!chunkBuffer || chunkBuffer.length === 0) {
        res.status(400).json({ message: "Chunk vacío" });
        return;
      }

      uploadSession.chunks.set(chunkIndex, chunkBuffer);
      console.log(`Chunk ${chunkIndex + 1}/${uploadSession.totalChunks} recibido (${chunkBuffer.length} bytes)`);
      
      res.json({ 
        received: chunkIndex, 
        total: uploadSession.totalChunks,
        progress: Math.round(((chunkIndex + 1) / uploadSession.totalChunks) * 100)
      });
    } catch (error) {
      console.error("Error recibiendo chunk:", error);
      res.status(500).json({ message: "Error al recibir chunk" });
    }
  });

  app.post("/api/app/upload/complete", async (req, res) => {
    try {
      const { uploadId, totalChunks } = req.body;
      
      const uploadSession = pendingUploads.get(uploadId);
      if (!uploadSession) {
        res.status(404).json({ message: "Sesión de subida no encontrada" });
        return;
      }

      if (uploadSession.chunks.size !== totalChunks) {
        res.status(400).json({ 
          message: `Faltan chunks: recibidos ${uploadSession.chunks.size}/${totalChunks}` 
        });
        return;
      }

      const sortedChunks: Buffer[] = [];
      for (let i = 0; i < totalChunks; i++) {
        const chunk = uploadSession.chunks.get(i);
        if (!chunk) {
          res.status(400).json({ message: `Falta el chunk ${i}` });
          return;
        }
        sortedChunks.push(chunk);
      }
      const buffer = Buffer.concat(sortedChunks);
      console.log(`APK ensamblado: ${buffer.length} bytes`);

      pendingUploads.delete(uploadId);

      // Try Object Storage first (for production)
      try {
        const objectStorage = new ObjectStorageService();
        try {
          await objectStorage.deleteAPK('careguard.apk');
        } catch (_) {}
        await objectStorage.uploadAPK(buffer, 'careguard.apk');
        console.log("APK subido a Object Storage correctamente");
        res.json({ message: "APK actualizado correctamente", size: buffer.length, storage: "cloud" });
        return;
      } catch (objError) {
        console.log("Object Storage no disponible, usando filesystem...", objError);
      }

      // Fallback to filesystem
      const fs = await import('fs');
      const path = await import('path');
      const downloadsDir = path.join(process.cwd(), 'public', 'downloads');
      if (!fs.existsSync(downloadsDir)) {
        fs.mkdirSync(downloadsDir, { recursive: true });
      }
      const apkPath = path.join(downloadsDir, 'careguard.apk');
      if (fs.existsSync(apkPath)) {
        fs.unlinkSync(apkPath);
      }
      fs.writeFileSync(apkPath, buffer);
      console.log("APK guardado en filesystem");
      res.json({ message: "APK actualizado correctamente", size: buffer.length, storage: "local" });
    } catch (error) {
      console.error("Error completando upload:", error);
      res.status(500).json({ message: "Error al completar la subida" });
    }
  });

  // Delete APK file
  app.delete("/api/app/delete", async (_req, res) => {
    try {
      let deleted = false;
      
      // Try Object Storage first (for production)
      try {
        const objectStorage = new ObjectStorageService();
        deleted = await objectStorage.deleteAPK('careguard.apk');
        if (deleted) {
          console.log("APK deleted from Object Storage");
        }
      } catch (objError) {
        console.log("Object Storage not available, trying filesystem...", objError);
      }
      
      // Also try to delete from filesystem
      try {
        const fs = await import('fs');
        const path = await import('path');
        const apkPath = path.join(process.cwd(), 'public', 'downloads', 'careguard.apk');
        
        if (fs.existsSync(apkPath)) {
          fs.unlinkSync(apkPath);
          deleted = true;
          console.log("APK deleted from filesystem");
        }
      } catch (fsError) {
        console.log("Filesystem delete error:", fsError);
      }
      
      if (deleted) {
        res.json({ message: "APK eliminado correctamente", deleted: true });
      } else {
        res.status(404).json({ message: "No se encontró ningún APK para eliminar", deleted: false });
      }
    } catch (error) {
      console.error("Error deleting APK:", error);
      res.status(500).json({ message: "Error al eliminar el APK" });
    }
  });

  return httpServer;
}
