import React, { useState, useEffect } from "react";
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
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { MOCK_APPS, AppInfo, LogEntry, INITIAL_LOGS } from "@/lib/mock-data";
import { cn } from "@/lib/utils";

export default function Dashboard() {
  const [isConnected, setIsConnected] = useState(true);
  const [apps, setApps] = useState<AppInfo[]>(MOCK_APPS);
  const [logs, setLogs] = useState<LogEntry[]>(INITIAL_LOGS);
  const [searchQuery, setSearchQuery] = useState("");
  const { toast } = useToast();

  // Simulate random incoming logs
  useEffect(() => {
    const interval = setInterval(() => {
      if (!isConnected) return;
      
      if (Math.random() > 0.8) {
        const newLog: LogEntry = {
          id: Date.now().toString(),
          timestamp: new Date(),
          type: Math.random() > 0.9 ? 'warning' : 'info',
          message: Math.random() > 0.5 ? 'Heartbeat received from client' : 'Syncing app status...'
        };
        setLogs(prev => [newLog, ...prev].slice(0, 50));
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [isConnected]);

  const toggleConnection = () => {
    setIsConnected(!isConnected);
    const newLog: LogEntry = {
      id: Date.now().toString(),
      timestamp: new Date(),
      type: !isConnected ? 'success' : 'error',
      message: !isConnected ? 'WebSocket connection established' : 'WebSocket connection disconnected'
    };
    setLogs(prev => [newLog, ...prev]);
    
    toast({
      title: !isConnected ? "Connected" : "Disconnected",
      description: !isConnected ? "Successfully connected to device." : "Connection to device lost.",
      variant: !isConnected ? "default" : "destructive",
    });
  };

  const toggleAppVisibility = (packageName: string) => {
    setApps(prev => prev.map(app => {
      if (app.packageName === packageName) {
        const newHiddenState = !app.isHidden;
        // Add log
        const log: LogEntry = {
          id: Date.now().toString(),
          timestamp: new Date(),
          type: 'info',
          message: `Sending command: ${newHiddenState ? 'HIDE_APP' : 'SHOW_APP'} -> ${app.label}`
        };
        setLogs(prev => [log, ...prev]);
        
        toast({
          title: `App ${newHiddenState ? 'Hidden' : 'Visible'}`,
          description: `${app.label} is now ${newHiddenState ? 'hidden' : 'visible'} on the target device.`,
        });
        
        return { ...app, isHidden: newHiddenState };
      }
      return app;
    }));
  };

  const toggleNotifications = (packageName: string) => {
    setApps(prev => prev.map(app => {
      if (app.packageName === packageName) {
        const newState = !app.notificationsEnabled;
        // Add log
        const log: LogEntry = {
          id: Date.now().toString(),
          timestamp: new Date(),
          type: 'info',
          message: `Sending command: ${newState ? 'SHOW_NOTIFICATIONS' : 'HIDE_NOTIFICATIONS'} -> ${app.label}`
        };
        setLogs(prev => [log, ...prev]);
        
        return { ...app, notificationsEnabled: newState };
      }
      return app;
    }));
  };

  const filteredApps = apps.filter(app => 
    app.label.toLowerCase().includes(searchQuery.toLowerCase()) || 
    app.packageName.toLowerCase().includes(searchQuery.toLowerCase())
  );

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
            <p className="text-muted-foreground mt-1">Manage device applications and permissions.</p>
          </div>
          
          <div className="flex items-center gap-3">
             <Button 
              variant={isConnected ? "destructive" : "default"} 
              onClick={toggleConnection}
              className="gap-2 shadow-sm"
            >
              {isConnected ? <WifiOff className="h-4 w-4" /> : <Wifi className="h-4 w-4" />}
              {isConnected ? "Disconnect" : "Connect"}
            </Button>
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
                            <h3 className="font-bold text-base">{app.label}</h3>
                            <p className="text-xs text-muted-foreground font-mono">{app.packageName}</p>
                            <Badge variant="outline" className="mt-1 text-[10px] px-1.5 py-0 h-5 font-normal text-muted-foreground border-muted-foreground/20">
                              {app.category}
                            </Badge>
                          </div>
                        </div>

                        <div className="flex items-center gap-6">
                          <div className="flex flex-col items-center gap-2">
                            <span className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Notifs</span>
                            <Switch 
                              checked={app.notificationsEnabled}
                              onCheckedChange={() => toggleNotifications(app.packageName)}
                              disabled={!isConnected}
                            />
                          </div>
                          
                          <div className="h-8 w-px bg-border" />

                          <div className="flex flex-col items-center gap-2">
                            <span className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground">Visibility</span>
                            <div className="flex items-center gap-2">
                              <EyeOff className={cn("h-4 w-4", app.isHidden ? "text-destructive" : "text-muted-foreground/30")} />
                              <Switch 
                                checked={!app.isHidden}
                                onCheckedChange={() => toggleAppVisibility(app.packageName)}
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
                      <div key={log.id} className="flex gap-3 text-sm group">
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
                            {log.timestamp.toLocaleTimeString()}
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
