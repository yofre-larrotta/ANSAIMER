import type { Express } from "express";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { storage } from "./storage";
import { z } from "zod";
import { log } from "./index";

// WebSocket client maps
const deviceConnections = new Map<string, WebSocket>(); // Android devices
const webPanelConnections = new Set<WebSocket>(); // Web panel clients

// Broadcast to all web panels
function broadcastToWebPanels(message: object) {
  const payload = JSON.stringify(message);
  webPanelConnections.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  });
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // WebSocket server for all connections
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

  wss.on("connection", async (ws: WebSocket, req) => {
    let deviceId: string | null = null;
    let isWebPanel = false;

    log("New WebSocket connection attempt", "websocket");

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

        // Android device sending app list
        if (message.tipo === "listaDeAplicaciones") {
          const aplicaciones = message.aplicaciones;
          
          // Extract or generate device ID
          const currentDeviceId = message.deviceId || `device_${Date.now()}`;
          deviceId = currentDeviceId;
          
          // Store connection
          deviceConnections.set(currentDeviceId, ws);
          
          // Update or create device
          const existingDevice = await storage.getDevice(currentDeviceId);
          if (!existingDevice) {
            await storage.createDevice({
              deviceId: currentDeviceId,
              deviceName: message.deviceName || "Unknown Device",
            });
          }
          
          await storage.updateDeviceConnection(currentDeviceId, true);
          
          // Log connection
          const connectionLog = await storage.createActivityLog({
            deviceId: currentDeviceId,
            type: "success",
            message: `Device connected: ${message.deviceName || currentDeviceId}`,
          });
          
          // Upsert apps
          const appsToInsert = aplicaciones.map((app: any) => ({
            deviceId: currentDeviceId,
            packageName: app.paquete,
            label: app.nombre,
            category: app.category || null,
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

        // Web panel sending command
        if (message.tipo === "comando") {
          const { deviceId: targetDeviceId, action, packageName } = message;
          const deviceWs = deviceConnections.get(targetDeviceId);
          
          if (deviceWs && deviceWs.readyState === WebSocket.OPEN) {
            deviceWs.send(JSON.stringify({
              action,
              paquete: packageName,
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
      } catch (error) {
        log(`WebSocket error: ${error}`, "websocket");
        ws.send(JSON.stringify({ status: "error", message: "Invalid message format" }));
      }
    });

    ws.on("close", async () => {
      if (isWebPanel) {
        webPanelConnections.delete(ws);
        log("Web Panel disconnected", "websocket");
        return;
      }
      
      if (deviceId) {
        deviceConnections.delete(deviceId);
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
        
        log(`Device disconnected: ${deviceId}`, "websocket");
      }
    });

    ws.on("error", (error) => {
      log(`WebSocket error: ${error}`, "websocket");
    });
  });

  // REST API routes
  
  // Get all devices
  app.get("/api/devices", async (_req, res) => {
    try {
      const devices = await storage.getDevices();
      res.json(devices);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch devices" });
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

  return httpServer;
}
