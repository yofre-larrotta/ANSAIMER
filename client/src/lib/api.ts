import type { Device, App, ActivityLog, UpdateApp, MediaAsset } from "@shared/schema";

const API_BASE = "/api";

export async function fetchDevices(): Promise<Device[]> {
  const response = await fetch(`${API_BASE}/devices`);
  if (!response.ok) throw new Error("Failed to fetch devices");
  return response.json();
}

export async function fetchApps(deviceId: string): Promise<App[]> {
  const response = await fetch(`${API_BASE}/devices/${deviceId}/apps`);
  if (!response.ok) throw new Error("Failed to fetch apps");
  return response.json();
}

export async function updateApp(
  deviceId: string,
  packageName: string,
  updates: UpdateApp
): Promise<App> {
  const response = await fetch(`${API_BASE}/devices/${deviceId}/apps/${encodeURIComponent(packageName)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!response.ok) throw new Error("Failed to update app");
  return response.json();
}

export async function fetchLogs(deviceId?: string, limit?: number): Promise<ActivityLog[]> {
  const params = new URLSearchParams();
  if (deviceId) params.append("deviceId", deviceId);
  if (limit) params.append("limit", limit.toString());
  
  const response = await fetch(`${API_BASE}/logs?${params}`);
  if (!response.ok) throw new Error("Failed to fetch logs");
  return response.json();
}

// Pairing API
export interface PairingData {
  token: string;
  pairingUrl: string;
  qrCode: string;
  expiresAt: string;
}

export async function generatePairingCode(): Promise<PairingData> {
  const response = await fetch(`${API_BASE}/pairing/generate`, {
    method: "POST",
  });
  if (!response.ok) throw new Error("Failed to generate pairing code");
  return response.json();
}

export async function validatePairingToken(token: string): Promise<{ valid: boolean; expiresAt?: string }> {
  const response = await fetch(`${API_BASE}/pairing/validate/${token}`);
  return response.json();
}

// Gallery API
export async function fetchGallery(deviceId: string, limit?: number): Promise<MediaAsset[]> {
  const params = new URLSearchParams();
  if (limit) params.append("limit", limit.toString());
  
  const response = await fetch(`${API_BASE}/devices/${deviceId}/gallery?${params}`);
  if (!response.ok) throw new Error("Failed to fetch gallery");
  return response.json();
}

export async function requestGallerySync(deviceId: string): Promise<void> {
  const response = await fetch(`${API_BASE}/devices/${deviceId}/gallery/sync`, {
    method: "POST",
  });
  if (!response.ok) throw new Error("Failed to request gallery sync");
}

export async function deleteGalleryImage(deviceId: string, imageId: number, filePath: string): Promise<void> {
  const response = await fetch(`${API_BASE}/devices/${deviceId}/gallery/${imageId}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filePath }),
  });
  if (!response.ok) throw new Error("Failed to delete image");
}

// Delete device
export async function deleteDevice(deviceId: string): Promise<void> {
  const response = await fetch(`${API_BASE}/devices/${deviceId}`, {
    method: "DELETE",
  });
  if (!response.ok) throw new Error("Failed to delete device");
}

// Rename device
export async function renameDevice(deviceId: string, deviceName: string): Promise<{ success: boolean; deviceName: string }> {
  const response = await fetch(`${API_BASE}/devices/${deviceId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ deviceName }),
  });
  if (!response.ok) throw new Error("Failed to rename device");
  return response.json();
}

// Clear all activity logs
export async function clearLogs(): Promise<void> {
  const response = await fetch(`${API_BASE}/logs`, {
    method: "DELETE",
  });
  if (!response.ok) throw new Error("Failed to clear logs");
}

// SOS Alert API
export interface SosAlert {
  id: number;
  deviceId: string;
  status: string;
  location: string | null;
  message: string | null;
  acknowledgedAt: Date | string | null;
  createdAt: Date | string;
}

export async function fetchActiveSosAlerts(): Promise<SosAlert[]> {
  const response = await fetch(`${API_BASE}/sos-alerts`);
  if (!response.ok) throw new Error("Failed to fetch SOS alerts");
  return response.json();
}

export async function acknowledgeSosAlert(alertId: number): Promise<SosAlert> {
  const response = await fetch(`${API_BASE}/sos-alerts/${alertId}/acknowledge`, {
    method: "POST",
  });
  if (!response.ok) throw new Error("Failed to acknowledge SOS alert");
  return response.json();
}
