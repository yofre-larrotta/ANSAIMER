
export interface AppInfo {
  packageName: string;
  label: string;
  isHidden: boolean;
  notificationsEnabled: boolean;
  icon?: string; // In a real app, this would be a URL or base64
  category?: string;
}

export const MOCK_APPS: AppInfo[] = [
  { packageName: "com.whatsapp", label: "WhatsApp", isHidden: false, notificationsEnabled: true, category: "Communication" },
  { packageName: "com.instagram.android", label: "Instagram", isHidden: false, notificationsEnabled: true, category: "Social" },
  { packageName: "com.facebook.katana", label: "Facebook", isHidden: true, notificationsEnabled: false, category: "Social" },
  { packageName: "com.google.android.youtube", label: "YouTube", isHidden: false, notificationsEnabled: true, category: "Entertainment" },
  { packageName: "com.android.chrome", label: "Chrome", isHidden: false, notificationsEnabled: true, category: "Productivity" },
  { packageName: "com.google.android.gm", label: "Gmail", isHidden: false, notificationsEnabled: true, category: "Productivity" },
  { packageName: "com.spotify.music", label: "Spotify", isHidden: false, notificationsEnabled: false, category: "Entertainment" },
  { packageName: "com.google.android.apps.maps", label: "Maps", isHidden: false, notificationsEnabled: true, category: "Travel" },
  { packageName: "com.twitter.android", label: "X (Twitter)", isHidden: true, notificationsEnabled: false, category: "Social" },
  { packageName: "com.amazon.mShop.android.shopping", label: "Amazon Shopping", isHidden: false, notificationsEnabled: true, category: "Shopping" },
  { packageName: "com.zhiliaoapp.musically", label: "TikTok", isHidden: true, notificationsEnabled: false, category: "Entertainment" },
  { packageName: "com.netflix.mediaclient", label: "Netflix", isHidden: false, notificationsEnabled: true, category: "Entertainment" },
];

export interface LogEntry {
  id: string;
  timestamp: Date;
  type: 'info' | 'warning' | 'success' | 'error';
  message: string;
}

export const INITIAL_LOGS: LogEntry[] = [
  { id: '1', timestamp: new Date(Date.now() - 10000), type: 'info', message: 'System initialized' },
  { id: '2', timestamp: new Date(Date.now() - 8000), type: 'success', message: 'Connected to device: Samsung Galaxy S21' },
  { id: '3', timestamp: new Date(Date.now() - 5000), type: 'info', message: 'Fetching installed applications list...' },
  { id: '4', timestamp: new Date(Date.now() - 2000), type: 'success', message: 'Received 42 installed applications' },
];
