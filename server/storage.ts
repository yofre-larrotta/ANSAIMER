import { 
  users, 
  devices, 
  apps, 
  activityLogs,
  pairingTokens,
  mediaAssets,
  streamSessions,
  sosAlerts,
  type User, 
  type InsertUser,
  type Device,
  type InsertDevice,
  type App,
  type InsertApp,
  type UpdateApp,
  type ActivityLog,
  type InsertActivityLog,
  type PairingToken,
  type MediaAsset,
  type InsertMediaAsset,
  type StreamSession,
  type InsertStreamSession,
  type SosAlert,
  type InsertSosAlert
} from "@shared/schema";
import { db } from "./db";
import { eq, desc, and, gt, lt } from "drizzle-orm";

export interface IStorage {
  // User methods
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;

  // Device methods
  getDevices(): Promise<Device[]>;
  getDevice(deviceId: string): Promise<Device | undefined>;
  createDevice(device: InsertDevice): Promise<Device>;
  updateDeviceConnection(deviceId: string, isConnected: boolean): Promise<void>;
  updateDeviceLastSeen(deviceId: string): Promise<void>;
  updateDeviceInfo(deviceId: string, info: Partial<Device>): Promise<void>;
  deleteDevice(deviceId: string): Promise<void>;

  // App methods
  getAppsByDevice(deviceId: string): Promise<App[]>;
  getApp(deviceId: string, packageName: string): Promise<App | undefined>;
  upsertApps(apps: InsertApp[]): Promise<void>;
  updateApp(deviceId: string, packageName: string, updates: UpdateApp): Promise<App | undefined>;

  // Activity log methods
  getActivityLogs(deviceId?: string, limit?: number): Promise<ActivityLog[]>;
  createActivityLog(log: InsertActivityLog): Promise<ActivityLog>;
  clearActivityLogs(): Promise<void>;

  // Pairing token methods
  createPairingToken(token: string, expiresAt: Date): Promise<PairingToken>;
  getPairingToken(token: string): Promise<PairingToken | undefined>;
  usePairingToken(token: string, deviceId: string): Promise<void>;
  cleanupExpiredTokens(): Promise<void>;

  // Media asset methods
  getMediaAssets(deviceId: string, limit?: number): Promise<MediaAsset[]>;
  createMediaAsset(asset: InsertMediaAsset): Promise<MediaAsset>;
  deleteMediaAsset(id: number): Promise<void>;

  // Stream session methods
  createStreamSession(session: InsertStreamSession): Promise<StreamSession>;
  getStreamSession(sessionId: string): Promise<StreamSession | undefined>;
  updateStreamSessionStatus(sessionId: string, status: string): Promise<void>;
  endStreamSession(sessionId: string): Promise<void>;

  // SOS alert methods
  createSosAlert(alert: InsertSosAlert): Promise<SosAlert>;
  getActiveSosAlerts(): Promise<SosAlert[]>;
  acknowledgeSosAlert(id: number): Promise<SosAlert | undefined>;
}

export class DatabaseStorage implements IStorage {
  // User methods
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user || undefined;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user || undefined;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db
      .insert(users)
      .values(insertUser)
      .returning();
    return user;
  }

  // Device methods
  async getDevices(): Promise<Device[]> {
    return db.select().from(devices).orderBy(desc(devices.lastSeen));
  }

  async getDevice(deviceId: string): Promise<Device | undefined> {
    const [device] = await db.select().from(devices).where(eq(devices.deviceId, deviceId));
    return device || undefined;
  }

  async createDevice(device: InsertDevice): Promise<Device> {
    const [newDevice] = await db
      .insert(devices)
      .values(device)
      .returning();
    return newDevice;
  }

  async updateDeviceConnection(deviceId: string, isConnected: boolean): Promise<void> {
    await db
      .update(devices)
      .set({ isConnected, lastSeen: new Date() })
      .where(eq(devices.deviceId, deviceId));
  }

  async updateDeviceLastSeen(deviceId: string): Promise<void> {
    await db
      .update(devices)
      .set({ lastSeen: new Date() })
      .where(eq(devices.deviceId, deviceId));
  }

  async updateDeviceInfo(deviceId: string, info: Partial<Device>): Promise<void> {
    await db
      .update(devices)
      .set({ ...info, lastSeen: new Date() })
      .where(eq(devices.deviceId, deviceId));
  }

  async deleteDevice(deviceId: string): Promise<void> {
    // Use transaction to ensure all deletes succeed or none do
    await db.transaction(async (tx) => {
      // Delete related data first (order matters for foreign keys)
      await tx.delete(apps).where(eq(apps.deviceId, deviceId));
      await tx.delete(mediaAssets).where(eq(mediaAssets.deviceId, deviceId));
      await tx.delete(streamSessions).where(eq(streamSessions.deviceId, deviceId));
      await tx.delete(activityLogs).where(eq(activityLogs.deviceId, deviceId));
      await tx.delete(pairingTokens).where(eq(pairingTokens.deviceId, deviceId));
      // Delete the device
      await tx.delete(devices).where(eq(devices.deviceId, deviceId));
    });
  }

  // App methods
  async getAppsByDevice(deviceId: string): Promise<App[]> {
    return db.select().from(apps).where(eq(apps.deviceId, deviceId));
  }

  async getApp(deviceId: string, packageName: string): Promise<App | undefined> {
    const [app] = await db
      .select()
      .from(apps)
      .where(and(eq(apps.deviceId, deviceId), eq(apps.packageName, packageName)));
    return app || undefined;
  }

  async upsertApps(appsToUpsert: InsertApp[]): Promise<void> {
    for (const app of appsToUpsert) {
      await db
        .insert(apps)
        .values(app)
        .onConflictDoUpdate({
          target: [apps.deviceId, apps.packageName],
          set: {
            label: app.label,
            category: app.category,
            updatedAt: new Date(),
          },
        });
    }
  }

  async updateApp(deviceId: string, packageName: string, updates: UpdateApp): Promise<App | undefined> {
    const [updated] = await db
      .update(apps)
      .set({ ...updates, updatedAt: new Date() })
      .where(and(eq(apps.deviceId, deviceId), eq(apps.packageName, packageName)))
      .returning();
    return updated || undefined;
  }

  // Activity log methods
  async getActivityLogs(deviceId?: string, limit: number = 50): Promise<ActivityLog[]> {
    let query = db.select().from(activityLogs);
    
    if (deviceId) {
      query = query.where(eq(activityLogs.deviceId, deviceId)) as any;
    }
    
    return query.orderBy(desc(activityLogs.timestamp)).limit(limit);
  }

  async createActivityLog(log: InsertActivityLog): Promise<ActivityLog> {
    const [newLog] = await db
      .insert(activityLogs)
      .values(log)
      .returning();
    return newLog;
  }

  async clearActivityLogs(): Promise<void> {
    await db.delete(activityLogs);
  }

  // Pairing token methods
  async createPairingToken(token: string, expiresAt: Date): Promise<PairingToken> {
    const [newToken] = await db
      .insert(pairingTokens)
      .values({ token, expiresAt })
      .returning();
    return newToken;
  }

  async getPairingToken(token: string): Promise<PairingToken | undefined> {
    const [pairingToken] = await db
      .select()
      .from(pairingTokens)
      .where(and(
        eq(pairingTokens.token, token),
        eq(pairingTokens.used, false),
        gt(pairingTokens.expiresAt, new Date())
      ));
    return pairingToken || undefined;
  }

  async usePairingToken(token: string, deviceId: string): Promise<void> {
    await db
      .update(pairingTokens)
      .set({ used: true, deviceId })
      .where(eq(pairingTokens.token, token));
  }

  async cleanupExpiredTokens(): Promise<void> {
    await db
      .delete(pairingTokens)
      .where(lt(pairingTokens.expiresAt, new Date()));
  }

  // Media asset methods
  async getMediaAssets(deviceId: string, limit: number = 50): Promise<MediaAsset[]> {
    return db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.deviceId, deviceId))
      .orderBy(desc(mediaAssets.syncedAt))
      .limit(limit);
  }

  async createMediaAsset(asset: InsertMediaAsset): Promise<MediaAsset> {
    const [newAsset] = await db
      .insert(mediaAssets)
      .values(asset)
      .returning();
    return newAsset;
  }

  async deleteMediaAsset(id: number): Promise<void> {
    await db.delete(mediaAssets).where(eq(mediaAssets.id, id));
  }

  // Stream session methods
  async createStreamSession(session: InsertStreamSession): Promise<StreamSession> {
    const [newSession] = await db
      .insert(streamSessions)
      .values(session)
      .returning();
    return newSession;
  }

  async getStreamSession(sessionId: string): Promise<StreamSession | undefined> {
    const [session] = await db
      .select()
      .from(streamSessions)
      .where(eq(streamSessions.sessionId, sessionId));
    return session || undefined;
  }

  async updateStreamSessionStatus(sessionId: string, status: string): Promise<void> {
    const updates: any = { status };
    if (status === 'active') {
      updates.startedAt = new Date();
    }
    await db
      .update(streamSessions)
      .set(updates)
      .where(eq(streamSessions.sessionId, sessionId));
  }

  async endStreamSession(sessionId: string): Promise<void> {
    await db
      .update(streamSessions)
      .set({ status: 'ended', endedAt: new Date() })
      .where(eq(streamSessions.sessionId, sessionId));
  }

  // SOS alert methods
  async createSosAlert(alert: InsertSosAlert): Promise<SosAlert> {
    const [newAlert] = await db
      .insert(sosAlerts)
      .values(alert)
      .returning();
    return newAlert;
  }

  async getActiveSosAlerts(): Promise<SosAlert[]> {
    return db
      .select()
      .from(sosAlerts)
      .where(eq(sosAlerts.status, 'active'))
      .orderBy(desc(sosAlerts.createdAt));
  }

  async acknowledgeSosAlert(id: number): Promise<SosAlert | undefined> {
    const [updatedAlert] = await db
      .update(sosAlerts)
      .set({ status: 'acknowledged', acknowledgedAt: new Date() })
      .where(eq(sosAlerts.id, id))
      .returning();
    return updatedAlert || undefined;
  }
}

export const storage = new DatabaseStorage();
