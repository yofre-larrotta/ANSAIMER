import React, { useState, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { 
  QrCode, 
  Link2, 
  Copy, 
  Check, 
  RefreshCw, 
  Shield, 
  Smartphone,
  Clock,
  ArrowLeft
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { generatePairingCode, type PairingData } from "@/lib/api";
import { Link } from "wouter";

export default function PairingPage() {
  const [pairingData, setPairingData] = useState<PairingData | null>(null);
  const [copied, setCopied] = useState(false);
  const [timeLeft, setTimeLeft] = useState<number>(0);
  const { toast } = useToast();

  const generateMutation = useMutation({
    mutationFn: generatePairingCode,
    onSuccess: (data) => {
      setPairingData(data);
      const expiresAt = new Date(data.expiresAt);
      setTimeLeft(Math.floor((expiresAt.getTime() - Date.now()) / 1000));
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to generate pairing code. Please try again.",
        variant: "destructive",
      });
    },
  });

  useEffect(() => {
    generateMutation.mutate();
  }, []);

  useEffect(() => {
    if (timeLeft <= 0) return;
    
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    
    return () => clearInterval(timer);
  }, [timeLeft]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const copyLink = async () => {
    if (!pairingData) return;
    
    await navigator.clipboard.writeText(pairingData.pairingUrl);
    setCopied(true);
    toast({
      title: "Link Copied",
      description: "Pairing link copied to clipboard",
    });
    
    setTimeout(() => setCopied(false), 2000);
  };

  const regenerate = () => {
    setCopied(false);
    generateMutation.mutate();
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-background to-primary/5 flex items-center justify-center p-4">
      <div className="w-full max-w-lg">
        <Link href="/">
          <Button variant="ghost" className="mb-6 gap-2" data-testid="button-back">
            <ArrowLeft className="h-4 w-4" /> Back to Dashboard
          </Button>
        </Link>
        
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          <Card className="border-2 border-primary/10 shadow-xl overflow-hidden">
            <div className="bg-gradient-to-r from-primary to-primary/80 p-6 text-primary-foreground">
              <div className="flex items-center gap-3 mb-2">
                <div className="h-10 w-10 rounded-xl bg-white/20 flex items-center justify-center">
                  <Shield className="h-6 w-6" />
                </div>
                <div>
                  <h1 className="text-2xl font-bold">CareGuard</h1>
                  <p className="text-primary-foreground/80 text-sm">Device Pairing</p>
                </div>
              </div>
            </div>

            <CardHeader className="text-center pt-6 pb-2">
              <CardTitle className="text-xl flex items-center justify-center gap-2">
                <Smartphone className="h-5 w-5 text-primary" />
                Connect Android Device
              </CardTitle>
              <CardDescription className="mt-2">
                Scan the QR code with the CareGuard Android app or open the link on the device
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-6 pb-8">
              {generateMutation.isPending ? (
                <div className="flex flex-col items-center justify-center py-12">
                  <RefreshCw className="h-12 w-12 text-primary animate-spin" />
                  <p className="mt-4 text-muted-foreground">Generating pairing code...</p>
                </div>
              ) : pairingData ? (
                <>
                  {/* QR Code */}
                  <div className="flex flex-col items-center">
                    <div className="relative">
                      <div className="bg-white p-4 rounded-2xl shadow-lg border">
                        <img 
                          src={pairingData.qrCode} 
                          alt="Pairing QR Code" 
                          className="w-64 h-64"
                          data-testid="img-qrcode"
                        />
                      </div>
                      {timeLeft <= 0 && (
                        <div className="absolute inset-0 bg-background/90 rounded-2xl flex flex-col items-center justify-center">
                          <Clock className="h-8 w-8 text-muted-foreground mb-2" />
                          <p className="text-sm text-muted-foreground">Code expired</p>
                          <Button 
                            size="sm" 
                            className="mt-3"
                            onClick={regenerate}
                            data-testid="button-regenerate-expired"
                          >
                            Generate New Code
                          </Button>
                        </div>
                      )}
                    </div>
                    
                    {timeLeft > 0 && (
                      <Badge variant="secondary" className="mt-4 gap-2 px-4 py-1.5">
                        <Clock className="h-3 w-3" />
                        Expires in {formatTime(timeLeft)}
                      </Badge>
                    )}
                  </div>

                  {/* Divider */}
                  <div className="relative">
                    <div className="absolute inset-0 flex items-center">
                      <span className="w-full border-t" />
                    </div>
                    <div className="relative flex justify-center text-xs uppercase">
                      <span className="bg-background px-3 text-muted-foreground">Or use link</span>
                    </div>
                  </div>

                  {/* Link Section */}
                  <div className="flex gap-2">
                    <div className="flex-1 bg-muted rounded-lg p-3 font-mono text-sm truncate" data-testid="text-pairing-url">
                      {pairingData.pairingUrl}
                    </div>
                    <Button 
                      variant="outline" 
                      size="icon"
                      onClick={copyLink}
                      disabled={timeLeft <= 0}
                      data-testid="button-copy-link"
                    >
                      {copied ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
                    </Button>
                  </div>

                  {/* Regenerate Button */}
                  <Button 
                    variant="outline" 
                    className="w-full gap-2"
                    onClick={regenerate}
                    disabled={generateMutation.isPending}
                    data-testid="button-regenerate"
                  >
                    <RefreshCw className={`h-4 w-4 ${generateMutation.isPending ? 'animate-spin' : ''}`} />
                    Generate New Code
                  </Button>

                  {/* Instructions */}
                  <div className="bg-muted/50 rounded-lg p-4 space-y-3">
                    <h4 className="font-semibold text-sm flex items-center gap-2">
                      <QrCode className="h-4 w-4 text-primary" />
                      How to connect:
                    </h4>
                    <ol className="text-sm text-muted-foreground space-y-2 list-decimal list-inside">
                      <li>Install the CareGuard app on the Android device</li>
                      <li>Open the app and tap "Connect to Panel"</li>
                      <li>Scan this QR code or enter the pairing link</li>
                      <li>The device will appear in your dashboard</li>
                    </ol>
                  </div>
                </>
              ) : (
                <div className="text-center py-8">
                  <p className="text-muted-foreground">Failed to generate pairing code</p>
                  <Button 
                    className="mt-4"
                    onClick={regenerate}
                    data-testid="button-retry"
                  >
                    Try Again
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </div>
  );
}
