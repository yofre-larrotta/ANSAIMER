import React, { useState, useEffect } from "react";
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
  Settings
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { fetchDevices, fetchApps, fetchLogs, updateApp } from "@/lib/api";
import type { App, ActivityLog, Device } from "@shared/schema";

export default function Dashboard() {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Fetch devices
  const { data: devices = [] } = useQuery<Device[]>({
    queryKey: ["devices"],
    queryFn: fetchDevices,
    refetchInterval: 5000, // Poll every 5 seconds
  });

  // Auto-select first connected device
  useEffect(() => {
    if (!selectedDeviceId && devices.length > 0) {
      const connectedDevice = devices.find(d => d.isConnected);
      setSelectedDeviceId(connectedDevice?.deviceId || devices[0].deviceId);
    }
  }, [devices, selectedDeviceId]);

  // Fetch apps for selected device
  const { data: apps = [] } = useQuery<App[]>({
    queryKey: ["apps", selectedDeviceId],
    queryFn: () => fetchApps(selectedDeviceId!),
    enabled: !!selectedDeviceId,
    refetchInterval: 5000,
  });

  // Fetch activity logs
  const { data: logs = [] } = useQuery<ActivityLog[]>({
    queryKey: ["logs", selectedDeviceId],
    queryFn: () => fetchLogs(selectedDeviceId || undefined),
    refetchInterval: 3000, // More frequent for logs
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

  const toggleAppVisibility = (packageName: string, currentState: boolean) => {
    const app = apps.find(a => a.packageName === packageName);
    updateAppMutation.mutate({
      packageName,
      updates: { isHidden: !currentState },
    });
    
    toast({
      title: `App ${!currentState ? 'Hidden' : 'Visible'}`,
      description: `${app?.label} is now ${!currentState ? 'hidden' : 'visible'} on the target device.`,
    });
  };

  const toggleNotifications = (packageName: string, currentState: boolean) => {
    updateAppMutation.mutate({
      packageName,
      updates: { notificationsEnabled: !currentState },
    });
  };

  const filteredApps = apps.filter(app => 
    app.label.toLowerCase().includes(searchQuery.toLowerCase()) || 
    app.packageName.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const currentDevice = devices.find(d => d.deviceId === selectedDeviceId);
  const isConnected = currentDevice?.isConnected || false;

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
          <Button variant="secondary" className="w-full justify-start gap-3 font-medium">
            <Activity className="h-4 w-4" /> Dashboard
          </Button>
          <Button variant="ghost" className="w-full justify-start gap-3 font-medium text-muted-foreground hover:text-primary">
            <Smartphone className="h-4 w-4" /> Devices
          </Button>
          <Button variant="ghost" className="w-full justify-start gap-3 font-medium text-muted-foreground hover:text-primary">
            <Settings className="h-4 w-4" /> Settings
          </Button>
        </nav>

        <div className="p-4 border-t border-border">
          <Card className="bg-primary/5 border-primary/10 shadow-none">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="relative">
                <div className={cn("w-3 h-3 rounded-full", isConnected ? "bg-green-500 animate-pulse" : "bg-red-500")} />
              </div>
              <div className="flex flex-col">
                <span className="text-xs font-medium text-muted-foreground">System Status</span>
                <span className={cn("text-sm font-bold", isConnected ? "text-green-600" : "text-red-600")}>
                  {isConnected ? "Online" : "Offline"}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </aside>

      {/* Mobile Header */}
      <header className="md:hidden h-16 border-b border-border bg-card flex items-center px-4 justify-between sticky top-0 z-50">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center text-primary-foreground">
            <Shield className="h-5 w-5" />
          </div>
          <span className="font-heading font-bold text-lg text-primary">CareGuard</span>
        </div>
        <Button size="icon" variant="ghost">
          <Menu className="h-5 w-5" />
        </Button>
      </header>

      {/* Main Content */}
      <main className="flex-1 md:ml-64 p-4 md:p-8 space-y-8">
        {/* Hero Section */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-heading font-bold text-foreground">Dashboard</h1>
            <p className="text-muted-foreground mt-1">
              {currentDevice ? `Managing: ${currentDevice.deviceName}` : "No device connected"}
            </p>
          </div>
          
          <div className="flex items-center gap-3">
            {isConnected ? (
              <Badge variant="secondary" className="gap-2">
                <Wifi className="h-3 w-3" /> Connected
              </Badge>
            ) : (
              <Badge variant="destructive" className="gap-2">
                <WifiOff className="h-3 w-3" /> Disconnected
              </Badge>
            )}
          </div>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="hover-elevate transition-all duration-300">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Total Apps</CardTitle>
              <Smartphone className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{apps.length}</div>
              <p className="text-xs text-muted-foreground">Installed on target device</p>
            </CardContent>
          </Card>
          <Card className="hover-elevate transition-all duration-300">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Hidden Apps</CardTitle>
              <EyeOff className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{apps.filter(a => a.isHidden).length}</div>
              <p className="text-xs text-muted-foreground">Currently restricted</p>
            </CardContent>
          </Card>
          <Card className="hover-elevate transition-all duration-300">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Notifications</CardTitle>
              <BellOff className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{apps.filter(a => !a.notificationsEnabled).length}</div>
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
                            <span className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Notifs</span>
                            <Switch 
                              data-testid={`switch-notifications-${app.id}`}
                              checked={app.notificationsEnabled}
                              onCheckedChange={() => toggleNotifications(app.packageName, app.notificationsEnabled)}
                              disabled={!isConnected}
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
                                onCheckedChange={() => toggleAppVisibility(app.packageName, app.isHidden)}
                                disabled={!isConnected}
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
             <h2 className="text-xl font-heading font-semibold">System Activity</h2>
             <Card className="h-[600px] flex flex-col bg-card/50 backdrop-blur-sm">
               <CardContent className="p-0 flex-1">
                 <ScrollArea className="h-full p-4">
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
                 </ScrollArea>
               </CardContent>
             </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
