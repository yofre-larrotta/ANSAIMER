import { sql } from "drizzle-orm";
import { pgTable, text, varchar, serial, timestamp, boolean, jsonb, integer, unique } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
});

export const devices = pgTable("devices", {
  id: serial("id").primaryKey(),
  deviceId: text("device_id").notNull().unique(),
  deviceName: text("device_name").notNull(),
  deviceModel: text("device_model"),
  androidVersion: text("android_version"),
  lastSeen: timestamp("last_seen").notNull().defaultNow(),
  isConnected: boolean("is_connected").notNull().default(false),
  batteryLevel: integer("battery_level"),
  location: text("location"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const apps = pgTable("apps", {
  id: serial("id").primaryKey(),
  deviceId: text("device_id").notNull().references(() => devices.deviceId),
  packageName: text("package_name").notNull(),
  label: text("label").notNull(),
  category: text("category"),
  isHidden: boolean("is_hidden").notNull().default(false),
  notificationsEnabled: boolean("notifications_enabled").notNull().default(true),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  devicePackageUnique: unique().on(table.deviceId, table.packageName),
}));

export const activityLogs = pgTable("activity_logs", {
  id: serial("id").primaryKey(),
  deviceId: text("device_id").references(() => devices.deviceId),
  type: text("type").notNull(),
  message: text("message").notNull(),
  metadata: jsonb("metadata"),
  timestamp: timestamp("timestamp").notNull().defaultNow(),
});

export const pairingTokens = pgTable("pairing_tokens", {
  id: serial("id").primaryKey(),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  used: boolean("used").notNull().default(false),
  deviceId: text("device_id").references(() => devices.deviceId),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const mediaAssets = pgTable("media_assets", {
  id: serial("id").primaryKey(),
  deviceId: text("device_id").notNull().references(() => devices.deviceId),
  fileName: text("file_name").notNull(),
  filePath: text("file_path").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size"),
  thumbnailUrl: text("thumbnail_url"),
  capturedAt: timestamp("captured_at"),
  syncedAt: timestamp("synced_at").notNull().defaultNow(),
});

export const streamSessions = pgTable("stream_sessions", {
  id: serial("id").primaryKey(),
  deviceId: text("device_id").notNull().references(() => devices.deviceId),
  sessionId: text("session_id").notNull().unique(),
  type: text("type").notNull(),
  status: text("status").notNull().default("pending"),
  startedAt: timestamp("started_at"),
  endedAt: timestamp("ended_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const sosAlerts = pgTable("sos_alerts", {
  id: serial("id").primaryKey(),
  deviceId: text("device_id").notNull().references(() => devices.deviceId),
  status: text("status").notNull().default("active"),
  location: text("location"),
  message: text("message"),
  acknowledgedAt: timestamp("acknowledged_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// User schemas
export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

// Device schemas
export const insertDeviceSchema = createInsertSchema(devices).omit({
  id: true,
  createdAt: true,
  lastSeen: true,
  isConnected: true,
});

export type Device = typeof devices.$inferSelect;
export type InsertDevice = z.infer<typeof insertDeviceSchema>;

// App schemas
export const insertAppSchema = createInsertSchema(apps).omit({
  id: true,
  updatedAt: true,
  isHidden: true,
  notificationsEnabled: true,
});

export const updateAppSchema = createInsertSchema(apps).pick({
  isHidden: true,
  notificationsEnabled: true,
}).partial();

export type App = typeof apps.$inferSelect;
export type InsertApp = z.infer<typeof insertAppSchema>;
export type UpdateApp = z.infer<typeof updateAppSchema>;

// Activity log schemas
export const insertActivityLogSchema = createInsertSchema(activityLogs).omit({
  id: true,
  timestamp: true,
});

export type ActivityLog = typeof activityLogs.$inferSelect;
export type InsertActivityLog = z.infer<typeof insertActivityLogSchema>;

// Pairing token schemas
export const insertPairingTokenSchema = createInsertSchema(pairingTokens).omit({
  id: true,
  createdAt: true,
  used: true,
  deviceId: true,
});

export type PairingToken = typeof pairingTokens.$inferSelect;
export type InsertPairingToken = z.infer<typeof insertPairingTokenSchema>;

// Media asset schemas
export const insertMediaAssetSchema = createInsertSchema(mediaAssets).omit({
  id: true,
  syncedAt: true,
});

export type MediaAsset = typeof mediaAssets.$inferSelect;
export type InsertMediaAsset = z.infer<typeof insertMediaAssetSchema>;

// Stream session schemas
export const insertStreamSessionSchema = createInsertSchema(streamSessions).omit({
  id: true,
  createdAt: true,
  status: true,
  startedAt: true,
  endedAt: true,
});

export type StreamSession = typeof streamSessions.$inferSelect;
export type InsertStreamSession = z.infer<typeof insertStreamSessionSchema>;

// SOS alert schemas
export const insertSosAlertSchema = createInsertSchema(sosAlerts).omit({
  id: true,
  createdAt: true,
  status: true,
  acknowledgedAt: true,
});

export type SosAlert = typeof sosAlerts.$inferSelect;
export type InsertSosAlert = z.infer<typeof insertSosAlertSchema>;
