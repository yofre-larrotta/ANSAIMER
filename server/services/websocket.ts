import { WebSocket } from 'ws';
import logger from '../utils/logger';

export interface AuthenticatedWS extends WebSocket {
  userId?: string;
  deviceId?: string;
  isAuthenticated?: boolean;
  messageCount?: number;
  lastMessageTime?: number;
  createdAt?: Date;
}

export class WebSocketManager {
  private deviceConnections = new Map<string, AuthenticatedWS>();
  private webPanelConnections = new Set<AuthenticatedWS>();
  private messageRateLimits = new Map<WebSocket, { count: number; resetTime: number }>();
  
  private readonly RATE_LIMIT_WINDOW = 60000; // 1 minute
  private readonly RATE_LIMIT_MAX_MESSAGES = 100; // max messages per window

  registerDeviceConnection(deviceId: string, ws: AuthenticatedWS) {
    // Close existing connection if device reconnects
    const existing = this.deviceConnections.get(deviceId);
    if (existing && existing.readyState === WebSocket.OPEN) {
      existing.close(1000, 'New connection established');
    }

    ws.deviceId = deviceId;
    ws.isAuthenticated = true;
    ws.createdAt = new Date();
    this.deviceConnections.set(deviceId, ws);
    
    logger.info('Device connected', {
      deviceId,
      timestamp: new Date().toISOString()
    });
  }

  registerWebPanelConnection(ws: AuthenticatedWS, userId: string) {
    ws.userId = userId;
    ws.isAuthenticated = true;
    ws.createdAt = new Date();
    this.webPanelConnections.add(ws);
    
    logger.info('Web panel connected', {
      userId,
      timestamp: new Date().toISOString()
    });
  }

  validateRateLimit(ws: WebSocket): boolean {
    const now = Date.now();
    const limit = this.messageRateLimits.get(ws);

    if (!limit) {
      this.messageRateLimits.set(ws, { count: 1, resetTime: now + this.RATE_LIMIT_WINDOW });
      return true;
    }

    if (now > limit.resetTime) {
      this.messageRateLimits.set(ws, { count: 1, resetTime: now + this.RATE_LIMIT_WINDOW });
      return true;
    }

    limit.count++;
    
    if (limit.count > this.RATE_LIMIT_MAX_MESSAGES) {
      logger.warn('Rate limit exceeded', {
        count: limit.count,
        limit: this.RATE_LIMIT_MAX_MESSAGES
      });
      return false;
    }

    return true;
  }

  sendToDevice(deviceId: string, message: object): boolean {
    const ws = this.deviceConnections.get(deviceId);
    
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      logger.warn('Cannot send to device', {
        deviceId,
        reason: ws ? 'connection closed' : 'not connected'
      });
      return false;
    }

    try {
      ws.send(JSON.stringify(message));
      return true;
    } catch (error) {
      logger.error('Error sending to device', error as Error, { deviceId });
      return false;
    }
  }

  broadcastToWebPanels(message: object, filter?: (ws: AuthenticatedWS) => boolean) {
    const payload = JSON.stringify(message);
    let successCount = 0;

    this.webPanelConnections.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) {
        if (!filter || filter(ws)) {
          try {
            ws.send(payload);
            successCount++;
          } catch (error) {
            logger.error('Error broadcasting to panel', error as Error);
          }
        }
      }
    });

    return successCount;
  }

  closeConnection(ws: AuthenticatedWS) {
    if (ws.deviceId) {
      this.deviceConnections.delete(ws.deviceId);
      logger.info('Device disconnected', {
        deviceId: ws.deviceId,
        connectionDuration: ws.createdAt ? 
          Math.round((Date.now() - ws.createdAt.getTime()) / 1000) + 's' : 'unknown'
      });
    }

    this.webPanelConnections.delete(ws);
    this.messageRateLimits.delete(ws);
  }

  getDeviceConnection(deviceId: string): AuthenticatedWS | undefined {
    return this.deviceConnections.get(deviceId);
  }

  isDeviceConnected(deviceId: string): boolean {
    const ws = this.deviceConnections.get(deviceId);
    return ws !== undefined && ws.readyState === WebSocket.OPEN;
  }

  getConnectionStats() {
    return {
      totalDevices: this.deviceConnections.size,
      totalWebPanels: this.webPanelConnections.size,
      activeConnections: this.deviceConnections.size + this.webPanelConnections.size,
      timestamp: new Date().toISOString()
    };
  }

  closeAllConnections() {
    this.deviceConnections.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1000, 'Server shutdown');
      }
    });

    this.webPanelConnections.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1000, 'Server shutdown');
      }
    });

    this.deviceConnections.clear();
    this.webPanelConnections.clear();
    this.messageRateLimits.clear();
    
    logger.info('All WebSocket connections closed');
  }
}

export const wsManager = new WebSocketManager();
