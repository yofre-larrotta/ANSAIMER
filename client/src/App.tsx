import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import Dashboard from "@/pages/dashboard";
import PairingPage from "@/pages/pairing";
import PairDevicePage from "@/pages/pair-device";
import GalleryPage from "@/pages/gallery";
import StreamPage from "@/pages/stream";
import DownloadPage from "@/pages/download";
import NotFound from "@/pages/not-found";

function Router() {
  return (
    <Switch>
      <Route path="/" component={Dashboard} />
      <Route path="/pairing" component={PairingPage} />
      <Route path="/pair/:token" component={PairDevicePage} />
      <Route path="/gallery/:deviceId" component={GalleryPage} />
      <Route path="/stream/:deviceId" component={StreamPage} />
      <Route path="/download" component={DownloadPage} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
