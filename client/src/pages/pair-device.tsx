import React, { useState, useEffect } from "react";
import { useParams } from "wouter";
import { motion } from "framer-motion";
import { 
  Download, 
  Shield, 
  Smartphone,
  CheckCircle,
  AlertCircle,
  Loader2,
  ExternalLink
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";

interface DownloadInfo {
  downloadUrl: string;
  apkExists: boolean;
  fileSize: number;
  fileName: string;
  version: string;
}

export default function PairDevicePage() {
  const { token } = useParams<{ token: string }>();
  const [tokenValid, setTokenValid] = useState<boolean | null>(null);
  const [downloadInfo, setDownloadInfo] = useState<DownloadInfo | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);

  useEffect(() => {
    validateToken();
    fetchDownloadInfo();
  }, [token]);

  const validateToken = async () => {
    try {
      const response = await fetch(`/api/pairing/validate/${token}`);
      setTokenValid(response.ok);
    } catch {
      setTokenValid(false);
    }
  };

  const fetchDownloadInfo = async () => {
    try {
      const response = await fetch('/api/app/download-info');
      if (response.ok) {
        const data = await response.json();
        setDownloadInfo(data);
      }
    } catch (error) {
      console.error("Error fetching download info:", error);
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const handleDownload = async () => {
    if (!downloadInfo?.downloadUrl) return;
    
    setDownloading(true);
    setDownloadProgress(0);
    
    try {
      const response = await fetch(downloadInfo.downloadUrl);
      const contentLength = response.headers.get('content-length');
      const total = contentLength ? parseInt(contentLength, 10) : downloadInfo.fileSize;
      
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.length;
          setDownloadProgress(Math.round((received / total) * 100));
        }
      }
      
      const blob = new Blob(chunks, { type: 'application/vnd.android.package-archive' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'careguard.apk';
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      
      setDownloadProgress(100);
    } catch (error) {
      console.error("Download error:", error);
    } finally {
      setTimeout(() => {
        setDownloading(false);
        setDownloadProgress(0);
      }, 2000);
    }
  };

  const handleDirectDownload = () => {
    if (downloadInfo?.downloadUrl) {
      window.location.href = downloadInfo.downloadUrl;
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-background to-primary/5 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
        >
          <Card className="border-2 border-primary/10 shadow-xl overflow-hidden">
            <div className="bg-gradient-to-r from-primary to-primary/80 p-6 text-primary-foreground">
              <div className="flex items-center gap-3 mb-2">
                <div className="h-12 w-12 rounded-xl bg-white/20 flex items-center justify-center">
                  <Shield className="h-7 w-7" />
                </div>
                <div>
                  <h1 className="text-2xl font-bold">CareGuard</h1>
                  <p className="text-primary-foreground/80 text-sm">Descarga la Aplicación</p>
                </div>
              </div>
            </div>

            <CardHeader className="text-center pt-6 pb-2">
              <CardTitle className="text-xl flex items-center justify-center gap-2">
                <Smartphone className="h-5 w-5 text-primary" />
                Instalar CareGuard
              </CardTitle>
              <CardDescription className="mt-2">
                Descarga e instala la aplicación en este dispositivo Android
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-6 pb-8">
              {tokenValid === null ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                </div>
              ) : tokenValid ? (
                <>
                  <div className="flex items-center justify-center gap-2 text-green-600 bg-green-50 dark:bg-green-900/20 p-3 rounded-lg">
                    <CheckCircle className="h-5 w-5" />
                    <span className="font-medium">Código de vinculación válido</span>
                  </div>
                  
                  {downloadInfo?.apkExists ? (
                    <div className="space-y-4">
                      <div className="bg-muted/50 rounded-lg p-4 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-sm text-muted-foreground">Archivo:</span>
                          <span className="font-medium">{downloadInfo.fileName}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-sm text-muted-foreground">Tamaño:</span>
                          <span className="font-medium">{formatFileSize(downloadInfo.fileSize)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-sm text-muted-foreground">Versión:</span>
                          <Badge variant="secondary">{downloadInfo.version}</Badge>
                        </div>
                      </div>
                      
                      {downloading ? (
                        <div className="space-y-2">
                          <Progress value={downloadProgress} className="h-3" />
                          <p className="text-center text-sm text-muted-foreground">
                            {downloadProgress === 100 ? 'Descarga completada!' : `Descargando... ${downloadProgress}%`}
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <Button 
                            className="w-full gap-2 h-12 text-lg" 
                            size="lg"
                            onClick={handleDirectDownload}
                            data-testid="button-download-apk"
                          >
                            <Download className="h-5 w-5" />
                            Descargar APK
                          </Button>
                          
                          <p className="text-xs text-center text-muted-foreground">
                            Después de descargar, abre el archivo para instalar
                          </p>
                        </div>
                      )}
                      
                      <div className="border-t pt-4 mt-4">
                        <h4 className="font-medium mb-3 text-sm">Instrucciones de instalación:</h4>
                        <ol className="text-sm text-muted-foreground space-y-2 list-decimal list-inside">
                          <li>Toca "Descargar APK"</li>
                          <li>Abre el archivo descargado</li>
                          <li>Si aparece un aviso, permite "Instalar desde fuentes desconocidas"</li>
                          <li>Completa la instalación</li>
                          <li>Abre CareGuard y sigue las instrucciones</li>
                        </ol>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-8 text-center">
                      <AlertCircle className="h-12 w-12 text-amber-500 mb-4" />
                      <p className="text-muted-foreground">
                        El archivo APK no está disponible actualmente.
                        Por favor contacta al administrador.
                      </p>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col items-center justify-center py-8 text-center">
                  <AlertCircle className="h-12 w-12 text-destructive mb-4" />
                  <h3 className="font-semibold text-lg mb-2">Código Expirado</h3>
                  <p className="text-muted-foreground mb-4">
                    Este código de vinculación ha expirado o no es válido.
                    Solicita un nuevo código QR desde el panel de control.
                  </p>
                  
                  {downloadInfo?.apkExists && (
                    <div className="mt-4 pt-4 border-t w-full">
                      <p className="text-sm text-muted-foreground mb-3">
                        ¿Ya tienes la app instalada? Puedes descargarla directamente:
                      </p>
                      <Button 
                        variant="outline" 
                        className="gap-2"
                        onClick={handleDirectDownload}
                      >
                        <Download className="h-4 w-4" />
                        Descargar APK
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
          
          <p className="text-center text-xs text-muted-foreground mt-4">
            CareGuard - Control Parental para Alzheimer
          </p>
        </motion.div>
      </div>
    </div>
  );
}
