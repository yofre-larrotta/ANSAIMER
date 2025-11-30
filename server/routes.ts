import type { Express } from "express";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { storage } from "./storage";
import { z } from "zod";
import { log } from "./index";

// WebSocket client map (deviceId -> WebSocket)
const deviceConnections = new Map<string, WebSocket>();

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // WebSocket server for Android device communication
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

  wss.on("connection", async (ws: WebSocket) => {
    let deviceId: string | null = null;

    log("New WebSocket connection attempt", "websocket");

    ws.on("message", async (data: Buffer) => {
      try {
        const message = JSON.parse(data.toString());
        log(`Received: ${JSON.stringify(message)}`, "websocket");

        // Handle different message types
        if (message.tipo === "listaDeAplicaciones") {
          // Android device sending app list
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
          await storage.createActivityLog({
            deviceId: currentDeviceId,
            type: "success",
            message: `Device connected: ${currentDeviceId}`,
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
          await storage.createActivityLog({
            deviceId: currentDeviceId,
            type: "info",
            message: `Synced ${aplicaciones.length} applications`,
          });

          ws.send(JSON.stringify({ 
            status: "ok", 
            message: "Apps received and stored" 
          }));
        }
      } catch (error) {
        log(`WebSocket error: ${error}`, "websocket");
        ws.send(JSON.stringify({ status: "error", message: "Invalid message format" }));
      }
    });

    ws.on("close", async () => {
      if (deviceId) {
        deviceConnections.delete(deviceId);
        await storage.updateDeviceConnection(deviceId, false);
        await storage.createActivityLog({
          deviceId,
          type: "error",
          message: `Device disconnected: ${deviceId}`,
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
        const command: any = {};

        if (validatedUpdates.isHidden !== undefined) {
          command.action = validatedUpdates.isHidden ? "OCULTAR_APP" : "MOSTRAR_APP";
          command.paquete = packageName;
          
          await storage.createActivityLog({
            deviceId,
            type: "info",
            message: `Sending command: ${command.action} -> ${updatedApp.label}`,
          });
        }

        if (validatedUpdates.notificationsEnabled !== undefined) {
          command.action = validatedUpdates.notificationsEnabled ? "MOSTRAR_NOTIFICACIONES" : "OCULTAR_NOTIFICACIONES";
          command.paquete = packageName;
          
          await storage.createActivityLog({
            deviceId,
            type: "info",
            message: `Sending command: ${command.action} -> ${updatedApp.label}`,
          });
        }

        if (command.action) {
          deviceWs.send(JSON.stringify(command));
        }
      } else {
        await storage.createActivityLog({
          deviceId,
          type: "warning",
          message: `Device offline - command queued for ${updatedApp.label}`,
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
