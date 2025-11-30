import { 
  users, 
  devices, 
  apps, 
  activityLogs,
  type User, 
  type InsertUser,
  type Device,
  type InsertDevice,
  type App,
  type InsertApp,
  type UpdateApp,
  type ActivityLog,
  type InsertActivityLog
} from "@shared/schema";
import { db } from "./db";
import { eq, desc, and } from "drizzle-orm";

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

  // App methods
  getAppsByDevice(deviceId: string): Promise<App[]>;
  getApp(deviceId: string, packageName: string): Promise<App | undefined>;
  upsertApps(apps: InsertApp[]): Promise<void>;
  updateApp(deviceId: string, packageName: string, updates: UpdateApp): Promise<App | undefined>;

  // Activity log methods
  getActivityLogs(deviceId?: string, limit?: number): Promise<ActivityLog[]>;
  createActivityLog(log: InsertActivityLog): Promise<ActivityLog>;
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
}

export const storage = new DatabaseStorage();
