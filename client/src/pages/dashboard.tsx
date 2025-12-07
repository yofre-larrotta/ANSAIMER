import React, { useState, useEffect, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Search, 
  Wifi, 
  WifiOff, 
  Smartphone, 
  Activity, 
  Shield, 
  Eye, 
  EyeOff, 
  Bell, 
  BellOff, 
  Menu,
  Settings,
  RefreshCw,
  Zap,
  QrCode,
  Image,
  Video,
  Mic,
  Monitor,
  Camera,
  Plus,
  Download,
  EyeOff as HideIcon,
  Trash2,
  AlertTriangle,
  Battery,
  BatteryLow,
  BatteryCharging,
  MapPin,
  Clock,
  Pencil,
  Check,
  X
} from "lucide-react";
import { Link } from "wouter";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { fetchDevices, fetchApps, fetchLogs, updateApp, deleteDevice, clearLogs, renameDevice, fetchActiveSosAlerts, acknowledgeSosAlert, type SosAlert } from "@/lib/api";
import { useWebSocket } from "@/hooks/use-websocket";
import type { App, ActivityLog, Device } from "@shared/schema";

export default function Dashboard() {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [deviceToRename, setDeviceToRename] = useState<Device | null>(null);
  const [newDeviceName, setNewDeviceName] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // WebSocket connection for real-time updates
  const { 
    isConnected: wsConnected, 
    devices: wsDevices, 
    apps: wsApps,
    logs: wsLogs,
    sosAlerts: wsSosAlerts,
    sendCommand,
    sendReconnect
  } = useWebSocket(selectedDeviceId);

  // Track reconnection attempts
  const [reconnectingDevices, setReconnectingDevices] = useState<Set<string>>(new Set());

  // Fetch devices (always poll as backup for initial load)
  const { data: fetchedDevices = [] } = useQuery<Device[]>({
    queryKey: ["devices"],
    queryFn: fetchDevices,
    refetchInterval: 5000,
  });

  // Merge devices: prefer WebSocket data, fallback to REST
  // IMPORTANT: Sort devices by createdAt to maintain stable order
  const devices = useMemo(() => {
    const rawDevices = wsDevices.length > 0 ? wsDevices : fetchedDevices;
    // Sort by createdAt (oldest first) to maintain consistent order
    return [...rawDevices].sort((a, b) => {
      const dateA = new Date(a.createdAt).getTime();
      const dateB = new Date(b.createdAt).getTime();
      return dateA - dateB;
    });
  }, [wsDevices, fetchedDevices]);

  // Auto-select first connected device ONLY on initial load
  const [hasAutoSelected, setHasAutoSelected] = useState(false);
  
  useEffect(() => {
    // Only auto-select once, on initial load when no device is selected
    if (!hasAutoSelected && !selectedDeviceId && devices.length > 0) {
      const connectedDevice = devices.find(d => d.isConnected);
      const deviceToSelect = connectedDevice?.deviceId || devices[0].deviceId;
      setSelectedDeviceId(deviceToSelect);
      setHasAutoSelected(true);
    }
  }, [devices, selectedDeviceId, hasAutoSelected]);
  
  // Verify selected device still exists (handle device deletion)
  useEffect(() => {
    if (selectedDeviceId && devices.length > 0) {
      const deviceExists = devices.some(d => d.deviceId === selectedDeviceId);
      if (!deviceExists) {
        // Device was deleted, select another one
        const connectedDevice = devices.find(d => d.isConnected);
        setSelectedDeviceId(connectedDevice?.deviceId || devices[0].deviceId);
      }
    }
  }, [devices, selectedDeviceId]);

  // Fetch apps for selected device (always poll since WebSocket may not have them yet)
  const { data: fetchedApps = [] } = useQuery<App[]>({
    queryKey: ["apps", selectedDeviceId],
    queryFn: () => fetchApps(selectedDeviceId!),
    enabled: !!selectedDeviceId,
    refetchInterval: 5000,
  });

  // Merge apps: prefer WebSocket data if available, fallback to REST
  const apps = useMemo(() => {
    if (wsApps.length > 0) return wsApps;
    return fetchedApps;
  }, [wsApps, fetchedApps]);

  // Fetch activity logs
  const { data: fetchedLogs = [] } = useQuery<ActivityLog[]>({
    queryKey: ["logs", selectedDeviceId],
    queryFn: () => fetchLogs(selectedDeviceId || undefined),
    refetchInterval: 5000,
  });

  // Merge logs: prefer WebSocket data if available (more real-time)
  const logs = useMemo(() => {
    if (wsLogs.length > 0) return wsLogs;
    return fetchedLogs;
  }, [wsLogs, fetchedLogs]);

  // Fetch SOS alerts
  const { data: fetchedSosAlerts = [] } = useQuery<SosAlert[]>({
    queryKey: ["sosAlerts"],
    queryFn: fetchActiveSosAlerts,
    refetchInterval: 5000,
  });

  // Merge SOS alerts: prefer WebSocket data if available, use useMemo to prevent infinite loops
  const sosAlerts = useMemo(() => {
    if (wsSosAlerts.length > 0) {
      return wsSosAlerts as SosAlert[];
    } else if (fetchedSosAlerts.length > 0) {
      return fetchedSosAlerts;
    }
    return [];
  }, [wsSosAlerts, fetchedSosAlerts]);

  // Acknowledge SOS alert mutation
  const acknowledgeSosAlertMutation = useMutation({
    mutationFn: (alertId: number) => acknowledgeSosAlert(alertId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sosAlerts"] });
      toast({
        title: "Alerta Confirmada",
        description: "La alerta SOS ha sido atendida.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "No se pudo confirmar la alerta",
        variant: "destructive",
      });
    },
  });

  // Update app mutation
  const updateAppMutation = useMutation({
    mutationFn: ({ packageName, updates }: { packageName: string; updates: any }) =>
      updateApp(selectedDeviceId!, packageName, updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["apps", selectedDeviceId] });
      queryClient.invalidateQueries({ queryKey: ["logs", selectedDeviceId] });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update app settings",
        variant: "destructive",
      });
    },
  });

  // Delete device mutation
  const deleteDeviceMutation = useMutation({
    mutationFn: (deviceId: string) => deleteDevice(deviceId),
    onSuccess: (_, deletedDeviceId) => {
      queryClient.invalidateQueries({ queryKey: ["devices"] });
      if (selectedDeviceId === deletedDeviceId) {
        setSelectedDeviceId(null);
      }
      toast({
        title: "Device Deleted",
        description: "The device has been removed from the system.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to delete device",
        variant: "destructive",
      });
    },
  });

  // Rename device mutation
  const renameDeviceMutation = useMutation({
    mutationFn: ({ deviceId, deviceName }: { deviceId: string; deviceName: string }) => 
      renameDevice(deviceId, deviceName),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["devices"] });
      setRenameDialogOpen(false);
      setDeviceToRename(null);
      setNewDeviceName("");
      toast({
        title: "Nombre Actualizado",
        description: "El nombre del dispositivo ha sido cambiado.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "No se pudo cambiar el nombre del dispositivo",
        variant: "destructive",
      });
    },
  });

  const handleOpenRenameDialog = (device: Device, e: React.MouseEvent) => {
    e.stopPropagation();
    setDeviceToRename(device);
    setNewDeviceName(device.deviceName);
    setRenameDialogOpen(true);
  };

  const handleRenameDevice = () => {
    if (deviceToRename && newDeviceName.trim()) {
      renameDeviceMutation.mutate({
        deviceId: deviceToRename.deviceId,
        deviceName: newDeviceName.trim(),
      });
    }
  };

  // Clear logs mutation
  const clearLogsMutation = useMutation({
    mutationFn: () => clearLogs(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["logs"] });
      toast({
        title: "Registros borrados",
        description: "Se han eliminado todos los registros de actividad.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "No se pudieron borrar los registros",
        variant: "destructive",
      });
    },
  });

  const handleDeleteDevice = (deviceId: string, deviceName: string) => {
    if (confirm(`Are you sure you want to delete "${deviceName}"? This will remove all associated data.`)) {
      deleteDeviceMutation.mutate(deviceId);
    }
  };

  const handleClearLogs = () => {
    if (confirm("¿Estás seguro de que quieres borrar todos los registros de actividad?")) {
      clearLogsMutation.mutate();
    }
  };

  const handleReconnect = (deviceId: string) => {
    const device = devices.find(d => d.deviceId === deviceId);
    setReconnectingDevices(prev => new Set(prev).add(deviceId));
    sendReconnect(deviceId);
    
    if (device?.isConnected) {
      toast({
        title: "Reconexión enviada",
        description: "Se envió el comando de reconexión al dispositivo.",
      });
    } else {
      toast({
        title: "Dispositivo desconectado",
        description: "El dispositivo se reconectará automáticamente cuando tenga conexión a internet.",
        variant: "default",
      });
    }
    
    setTimeout(() => {
      setReconnectingDevices(prev => {
        const next = new Set(prev);
        next.delete(deviceId);
        return next;
      });
    }, 5000);
  };

  const toggleAppVisibility = (app: App) => {
    const newHiddenState = !app.isHidden;
    
    updateAppMutation.mutate({
      packageName: app.packageName,
      updates: { isHidden: newHiddenState },
    });
    
    toast({
      title: `App ${newHiddenState ? 'Hidden' : 'Visible'}`,
      description: `${app.label} is now ${newHiddenState ? 'hidden' : 'visible'} on the target device.`,
    });
  };

  const toggleNotifications = (app: App) => {
    const newState = !app.notificationsEnabled;
    
    updateAppMutation.mutate({
      packageName: app.packageName,
      updates: { notificationsEnabled: newState },
    });
    
    toast({
      title: `Notifications ${newState ? 'Enabled' : 'Disabled'}`,
      description: `${app.label} notifications are now ${newState ? 'enabled' : 'disabled'}.`,
    });
  };

  const filteredApps = useMemo(() => {
    return apps.filter(app => 
      app.label.toLowerCase().includes(searchQuery.toLowerCase()) || 
      app.packageName.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [apps, searchQuery]);

  const currentDevice = useMemo(() => {
    return devices.find(d => d.deviceId === selectedDeviceId);
  }, [devices, selectedDeviceId]);

  const isDeviceConnected = currentDevice?.isConnected || false;

  const formatLastSeen = (lastSeen: string | Date | null) => {
    if (!lastSeen) return "Nunca";
    const date = new Date(lastSeen);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);
    
    if (diffMins < 1) return "Ahora";
    if (diffMins < 60) return `Hace ${diffMins} min`;
    if (diffHours < 24) return `Hace ${diffHours}h`;
    if (diffDays < 7) return `Hace ${diffDays} días`;
    return date.toLocaleDateString();
  };

  const getBatteryIcon = (level: number | null) => {
    if (level === null || level === undefined) return <Battery className="h-3 w-3 text-muted-foreground" />;
    if (level <= 20) return <BatteryLow className="h-3 w-3 text-red-500" />;
    if (level <= 50) return <Battery className="h-3 w-3 text-amber-500" />;
    return <Battery className="h-3 w-3 text-green-500" />;
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col md:flex-row">
      {/* Sidebar Navigation (Desktop) */}
      <aside className="hidden md:flex w-64 flex-col border-r border-border bg-card/50 backdrop-blur-sm fixed inset-y-0 z-50">
        <div className="p-6 border-b border-border flex items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center text-primary-foreground">
            <Shield className="h-5 w-5" />
          </div>
          <span className="font-heading font-bold text-xl tracking-tight text-primary">CareGuard</span>
        </div>
        
        <nav className="flex-1 p-4 space-y-1">
          <Button variant="secondary" className="w-full justify-start gap-3 font-medium" data-testid="nav-dashboard">
            <Activity className="h-4 w-4" /> Dashboard
          </Button>
          <Link href="/download">
            <Button variant="ghost" className="w-full justify-start gap-3 font-medium text-muted-foreground hover:text-primary" data-testid="nav-download">
              <Download className="h-4 w-4" /> Download App
            </Button>
          </Link>
          <Link href="/pairing">
            <Button variant="ghost" className="w-full justify-start gap-3 font-medium text-muted-foreground hover:text-primary" data-testid="nav-pairing">
              <QrCode className="h-4 w-4" /> Add Device
            </Button>
          </Link>
          {selectedDeviceId && (
            <>
              <Link href={`/stream/${selectedDeviceId}`}>
                <Button variant="ghost" className="w-full justify-start gap-3 font-medium text-muted-foreground hover:text-primary" data-testid="nav-stream">
                  <Video className="h-4 w-4" /> Live View
                </Button>
              </Link>
              <Link href={`/gallery/${selectedDeviceId}`}>
                <Button variant="ghost" className="w-full justify-start gap-3 font-medium text-muted-foreground hover:text-primary" data-testid="nav-gallery">
                  <Image className="h-4 w-4" /> Gallery
                </Button>
              </Link>
            </>
          )}
          <Button variant="ghost" className="w-full justify-start gap-3 font-medium text-muted-foreground hover:text-primary" data-testid="nav-settings">
            <Settings className="h-4 w-4" /> Settings
          </Button>
        </nav>

        {/* Device Selector */}
        {devices.length > 0 && (
          <div className="p-4 border-t border-border">
            <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2 block">
              Active Device
            </label>
            <div className="space-y-2">
              {devices.map((device) => (
                <div
                  key={device.deviceId}
                  className={cn(
                    "flex items-center gap-2 p-3 rounded-lg transition-all",
                    selectedDeviceId === device.deviceId
                      ? "bg-primary/10 border border-primary/20"
                      : "hover:bg-muted"
                  )}
                >
                  <button
                    onClick={() => setSelectedDeviceId(device.deviceId)}
                    className="flex-1 text-left"
                    data-testid={`device-${device.deviceId}`}
                  >
                    <div className="flex items-center gap-2">
                      <div className={cn(
                        "w-2 h-2 rounded-full",
                        device.isConnected ? "bg-green-500 animate-pulse" : "bg-red-500"
                      )} />
                      <span className="font-medium text-sm truncate">{device.deviceName}</span>
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-[10px] text-muted-foreground">
                      <span className="flex items-center gap-1">
                        {getBatteryIcon(device.batteryLevel)}
                        {device.batteryLevel !== null ? `${device.batteryLevel}%` : '--'}
                      </span>
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatLastSeen(device.lastSeen)}
                      </span>
                    </div>
                  </button>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-primary hover:bg-primary/10"
                      onClick={(e) => handleOpenRenameDialog(device, e)}
                      data-testid={`rename-device-${device.deviceId}`}
                      title="Cambiar nombre"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-primary hover:text-primary hover:bg-primary/10"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleReconnect(device.deviceId);
                      }}
                      disabled={reconnectingDevices.has(device.deviceId)}
                      data-testid={`reconnect-device-${device.deviceId}`}
                      title="Reconectar dispositivo"
                    >
                      <RefreshCw className={cn("h-4 w-4", reconnectingDevices.has(device.deviceId) && "animate-spin")} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteDevice(device.deviceId, device.deviceName);
                      }}
                      disabled={deleteDeviceMutation.isPending}
                      data-testid={`delete-device-${device.deviceId}`}
                      title="Eliminar dispositivo"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="p-4 border-t border-border">
          <Card className="bg-primary/5 border-primary/10 shadow-none">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="relative">
                <div className={cn(
                  "w-3 h-3 rounded-full",
                  wsConnected ? "bg-green-500 animate-pulse" : "bg-amber-500"
                )} />
              </div>
              <div className="flex flex-col">
                <span className="text-xs font-medium text-muted-foreground">WebSocket</span>
                <span className={cn("text-sm font-bold", wsConnected ? "text-green-600" : "text-amber-600")}>
                  {wsConnected ? "Real-time" : "Polling"}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </aside>

      {/* Mobile Header with Drawer */}
      <header className="md:hidden h-16 border-b border-border bg-card flex items-center px-4 justify-between sticky top-0 z-50">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center text-primary-foreground">
            <Shield className="h-5 w-5" />
          </div>
          <span className="font-heading font-bold text-lg text-primary">CareGuard</span>
        </div>
        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <SheetTrigger asChild>
            <Button size="icon" variant="ghost" data-testid="mobile-menu">
              <Menu className="h-5 w-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="right" className="w-80 p-0">
            <SheetHeader className="p-4 border-b">
              <SheetTitle className="flex items-center gap-2">
                <Shield className="h-5 w-5 text-primary" />
                CareGuard Menu
              </SheetTitle>
              <SheetDescription className="sr-only">
                Menú de navegación y selección de dispositivos
              </SheetDescription>
            </SheetHeader>
            <ScrollArea className="h-[calc(100vh-80px)]">
              <div className="p-4 space-y-4">
                {/* Quick Actions for Mobile */}
                {selectedDeviceId && isDeviceConnected && (
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                      Acciones Rápidas
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <Link href={`/stream/${selectedDeviceId}`} onClick={() => setMobileMenuOpen(false)}>
                        <Button variant="outline" className="w-full justify-start gap-2 h-12">
                          <Camera className="h-4 w-4 text-primary" />
                          <span className="text-sm">Cámara</span>
                        </Button>
                      </Link>
                      <Link href={`/stream/${selectedDeviceId}?type=screen`} onClick={() => setMobileMenuOpen(false)}>
                        <Button variant="outline" className="w-full justify-start gap-2 h-12">
                          <Monitor className="h-4 w-4 text-primary" />
                          <span className="text-sm">Pantalla</span>
                        </Button>
                      </Link>
                      <Link href={`/stream/${selectedDeviceId}?type=microphone`} onClick={() => setMobileMenuOpen(false)}>
                        <Button variant="outline" className="w-full justify-start gap-2 h-12">
                          <Mic className="h-4 w-4 text-primary" />
                          <span className="text-sm">Micrófono</span>
                        </Button>
                      </Link>
                      <Link href={`/gallery/${selectedDeviceId}`} onClick={() => setMobileMenuOpen(false)}>
                        <Button variant="outline" className="w-full justify-start gap-2 h-12">
                          <Image className="h-4 w-4 text-primary" />
                          <span className="text-sm">Galería</span>
                        </Button>
                      </Link>
                    </div>
                  </div>
                )}

                {/* Navigation */}
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    Navegación
                  </label>
                  <Link href="/pairing" onClick={() => setMobileMenuOpen(false)}>
                    <Button variant="ghost" className="w-full justify-start gap-2">
                      <QrCode className="h-4 w-4" />
                      Agregar Dispositivo
                    </Button>
                  </Link>
                  <Link href="/download" onClick={() => setMobileMenuOpen(false)}>
                    <Button variant="ghost" className="w-full justify-start gap-2">
                      <Download className="h-4 w-4" />
                      Descargar App
                    </Button>
                  </Link>
                </div>

                {/* Device Selection */}
                {devices.length > 0 && (
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                      Dispositivos ({devices.length})
                    </label>
                    <div className="space-y-1">
                      {devices.map((device) => (
                        <div
                          key={device.deviceId}
                          className={cn(
                            "w-full flex items-center gap-3 p-3 rounded-lg transition-all",
                            selectedDeviceId === device.deviceId
                              ? "bg-primary/10 border border-primary/20"
                              : "hover:bg-muted"
                          )}
                          data-testid={`mobile-device-${device.deviceId}`}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                setMobileMenuOpen(false);
                                requestAnimationFrame(() => {
                                  setSelectedDeviceId(device.deviceId);
                                });
                              }
                            }}
                            onClick={() => {
                              setMobileMenuOpen(false);
                              requestAnimationFrame(() => {
                                setSelectedDeviceId(device.deviceId);
                              });
                            }}
                            className="flex items-center gap-3 flex-1 min-w-0 cursor-pointer"
                          >
                            <div className={cn(
                              "w-3 h-3 rounded-full flex-shrink-0",
                              device.isConnected ? "bg-green-500 animate-pulse" : "bg-red-500"
                            )} />
                            <div className="flex-1 min-w-0">
                              <div className="font-medium text-sm truncate">{device.deviceName}</div>
                              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                {getBatteryIcon(device.batteryLevel)}
                                <span>{device.batteryLevel !== null ? `${device.batteryLevel}%` : '--'}</span>
                                <span>•</span>
                                <span>{device.isConnected ? 'Online' : 'Offline'}</span>
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5 flex-shrink-0">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-muted-foreground hover:text-primary hover:bg-primary/10"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMobileMenuOpen(false);
                                requestAnimationFrame(() => {
                                  handleOpenRenameDialog(device, e);
                                });
                              }}
                              data-testid={`mobile-rename-device-${device.deviceId}`}
                              title="Cambiar nombre"
                            >
                              <Pencil className="h-3 w-3" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-primary hover:text-primary hover:bg-primary/10"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMobileMenuOpen(false);
                                requestAnimationFrame(() => {
                                  handleReconnect(device.deviceId);
                                });
                              }}
                              disabled={reconnectingDevices.has(device.deviceId)}
                              data-testid={`mobile-reconnect-device-${device.deviceId}`}
                              title="Reconectar dispositivo"
                            >
                              <RefreshCw className={cn("h-3 w-3", reconnectingDevices.has(device.deviceId) && "animate-spin")} />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMobileMenuOpen(false);
                                requestAnimationFrame(() => {
                                  handleDeleteDevice(device.deviceId, device.deviceName);
                                });
                              }}
                              disabled={deleteDeviceMutation.isPending}
                              data-testid={`mobile-delete-device-${device.deviceId}`}
                              title="Eliminar dispositivo"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Connection Status */}
                <div className="pt-4 border-t">
                  <Card className="bg-primary/5 border-primary/10 shadow-none">
                    <CardContent className="p-3 flex items-center gap-3">
                      <div className={cn(
                        "w-3 h-3 rounded-full",
                        wsConnected ? "bg-green-500 animate-pulse" : "bg-amber-500"
                      )} />
                      <div className="flex flex-col">
                        <span className="text-xs font-medium text-muted-foreground">WebSocket</span>
                        <span className={cn("text-sm font-bold", wsConnected ? "text-green-600" : "text-amber-600")}>
                          {wsConnected ? "Tiempo real" : "Polling"}
                        </span>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              </div>
            </ScrollArea>
          </SheetContent>
        </Sheet>
      </header>

      {/* Main Content */}
      <main className="flex-1 md:ml-64 p-4 md:p-8 space-y-8">
        {/* SOS Alert Banner */}
        <AnimatePresence>
          {sosAlerts.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="space-y-3"
            >
              {sosAlerts.map((alert) => {
                const alertDevice = devices.find(d => d.deviceId === alert.deviceId);
                return (
                  <Card 
                    key={alert.id} 
                    className="border-destructive bg-destructive/10 animate-pulse"
                    data-testid={`sos-alert-${alert.id}`}
                  >
                    <CardContent className="py-4">
                      <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center gap-4">
                          <div className="h-12 w-12 rounded-full bg-destructive/20 flex items-center justify-center">
                            <AlertTriangle className="h-7 w-7 text-destructive" />
                          </div>
                          <div>
                            <h3 className="font-bold text-destructive text-lg">
                              ALERTA SOS
                            </h3>
                            <p className="text-sm text-muted-foreground">
                              {alertDevice?.deviceName || alert.deviceId} necesita asistencia
                            </p>
                            <p className="text-xs text-muted-foreground mt-1">
                              {new Date(alert.createdAt).toLocaleString('es-ES')}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {alertDevice?.location && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="gap-1"
                              onClick={() => {
                                try {
                                  const loc = JSON.parse(alertDevice.location || "{}");
                                  if (loc.latitude && loc.longitude) {
                                    window.open(`https://maps.google.com/?q=${loc.latitude},${loc.longitude}`, '_blank');
                                  }
                                } catch (e) {}
                              }}
                              data-testid={`sos-location-${alert.id}`}
                            >
                              <MapPin className="h-4 w-4" />
                              Ver Ubicación
                            </Button>
                          )}
                          <Button
                            variant="destructive"
                            size="sm"
                            className="gap-1"
                            onClick={() => acknowledgeSosAlertMutation.mutate(alert.id)}
                            disabled={acknowledgeSosAlertMutation.isPending}
                            data-testid={`sos-acknowledge-${alert.id}`}
                          >
                            <Check className="h-4 w-4" />
                            Atender
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Hero Section */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-heading font-bold text-foreground">Control Panel</h1>
            <p className="text-muted-foreground mt-1">
              {currentDevice ? `Managing: ${currentDevice.deviceName}` : "Waiting for device connection..."}
            </p>
          </div>
          
          <div className="flex items-center gap-3">
            {wsConnected && (
              <Badge variant="secondary" className="gap-2 bg-green-500/10 text-green-700 border-green-500/20">
                <Zap className="h-3 w-3" /> Real-time
              </Badge>
            )}
            {isDeviceConnected ? (
              <Badge variant="secondary" className="gap-2 bg-green-500/10 text-green-700 border-green-500/20">
                <Wifi className="h-3 w-3" /> Device Online
              </Badge>
            ) : (
              <Badge variant="destructive" className="gap-2">
                <WifiOff className="h-3 w-3" /> Device Offline
              </Badge>
            )}
          </div>
        </div>

        {/* Quick Actions - Always visible */}
        <div>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-heading font-bold">Quick Actions</h2>
            {!selectedDeviceId && (
              <Badge variant="outline" className="text-amber-600 border-amber-300 bg-amber-50">
                Requires device connection
              </Badge>
            )}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {selectedDeviceId ? (
              <Link href={`/stream/${selectedDeviceId}?type=screen`}>
                <Card className="cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-all group" data-testid="action-view-screen">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-blue-500/10 flex items-center justify-center group-hover:bg-blue-500/20 transition-colors">
                      <Monitor className="h-6 w-6 text-blue-500" />
                    </div>
                    <div>
                      <p className="font-semibold text-sm">View Screen</p>
                      <p className="text-xs text-muted-foreground">See device screen live</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ) : (
              <Link href="/pairing">
                <Card className="cursor-pointer hover:border-amber-500/50 hover:bg-amber-500/5 transition-all group border-dashed opacity-75" data-testid="action-view-screen-disabled">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-blue-500/10 flex items-center justify-center">
                      <Monitor className="h-6 w-6 text-blue-500/50" />
                    </div>
                    <div>
                      <p className="font-semibold text-sm">View Screen</p>
                      <p className="text-xs text-amber-600">Connect device first</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )}
            {selectedDeviceId ? (
              <Link href={`/stream/${selectedDeviceId}?type=camera`}>
                <Card className="cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-all group" data-testid="action-live-camera">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-green-500/10 flex items-center justify-center group-hover:bg-green-500/20 transition-colors">
                      <Camera className="h-6 w-6 text-green-500" />
                    </div>
                    <div>
                      <p className="font-semibold text-sm">Live Camera</p>
                      <p className="text-xs text-muted-foreground">View device camera</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ) : (
              <Link href="/pairing">
                <Card className="cursor-pointer hover:border-amber-500/50 hover:bg-amber-500/5 transition-all group border-dashed opacity-75" data-testid="action-live-camera-disabled">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-green-500/10 flex items-center justify-center">
                      <Camera className="h-6 w-6 text-green-500/50" />
                    </div>
                    <div>
                      <p className="font-semibold text-sm">Live Camera</p>
                      <p className="text-xs text-amber-600">Connect device first</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )}
            {selectedDeviceId ? (
              <Link href={`/stream/${selectedDeviceId}?type=microphone`}>
                <Card className="cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-all group" data-testid="action-microphone">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-purple-500/10 flex items-center justify-center group-hover:bg-purple-500/20 transition-colors">
                      <Mic className="h-6 w-6 text-purple-500" />
                    </div>
                    <div>
                      <p className="font-semibold text-sm">Listen</p>
                      <p className="text-xs text-muted-foreground">Hear surroundings</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ) : (
              <Link href="/pairing">
                <Card className="cursor-pointer hover:border-amber-500/50 hover:bg-amber-500/5 transition-all group border-dashed opacity-75" data-testid="action-microphone-disabled">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-purple-500/10 flex items-center justify-center">
                      <Mic className="h-6 w-6 text-purple-500/50" />
                    </div>
                    <div>
                      <p className="font-semibold text-sm">Listen</p>
                      <p className="text-xs text-amber-600">Connect device first</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )}
            {selectedDeviceId ? (
              <Link href={`/gallery/${selectedDeviceId}`}>
                <Card className="cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-all group" data-testid="action-gallery">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-orange-500/10 flex items-center justify-center group-hover:bg-orange-500/20 transition-colors">
                      <Image className="h-6 w-6 text-orange-500" />
                    </div>
                    <div>
                      <p className="font-semibold text-sm">Gallery</p>
                      <p className="text-xs text-muted-foreground">View device photos</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ) : (
              <Link href="/pairing">
                <Card className="cursor-pointer hover:border-amber-500/50 hover:bg-amber-500/5 transition-all group border-dashed opacity-75" data-testid="action-gallery-disabled">
                  <CardContent className="p-4 flex flex-col items-center text-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-orange-500/10 flex items-center justify-center">
                      <Image className="h-6 w-6 text-orange-500/50" />
                    </div>
                    <div>
                      <p className="font-semibold text-sm">Gallery</p>
                      <p className="text-xs text-amber-600">Connect device first</p>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            )}
          </div>
        </div>

        {/* CareGuard App Control */}
        {selectedDeviceId && isDeviceConnected && (
          <Card className="border-amber-500/30 bg-amber-500/5">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-lg">
                <Shield className="h-5 w-5 text-amber-600" />
                Control Remoto CareGuard
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-4">
              <Button
                variant="outline"
                className="gap-2 border-amber-500/50 hover:bg-amber-500/10"
                onClick={() => {
                  sendCommand(selectedDeviceId!, "OCULTAR_CAREGUARD", "com.careguard.app");
                  toast({
                    title: "Comando enviado",
                    description: "La app CareGuard se ocultará del dispositivo.",
                  });
                }}
                data-testid="button-hide-careguard"
              >
                <HideIcon className="h-4 w-4" />
                Ocultar App CareGuard
              </Button>
              <Button
                variant="outline"
                className="gap-2 border-amber-500/50 hover:bg-amber-500/10"
                onClick={() => {
                  sendCommand(selectedDeviceId!, "MOSTRAR_CAREGUARD", "com.careguard.app");
                  toast({
                    title: "Comando enviado",
                    description: "La app CareGuard será visible en el dispositivo.",
                  });
                }}
                data-testid="button-show-careguard"
              >
                <Eye className="h-4 w-4" />
                Mostrar App CareGuard
              </Button>
              <Button
                variant="destructive"
                className="gap-2"
                onClick={() => {
                  if (window.confirm("¿Está seguro de desinstalar CareGuard de este dispositivo? Perderá el control del dispositivo.")) {
                    sendCommand(selectedDeviceId!, "DESINSTALAR_CAREGUARD", "com.careguard.app");
                    toast({
                      title: "Comando enviado",
                      description: "Se solicitó la desinstalación de CareGuard.",
                      variant: "destructive",
                    });
                  }
                }}
                data-testid="button-uninstall-careguard"
              >
                <Trash2 className="h-4 w-4" />
                Desinstalar CareGuard
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Add Device Button (when no devices) */}
        {devices.length === 0 && (
          <Card className="border-dashed border-2">
            <CardContent className="p-8 flex flex-col items-center text-center gap-4">
              <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
                <Plus className="h-8 w-8 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold text-lg">Add Your First Device</h3>
                <p className="text-muted-foreground text-sm mt-1 max-w-md">
                  Connect an Android device to start monitoring. First download the app, then generate a QR code to pair.
                </p>
              </div>
              <div className="flex gap-3">
                <Link href="/download">
                  <Button variant="outline" className="gap-2" data-testid="button-download-app">
                    <Download className="h-4 w-4" />
                    Download App
                  </Button>
                </Link>
                <Link href="/pairing">
                  <Button className="gap-2" data-testid="button-add-first-device">
                    <QrCode className="h-4 w-4" />
                    Generate Pairing Code
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Stats Grid */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card className="hover-elevate transition-all duration-300">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Devices</CardTitle>
              <Smartphone className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="stat-devices">{devices.length}</div>
              <p className="text-xs text-muted-foreground">
                {devices.filter(d => d.isConnected).length} online
              </p>
            </CardContent>
          </Card>
          <Card className="hover-elevate transition-all duration-300">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Apps</CardTitle>
              <Activity className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="stat-apps">{apps.length}</div>
              <p className="text-xs text-muted-foreground">Installed on device</p>
            </CardContent>
          </Card>
          <Card className="hover-elevate transition-all duration-300">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Hidden Apps</CardTitle>
              <EyeOff className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="stat-hidden">{apps.filter(a => a.isHidden).length}</div>
              <p className="text-xs text-muted-foreground">Currently restricted</p>
            </CardContent>
          </Card>
          <Card className="hover-elevate transition-all duration-300">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Muted Notifications</CardTitle>
              <BellOff className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold" data-testid="stat-muted">{apps.filter(a => !a.notificationsEnabled).length}</div>
              <p className="text-xs text-muted-foreground">Silenced applications</p>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Left Column: App List */}
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-heading font-semibold flex items-center gap-2">
                Applications <Badge variant="secondary" className="rounded-full">{filteredApps.length}</Badge>
              </h2>
              <div className="relative w-full max-w-xs">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  data-testid="input-search"
                  type="search"
                  placeholder="Search apps..."
                  className="pl-9 bg-card"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            {apps.length === 0 && (
              <Card className="p-8 text-center">
                <div className="flex flex-col items-center gap-4">
                  <div className="h-16 w-16 rounded-full bg-muted flex items-center justify-center">
                    <Smartphone className="h-8 w-8 text-muted-foreground" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-lg">No apps found</h3>
                    <p className="text-muted-foreground text-sm mt-1">
                      {devices.length === 0 
                        ? "Connect an Android device to see installed apps"
                        : "Select a device to view its applications"}
                    </p>
                  </div>
                </div>
              </Card>
            )}

            <div className="grid grid-cols-1 gap-4">
              <AnimatePresence>
                {filteredApps.map((app) => (
                  <motion.div
                    key={app.packageName}
                    layout
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    transition={{ duration: 0.2 }}
                  >
                    <Card className={cn(
                      "overflow-hidden transition-all border-l-4", 
                      app.isHidden ? "border-l-destructive bg-destructive/5" : "border-l-green-500 hover:border-l-primary"
                    )}>
                      <CardContent className="p-4 flex items-center justify-between">
                        <div className="flex items-center gap-4">
                          <div className={cn(
                            "h-12 w-12 rounded-xl flex items-center justify-center text-xl font-bold shadow-sm",
                            app.isHidden ? "bg-destructive/20 text-destructive" : "bg-primary/10 text-primary"
                          )}>
                            {app.label.charAt(0)}
                          </div>
                          <div>
                            <h3 className="font-bold text-base" data-testid={`text-app-${app.id}`}>{app.label}</h3>
                            <p className="text-xs text-muted-foreground font-mono">{app.packageName}</p>
                            {app.category && (
                              <Badge variant="outline" className="mt-1 text-[10px] px-1.5 py-0 h-5 font-normal text-muted-foreground border-muted-foreground/20">
                                {app.category}
                              </Badge>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-6">
                          <div className="flex flex-col items-center gap-2">
                            <span className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground flex items-center gap-1">
                              {app.notificationsEnabled ? <Bell className="h-3 w-3" /> : <BellOff className="h-3 w-3" />}
                              Notifs
                            </span>
                            <Switch 
                              data-testid={`switch-notifications-${app.id}`}
                              checked={app.notificationsEnabled}
                              onCheckedChange={() => toggleNotifications(app)}
                              disabled={!isDeviceConnected || updateAppMutation.isPending}
                            />
                          </div>
                          
                          <div className="h-8 w-px bg-border" />

                          <div className="flex flex-col items-center gap-2">
                            <span className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Visibility</span>
                            <div className="flex items-center gap-2">
                              <EyeOff className={cn("h-4 w-4", app.isHidden ? "text-destructive" : "text-muted-foreground/30")} />
                              <Switch 
                                data-testid={`switch-visibility-${app.id}`}
                                checked={!app.isHidden}
                                onCheckedChange={() => toggleAppVisibility(app)}
                                disabled={!isDeviceConnected || updateAppMutation.isPending}
                                className="data-[state=checked]:bg-green-500"
                              />
                              <Eye className={cn("h-4 w-4", !app.isHidden ? "text-green-500" : "text-muted-foreground/30")} />
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </div>

          {/* Right Column: Logs */}
          <div className="lg:col-span-1 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-heading font-semibold">System Activity</h2>
              <div className="flex items-center gap-2">
                {logs.length > 0 && (
                  <Button 
                    variant="ghost" 
                    size="sm" 
                    onClick={handleClearLogs}
                    disabled={clearLogsMutation.isPending}
                    className="text-xs text-muted-foreground hover:text-destructive"
                    data-testid="button-clear-logs"
                  >
                    <Trash2 className="h-3 w-3 mr-1" />
                    Borrar
                  </Button>
                )}
                {wsConnected && (
                  <Badge variant="outline" className="text-xs gap-1">
                    <div className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
                    Live
                  </Badge>
                )}
              </div>
            </div>
            <Card className="h-[600px] flex flex-col bg-card/50 backdrop-blur-sm">
              <CardContent className="p-0 flex-1">
                <ScrollArea className="h-full p-4">
                  {logs.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full text-center">
                      <RefreshCw className="h-8 w-8 text-muted-foreground mb-2" />
                      <p className="text-sm text-muted-foreground">No activity yet</p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {logs.map((log) => (
                        <div key={log.id} className="flex gap-3 text-sm group" data-testid={`log-${log.id}`}>
                          <div className="flex flex-col items-center pt-1">
                            <div className={cn(
                              "w-2 h-2 rounded-full",
                              log.type === 'success' && "bg-green-500",
                              log.type === 'error' && "bg-red-500",
                              log.type === 'warning' && "bg-yellow-500",
                              log.type === 'info' && "bg-blue-500",
                            )} />
                            <div className="w-px h-full bg-border group-last:hidden mt-1" />
                          </div>
                          <div className="pb-2">
                            <p className="text-xs text-muted-foreground mb-0.5 font-mono">
                              {new Date(log.timestamp).toLocaleTimeString()}
                            </p>
                            <p className="leading-snug text-foreground/90">{log.message}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </ScrollArea>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>

      {/* Rename Device Dialog */}
      <Dialog open={renameDialogOpen} onOpenChange={setRenameDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="h-5 w-5 text-primary" />
              Cambiar Nombre del Dispositivo
            </DialogTitle>
            <DialogDescription>
              Asigna un nombre para identificar a qué persona pertenece este teléfono.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Nombre actual</label>
              <p className="text-sm text-muted-foreground bg-muted px-3 py-2 rounded-md">
                {deviceToRename?.deviceName}
              </p>
            </div>
            <div className="space-y-2">
              <label htmlFor="newName" className="text-sm font-medium">Nuevo nombre</label>
              <Input
                id="newName"
                placeholder="Ej: Mamá Rosa, Abuela Carmen, Papá Juan..."
                value={newDeviceName}
                onChange={(e) => setNewDeviceName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newDeviceName.trim()) {
                    handleRenameDevice();
                  }
                }}
                data-testid="input-new-device-name"
              />
              <p className="text-xs text-muted-foreground">
                Usa un nombre que te ayude a identificar a la persona.
              </p>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => setRenameDialogOpen(false)}
              data-testid="button-cancel-rename"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleRenameDevice}
              disabled={!newDeviceName.trim() || renameDeviceMutation.isPending}
              data-testid="button-save-rename"
            >
              {renameDeviceMutation.isPending ? (
                <>
                  <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                  Guardando...
                </>
              ) : (
                <>
                  <Check className="h-4 w-4 mr-2" />
                  Guardar
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
