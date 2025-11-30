import type { Device, App, ActivityLog, UpdateApp } from "@shared/schema";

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
